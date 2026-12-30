import { DurableObject } from "cloudflare:workers";
import { Board, type Change, COLORS, type Shape, shapeOf } from "../shared/board.js";
import {
  BAD_MESSAGE,
  type FromServer,
  isTab,
  type NumberedChange,
  type Person,
  PING,
  readFromBrowser,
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
  /** Whether this board was created and has all its tables. */
  private ready = false;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    // Cloudflare answers these itself, without waking the board.
    const pair = new WebSocketRequestResponsePair(PING.question, PING.answer);
    ctx.setWebSocketAutoResponse(pair);
  }

  create(): void {
    this.ctx.storage.sql.exec(`
      -- place is the order in which the shapes were added, from low to high.
      create table if not exists shapes (
        place integer primary key autoincrement,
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
    const { 0: browser, 1: server } = new WebSocketPair();
    // Unlike `server.accept()`, this lets the board sleep during a connection.
    this.ctx.acceptWebSocket(server);
    remember(server, { tab });
    if (this.exists()) {
      send(server, { type: "board", shapes: [...this.board().shapes], last: this.lastOf(tab) });
    } else {
      // The browser closes the connection. If this did, it would hear of it 10 seconds later.
      send(server, { type: "missing" });
    }
    return new Response(null, { status: 101, webSocket: browser });
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    const request = typeof message === "string" ? readFromBrowser(message) : null;
    if (request === null || !this.exists()) {
      socket.close(BAD_MESSAGE, "The message is not valid.");
      return;
    }
    switch (request.type) {
      case "changes":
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
  }

  override webSocketError(socket: WebSocket): void {
    this.leave(socket);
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
    const changes: NumberedChange[] = [];
    for (const { number, change } of received) {
      if (number > last) {
        this.apply(change);
        last = number;
        changes.push({ number, change });
      }
    }
    if (changes.length === 0) {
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
      send(each, { type: "changes", changes: own ? changes : forOthers });
    }
  }

  private apply(change: Change): void {
    const board = this.board();
    const id = shapeOf(change);
    const before = board.get(id);
    board.apply(change);
    const after = board.get(id);
    const { sql } = this.ctx.storage;
    if (after === before) {
      return;
    }
    if (after === undefined) {
      sql.exec("delete from shapes where id = ?", id);
    } else if (before === undefined) {
      sql.exec("insert into shapes (id, shape) values (?, ?)", id, JSON.stringify(after));
    } else {
      sql.exec("update shapes set shape = ? where id = ?", JSON.stringify(after), id);
    }
  }

  private board(): Board {
    if (this.loaded === null) {
      const rows = this.ctx.storage.sql.exec<{ shape: string }>(
        "select shape from shapes order by place",
      );
      this.loaded = new Board(rows.toArray().map(({ shape }) => JSON.parse(shape) as Shape));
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
        this.create();
      }
    }
    return this.ready;
  }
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
