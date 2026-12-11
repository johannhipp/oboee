import {
  bindings,
  defineConfig,
  defineWorker,
  exports as cfExports,
} from "cf/config";

import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

export default defineConfig({
  accountId: "f17f560a542d930a78879c1494aad951",
  worker: defineWorker({
    name: "oboe",
    entrypoint,
    compatibilityDate: "2026-12-11",
    compatibilityFlags: ["nodejs_compat"],
    domains: ["oboe.sh", "www.oboe.sh"],
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        invocationLogs: true,
        persist: true,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
        persist: true,
      },
    },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    exports: {
      default: cfExports.worker(),
      MppxStore: cfExports.durableObject({ storage: "sqlite" }),
    },
    env: {
      ASSETS: bindings.assets(),
    },
  }),
});
