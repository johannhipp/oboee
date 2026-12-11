import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  accountId: "f17f560a542d930a78879c1494aad951",
  worker: defineWorker({
    name: "oboe",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-11",
    compatibilityFlags: ["nodejs_compat"],
    observability: {
      enabled: true,
    },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
    },
  }),
});
