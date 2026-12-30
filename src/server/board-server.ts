import { DurableObject } from "cloudflare:workers";
import { Board, type Shape, shapeOf } from "../shared/board.js";
import { BAD_MESSAGE, type FromServer, type NamedChange, readFromBrowser } from "../shared/messages.js";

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

  create(): void {
    // `place` is the order in which the shapes were added, from low to high.
    this.ctx.storage.sql.exec(`
      create table if not exists shapes (
        place integer primary key autoincrement,
        id text not null unique,
        shape text not null
      )`);
  }

  override fetch(): Response {
    const { 0: browser, 1: server } = new WebSocketPair();
    // Unlike `server.accept()`, this lets the board sleep during a connection.
    this.ctx.acceptWebSocket(server);
    if (this.exists()) {
      send(server, { type: "board", shapes: [...this.board().shapes] });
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
    request.changes.forEach((change) => this.apply(change));
    // Cloudflare holds this back until the changes are safely stored, so nobody
    // sees a change that could still be lost.
    const reply: FromServer = { type: "changes", changes: request.changes };
    this.ctx.getWebSockets().forEach((each) => send(each, reply));
  }

  private apply({ change }: NamedChange): void {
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

  private exists(): boolean {
    const tables = this.ctx.storage.sql.exec(
      "select name from sqlite_master where type = 'table' and name = 'shapes'",
    );
    return tables.toArray().length > 0;
  }
}

function send(socket: WebSocket, message: FromServer): void {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // This browser has just left. The others must still get the message.
  }
}
