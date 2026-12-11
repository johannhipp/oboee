import type { Store } from "mppx/server/core";

import type { MppStore } from "./mpp";
import { createMppStore } from "./mpp-store-factory";

type DurableObjectNamespace = Parameters<typeof Store.durableObject>[0];

let cachedMppStore: MppStore | undefined;
let mppStoreResolved = false;

export const getMppStore = async (): Promise<MppStore | undefined> => {
  if (mppStoreResolved) {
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
      mppStoreResolved = true;
      return undefined;
    }
    cachedMppStore = createMppStore(namespace);
    mppStoreResolved = true;
    return cachedMppStore;
  } catch {
    mppStoreResolved = true;
    return undefined;
  }
};
