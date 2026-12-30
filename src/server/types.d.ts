/** Tells TypeScript what `exports` from "cloudflare:workers" holds. */
declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import("./worker.js");
    durableNamespaces: "BoardServer";
  }
}
