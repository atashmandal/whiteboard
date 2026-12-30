import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { bindings } from "cf/config";
import react from "@vitejs/plugin-react";
import { build, createServer, type InlineConfig, type PreviewServer, preview, type ViteDevServer } from "vite";

interface Options {
  /** Runs what will be online, and not the version for development. */
  built?: boolean;
  unusedDays?: number;
  /** New boards and connections a minute. Tests need many more than people do. */
  perMinute?: number;
}

/** The whole site on this computer: the page, the Worker and the boards. */
export class Site {
  private constructor(
    private server: ViteDevServer | PreviewServer,
    private readonly folder: string,
    private readonly options: Options,
  ) {}

  static async start(options: Options = {}): Promise<Site> {
    const folder = await mkdtemp(join(tmpdir(), "whiteboard-"));
    return new Site(await serve(folder, options), folder, options);
  }

  get address(): string {
    return (this.server.resolvedUrls?.local[0] ?? "").replace(/\/$/, "");
  }

  /** Stops everything and starts again with what was stored. */
  async restart(): Promise<void> {
    await this.server.close();
    this.server = await serve(this.folder, this.options);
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

async function serve(folder: string, options: Options): Promise<ViteDevServer | PreviewServer> {
  const { built = false, unusedDays, perMinute = 10_000 } = options;
  const address = { host: "127.0.0.1", port: 0 };
  const settings = (): InlineConfig => ({
    configFile: false,
    logLevel: "error",
    plugins: [
      react(),
      cloudflare({
        persistState: { path: folder },
        inspectorPort: false,
        config: (loaded) => {
          const { env, ...worker } = loaded.worker!;
          const limits = {
            NEW_BOARDS_PER_MINUTE: bindings.json(perMinute),
            CONNECTIONS: bindings.rateLimit({
              namespace: "1002",
              simple: { limit: perMinute, period: 60 },
            }),
          };
          const days = unusedDays === undefined ? {} : { UNUSED_DAYS: bindings.json(unusedDays) };
          return { ...loaded, worker: { ...worker, env: { ...env, ...limits, ...days } } };
        },
      }),
    ],
    server: address,
    preview: address,
  });
  if (built) {
    await build(settings());
    return preview(settings());
  }
  return (await createServer(settings())).listen();
}
