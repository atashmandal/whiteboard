import { DurableObject } from "cloudflare:workers";
import { Allowance } from "../shared/allowance.js";
import { Board, type Change, changed, COLORS, type Shape, shapeOf } from "../shared/board.js";
import {
  BAD_MESSAGE,
  type FromServer,
  isTab,
  MAX_BOARD,
  MAX_PEOPLE,
  MESSAGE_SPEED,
  type NumberedChange,
  type Person,
  PING,
  readFromBrowser,
  SERVER_SPEED,
  SHAPE_COST,
  TOO_FAST,
} from "../shared/messages.js";

/** What is remembered for each connection, also while the board sleeps. */
interface Visitor {
  /** The name of the browser tab. A secret between that tab and this server. */
  tab: string;
  /** Not set for a tab that has not said who it is. */
  person?: Person;
}

/** Black is what most people draw with. */
const PERSON_COLORS = COLORS.filter((color) => color !== "black");

/**
 * One board. Cloudflare runs exactly one of these for each board, so the order in
 * which changes arrive here is the order for everyone.
 *
 * It is removed from memory when nothing happens, while browsers stay connected.
 * Everything that matters must therefore be in its storage.
 */
export class BoardServer extends DurableObject {
  /** Read from storage when it is first needed. */
  private loaded: Board | null = null;
  /** How much is on the board, in characters. Counted when it is loaded. */
  private size = 0;
  /** Forgotten when the board sleeps, but then nobody has sent anything for a while. */
  private readonly speeds = new WeakMap<WebSocket, { messages: Allowance; changes: Allowance }>();
  /** Whether this board was created and has all its tables. */
  private ready = false;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    // Cloudflare answers these itself, without waking the board.
    const pair = new WebSocketRequestResponsePair(PING.question, PING.answer);
    ctx.setWebSocketAutoResponse(pair);
  }

  create(): void {
    this.addTables();
    this.postponeDeletion();
  }

  /** Called when the board has not been used for a long time. */
  override async alarm(): Promise<void> {
    if (this.ctx.getWebSockets().length > 0) {
      this.postponeDeletion();
      return;
    }
    await this.ctx.storage.deleteAll();
    this.loaded = null;
    this.ready = false;
  }

  private postponeDeletion(): void {
    const days = this.env.UNUSED_DAYS;
    void this.ctx.storage.setAlarm(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  private addTables(): void {
    this.ctx.storage.sql.exec(`
      -- place is the order in which the shapes were added, from low to high. A new one
      -- gets the highest plus one. "autoincrement" would store one more row for each.
      create table if not exists shapes (
        place integer primary key,
        id text not null unique,
        shape text not null
      );
      -- The number of the last change from each browser tab. A tab that loses its
      -- connection sends changes again, and they must not be applied twice.
      create table if not exists tabs (
        name text primary key,
        last integer not null
      ) without rowid;`);
  }

  override fetch(request: Request): Response {
    const tab = new URL(request.url).searchParams.get("tab");
    if (!isTab(tab)) {
      return new Response("A tab is needed.", { status: 400 });
    }
    for (const old of this.ctx.getWebSockets()) {
      // The tab is back, but nobody has noticed yet that its old connection is dead.
      if (visitorOf(old).tab === tab) {
        this.leave(old);
        old.close(1000, "Replaced by a new connection.");
      }
    }
    if (!this.exists()) {
      return refuse({ type: "missing" });
    }
    if (this.ctx.getWebSockets().filter(isOpen).length >= MAX_PEOPLE) {
      return refuse({ type: "crowded" });
    }
    this.postponeDeletion();
    const { 0: browser, 1: server } = new WebSocketPair();
    // Unlike `server.accept()`, this lets the board sleep during a connection.
    this.ctx.acceptWebSocket(server);
    remember(server, { tab });
    send(server, { type: "board", shapes: [...this.board().shapes], last: this.lastOf(tab) });
    return new Response(null, { status: 101, webSocket: browser });
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    let speed = this.speeds.get(socket);
    if (speed === undefined) {
      speed = {
        messages: new Allowance(MESSAGE_SPEED.max, MESSAGE_SPEED.perSecond),
        changes: new Allowance(SERVER_SPEED.max, SERVER_SPEED.perSecond),
      };
      this.speeds.set(socket, speed);
    }
    if (!isOpen(socket)) {
      return;
    }
    if (!speed.messages.take(1)) {
      this.stop(socket, TOO_FAST, "Too many messages.");
      return;
    }
    const request = typeof message === "string" ? readFromBrowser(message) : null;
    if (request === null || !this.exists()) {
      this.stop(socket, BAD_MESSAGE, "The message is not valid.");
      return;
    }
    switch (request.type) {
      case "changes":
        if (!speed.changes.take(request.changes.length)) {
          this.stop(socket, TOO_FAST, "Too many changes.");
          return;
        }
        this.change(socket, request.changes);
        break;
      case "me":
        this.introduce(socket, request.name);
        break;
      case "cursor": {
        const { person } = visitorOf(socket);
        if (person !== undefined) {
          const moved = { type: "cursor", id: person.id, position: request.position } as const;
          this.ctx.getWebSockets().forEach((each) => each !== socket && send(each, moved));
        }
      }
    }
  }

  override webSocketClose(socket: WebSocket): void {
    this.leave(socket);
    this.postponeDeletion();
  }

  override webSocketError(socket: WebSocket): void {
    this.leave(socket);
  }

  private stop(socket: WebSocket, code: number, reason: string): void {
    this.leave(socket);
    socket.close(code, reason);
  }

  private introduce(socket: WebSocket, name: string): void {
    const visitor = visitorOf(socket);
    const others = this.ctx.getWebSockets().filter((each) => each !== socket);
    const taken = new Set(others.map((each) => visitorOf(each).person?.color));
    const color =
      visitor.person?.color ??
      PERSON_COLORS.find((each) => !taken.has(each)) ??
      PERSON_COLORS[others.length % PERSON_COLORS.length]!;
    const id = visitor.person?.id ?? crypto.randomUUID();
    remember(socket, { ...visitor, person: { id, name, color } });
    this.announce();
  }

  private leave(socket: WebSocket): void {
    const { tab, person } = visitorOf(socket);
    if (person !== undefined) {
      remember(socket, { tab });
      this.announce();
    }
  }

  /** Tells everyone who else is here. */
  private announce(): void {
    const sockets = this.ctx.getWebSockets();
    const people = sockets.flatMap((each) => visitorOf(each).person ?? []);
    for (const socket of sockets) {
      const me = visitorOf(socket).person?.id;
      send(socket, { type: "people", people: people.filter(({ id }) => id !== me) });
    }
  }

  private change(socket: WebSocket, received: NumberedChange[]): void {
    const { tab } = visitorOf(socket);
    let last = this.lastOf(tab);
    const before = last;
    const changes: NumberedChange[] = [];
    let full = false;
    for (const { number, change } of received) {
      if (number > last) {
        last = number;
        if (this.apply(change)) {
          changes.push({ number, change });
        } else {
          full = true;
        }
      }
    }
    if (last === before) {
      return;
    }
    // There is no `await` in between, so Cloudflare stores this together with the
    // changes, or neither of them.
    this.ctx.storage.sql.exec(
      "insert into tabs (name, last) values (?, ?) on conflict (name) do update set last = excluded.last",
      tab,
      last,
    );
    // Cloudflare holds this back until everything is safely stored, so nobody sees a
    // change that could still be lost.
    const forOthers = changes.map(({ change }) => ({ change }));
    for (const each of this.ctx.getWebSockets()) {
      const own = visitorOf(each).tab === tab;
      if (changes.length > 0) {
        send(each, { type: "changes", changes: own ? changes : forOthers });
      }
      if (full && own) {
        send(each, { type: "full", last });
      }
    }
  }

  /** Returns false if the board is too full for this change. */
  private apply(change: Change): boolean {
    const board = this.board();
    const id = shapeOf(change);
    const before = board.get(id);
    const after = changed(before, change);
    const { sql } = this.ctx.storage;
    if (after === before) {
      return true;
    }
    const size = this.size + costOf(after) - costOf(before);
    // Moving and painting always work. They hardly change the size.
    const grows = change.type === "add" || (change.type === "edit" && "text" in change.edit);
    if (grows && size > MAX_BOARD && size > this.size) {
      return false;
    }
    this.size = size;
    board.apply(change);
    if (after === undefined) {
      sql.exec("delete from shapes where id = ?", id);
    } else if (before === undefined) {
      sql.exec("insert into shapes (id, shape) values (?, ?)", id, JSON.stringify(after));
    } else {
      sql.exec("update shapes set shape = ? where id = ?", JSON.stringify(after), id);
    }
    return true;
  }

  private board(): Board {
    if (this.loaded === null) {
      const rows = this.ctx.storage.sql.exec<{ shape: string }>(
        "select shape from shapes order by place",
      );
      this.loaded = new Board(rows.toArray().map(({ shape }) => JSON.parse(shape) as Shape));
      this.size = [...this.loaded.shapes].reduce((size, shape) => size + costOf(shape), 0);
    }
    return this.loaded;
  }

  private lastOf(name: string): number {
    const rows = this.ctx.storage.sql.exec<{ last: number }>(
      "select last from tabs where name = ?",
      name,
    );
    return rows.toArray()[0]?.last ?? 0;
  }

  private exists(): boolean {
    if (!this.ready) {
      const tables = this.ctx.storage.sql.exec(
        "select name from sqlite_master where type = 'table' and name = 'shapes'",
      );
      this.ready = tables.toArray().length > 0;
      if (this.ready) {
        // Adds the tables that an older version of this code did not have.
        this.addTables();
      }
    }
    return this.ready;
  }
}

function costOf(shape: Shape | undefined): number {
  return shape === undefined ? 0 : JSON.stringify(shape).length + SHAPE_COST;
}

/** Says why, and closes the connection. */
function refuse(message: FromServer): Response {
  const { 0: browser, 1: server } = new WebSocketPair();
  server.accept();
  send(server, message);
  server.close(1000);
  return new Response(null, { status: 101, webSocket: browser });
}

function isOpen(socket: WebSocket): boolean {
  return socket.readyState === WebSocket.OPEN;
}

function visitorOf(socket: WebSocket): Visitor {
  return socket.deserializeAttachment() as Visitor;
}

function remember(socket: WebSocket, visitor: Visitor): void {
  socket.serializeAttachment(visitor);
}

function send(socket: WebSocket, message: FromServer): void {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // This browser has just left. The others must still get the message.
  }
}
