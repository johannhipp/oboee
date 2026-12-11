import { Store } from "mppx/server/core";

type DurableObjectNamespace = Parameters<typeof Store.durableObject>[0];

export const createMppStore = (namespace: DurableObjectNamespace) =>
  Store.durableObject(namespace, { replayShards: 64 });
