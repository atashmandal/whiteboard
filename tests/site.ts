import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { createServer, type ViteDevServer } from "vite";

/** The whole site on this computer: the page, the Worker and the boards. */
export class Site {
  private constructor(
    private server: ViteDevServer,
    private readonly folder: string,
  ) {}

  static async start(): Promise<Site> {
    const folder = await mkdtemp(join(tmpdir(), "whiteboard-"));
    return new Site(await serve(folder), folder);
  }

  get address(): string {
    return (this.server.resolvedUrls?.local[0] ?? "").replace(/\/$/, "");
  }

  /** Stops everything and starts again with what was stored. */
  async restart(): Promise<void> {
    await this.server.close();
    this.server = await serve(this.folder);
  }

  async stop(): Promise<void> {
    await this.server.close();
    await rm(this.folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  async createBoard(): Promise<string> {
    const response = await fetch(`${this.address}/api/boards`, { method: "POST" });
    return ((await response.json()) as { id: string }).id;
  }
}

async function serve(folder: string): Promise<ViteDevServer> {
  const server = await createServer({
    configFile: false,
    logLevel: "error",
    plugins: [react(), cloudflare({ persistState: { path: folder }, inspectorPort: false })],
    server: { host: "127.0.0.1", port: 0 },
  });
  return server.listen();
}
