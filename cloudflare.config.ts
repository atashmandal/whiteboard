import { defineConfig, exports } from "cf/config";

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
    exports: {
      BoardServer: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
