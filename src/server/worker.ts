import { exports } from "cloudflare:workers";

export { BoardServer } from "./board-server.js";
export { Gate } from "./gate.js";

/** 128 random bits, which nobody can guess. Knowing it is what gives access to a board. */
const BOARD = /^\/api\/boards\/([\w-]{22})\/live$/;

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/boards" && request.method === "POST") {
      if (!(await exports.Gate.getByName(addressOf(request)).mayStartBoard())) {
        return Response.json({ error: "Too many new boards." }, { status: 429 });
      }
      const id = newId();
      await exports.BoardServer.getByName(id).create();
      return Response.json({ id }, { status: 201 });
    }
    const id = BOARD.exec(pathname)?.[1];
    if (id !== undefined && request.headers.get("upgrade") === "websocket") {
      if (!(await env.CONNECTIONS.limit({ key: addressOf(request) })).success) {
        return Response.json({ error: "Too many connections." }, { status: 429 });
      }
      return exports.BoardServer.getByName(id).fetch(request);
    }
    return Response.json({ error: "There is nothing here." }, { status: 404 });
  },
} satisfies ExportedHandler<Cloudflare.Env>;

/** Who sent a request. Cloudflare sets this header, so it cannot be made up. */
function addressOf(request: Request): string {
  const address = request.headers.get("cf-connecting-ip") ?? "";
  // One customer usually has all newer (IPv6) addresses with the same first half.
  return address.includes(":") ? address.split(":").slice(0, 4).join(":") : address;
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // The form of base64 that may be used in a link.
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
