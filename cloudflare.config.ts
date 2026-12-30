import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "whiteboard",
    compatibilityDate: "2026-12-01",
    entrypoint: "src/server/worker.ts",
    assets: {
      // Every address that is not a file shows the page, such as /b/<board>.
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    env: {
      /** A board that nobody has opened for so long is deleted. */
      UNUSED_DAYS: bindings.json(30),
      // Both limits are for one internet address. A school or an office often has a
      // single address for everyone. The second one is only approximate.
      NEW_BOARDS_PER_MINUTE: bindings.json(10),
      CONNECTIONS: bindings.rateLimit({ namespace: "1002", simple: { limit: 100, period: 60 } }),
    },
    exports: {
      BoardServer: exports.durableObject({ storage: "sqlite" }),
      Gate: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
