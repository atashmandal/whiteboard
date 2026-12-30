import { exports } from "cloudflare:workers";

export { BoardServer } from "./board-server.js";

/** 128 random bits, which nobody can guess. Knowing it is what gives access to a board. */
const BOARD = /^\/api\/boards\/([\w-]{22})\/live$/;

export default {
  async fetch(request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/boards" && request.method === "POST") {
      const id = newId();
      await exports.BoardServer.getByName(id).create();
      return Response.json({ id }, { status: 201 });
    }
    const id = BOARD.exec(pathname)?.[1];
    if (id !== undefined && request.headers.get("upgrade") === "websocket") {
      return exports.BoardServer.getByName(id).fetch(request);
    }
    return Response.json({ error: "There is nothing here." }, { status: 404 });
  },
} satisfies ExportedHandler;

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // The form of base64 that may be used in a link.
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
