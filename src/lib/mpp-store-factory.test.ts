import { describe, expect, it } from "vitest";

import { createMppStore } from "./mpp-store-factory";

const createNamespace = () => {
  const objects = new Map<string, Map<string, string>>();
  const claims = new Map<
    string,
    Map<string, { expires: number; owner?: string }>
  >();
  const objectNames: string[] = [];

  return {
    objectNames,
    idFromName(name: string) {
      objectNames.push(name);
      return name;
    },
    get(id: string) {
      const values = objects.get(id) ?? new Map<string, string>();
      const replayClaims = claims.get(id) ?? new Map();
      objects.set(id, values);
      claims.set(id, replayClaims);
      return {
        async fetch(_url: string, init: RequestInit) {
          const body = JSON.parse(String(init.body)) as {
            op: string;
            key: string;
            value?: string;
            expected?: string | null;
            expires?: number;
            owner?: string;
          };
          switch (body.op) {
            case "get":
              return Response.json(values.get(body.key) ?? null);
            case "put":
              values.set(body.key, body.value!);
              return Response.json(true);
            case "delete":
              values.delete(body.key);
              return Response.json(true);
            case "swap": {
              const current = values.get(body.key) ?? null;
              if (current !== body.expected) {
                return Response.json({ applied: false, current });
              }
              if (body.value === null) values.delete(body.key);
              else values.set(body.key, body.value!);
              return Response.json({ applied: true });
            }
            case "claimReplay":
            case "claimReplayOwned": {
              const current = replayClaims.get(body.key);
              if (current && current.expires > Date.now()) {
                return Response.json(false);
              }
              replayClaims.set(body.key, {
                expires: body.expires!,
                ...(body.owner ? { owner: body.owner } : {}),
              });
              return Response.json(true);
            }
            case "releaseReplay":
              replayClaims.delete(body.key);
              return Response.json(true);
            default:
              return new Response("Unknown operation", { status: 400 });
          }
        },
      };
    },
  };
};

describe("persistent MPP Store adapter", () => {
  it("routes atomic replay claims to shared shards and persists values", async () => {
    const namespace = createNamespace();
    const store = createMppStore(namespace);

    await store.put("receipt:one", { amount: "10" });
    expect(await store.get("receipt:one")).toEqual({ amount: "10" });

    const expiry = Date.now() + 60_000;
    const tryClaim = store.tryClaim;
    if (!tryClaim) {
      throw new Error("Durable Object adapter lacks atomic replay claims.");
    }
    const claims = await Promise.all([
      tryClaim("payment:one", expiry, "owner-a"),
      tryClaim("payment:one", expiry, "owner-b"),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(
      namespace.objectNames.some((name) => name.startsWith("mppx:replay:v1:")),
    ).toBe(true);
  });
});
