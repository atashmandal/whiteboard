/** Tells TypeScript what cloudflare.config.ts gives to the code. */
declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import("./worker.js");
    durableNamespaces: "BoardServer";
  }

  interface Env {
    UNUSED_DAYS: number;
    NEW_BOARDS: RateLimit;
    CONNECTIONS: RateLimit;
  }
}
