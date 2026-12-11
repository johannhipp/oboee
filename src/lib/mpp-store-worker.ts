import { exports as cloudflareExports } from "cloudflare:workers";
import { Store } from "mppx/server/core";

export class MppxStore extends Store.DurableObjectStore {}

export const getWorkerExports = () =>
  cloudflareExports as Record<string, unknown>;
