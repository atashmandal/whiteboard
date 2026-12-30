import { DurableObject } from "cloudflare:workers";
import { Board, type Change, type Shape, shapeOf } from "../shared/board.js";
import {
  BAD_MESSAGE,
  type ConfirmedChange,
  type FromServer,
  isName,
  PING,
  readFromBrowser,
} from "../shared/messages.js";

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
    const name = new URL(request.url).searchParams.get("name");
    if (!isName(name)) {
      return new Response("A name is needed.", { status: 400 });
    }
    const { 0: browser, 1: server } = new WebSocketPair();
    // Unlike `server.accept()`, this lets the board sleep during a connection.
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(name);
    if (this.exists()) {
      send(server, { type: "board", shapes: [...this.board().shapes], last: this.lastOf(name) });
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
    const by = socket.deserializeAttachment() as string;
    let last = this.lastOf(by);
    const changes: ConfirmedChange[] = [];
    for (const { number, change } of request.changes) {
      if (number > last) {
        this.apply(change);
        last = number;
        changes.push({ by, number, change });
      }
    }
    if (changes.length === 0) {
      return;
    }
    // There is no `await` in between, so Cloudflare stores this together with the
    // changes, or neither of them.
    this.ctx.storage.sql.exec(
      "insert into tabs (name, last) values (?, ?) on conflict (name) do update set last = excluded.last",
      by,
      last,
    );
    // Cloudflare holds this back until everything is safely stored, so nobody sees a
    // change that could still be lost.
    this.ctx.getWebSockets().forEach((each) => send(each, { type: "changes", changes }));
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

function send(socket: WebSocket, message: FromServer): void {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // This browser has just left. The others must still get the message.
  }
}
