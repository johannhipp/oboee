import type { Store } from "mppx/server/core";

import type { MppStore } from "./mpp";
import { createMppStore } from "./mpp-store-factory";

type DurableObjectNamespace = Parameters<typeof Store.durableObject>[0];

let cachedMppStore: MppStore | undefined;

export const getMppStore = async (): Promise<MppStore | undefined> => {
  if (cachedMppStore) {
    return cachedMppStore;
  }

  try {
    const cfWorkersModule = ["cloudflare", "workers"].join(":");
    const workerModule = (await import(
      /* webpackIgnore: true */ /* @vite-ignore */ cfWorkersModule
    )) as {
      exports?: Record<string, unknown>;
    };
    const namespace = workerModule.exports?.MppxStore as
      | DurableObjectNamespace
      | undefined;
    if (!namespace) {
      return undefined;
    }
    cachedMppStore = createMppStore(namespace);
    return cachedMppStore;
  } catch {
    return undefined;
  }
};
