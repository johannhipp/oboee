import { readFileSync } from "node:fs";
import { join } from "node:path";
import { listOperations } from "mppx/discovery";
import { describe, expect, it } from "vitest";

import { API_ROUTE_CONTRACT } from "./contract";
import {
  AGENT_OPERATION_IDS,
  API_REQUEST_EXAMPLES,
  buildOpenApiSpec,
  DOCUMENTED_API_ROUTES,
} from "./docs";

describe("contract-driven documentation", () => {
  it("renders every executable route with matching auth and payment metadata", () => {
    expect(DOCUMENTED_API_ROUTES).toEqual(API_ROUTE_CONTRACT);
  });

  it("generates an OpenAPI 3.1 spec covering all marketplace paths", () => {
    const spec = buildOpenApiSpec("https://oboe.sh");
    expect(spec.openapi).toBe("3.1.0");
    const fundPath = spec.paths["/api/rfs/{id}/fund"] as Record<
      string,
      Record<string, unknown>
    >;
    expect(fundPath.post["x-payment-protocols"]).toEqual([
      "mpp",
      "x402",
    ]);
    expect(fundPath.post["x-payment-info"]).toEqual({
      offers: [
        {
          amount: null,
          currency: "0x20c0000000000000000000000000000000000000",
          description:
            "Dynamic contribution amount supplied in the request body.",
          intent: "charge",
          method: "tempo",
        },
      ],
    });
    const paidOperations = listOperations(spec).filter(
      (operation) => operation.offers.length > 0,
    );
    expect(paidOperations.map(({ path }) => path)).toEqual([
      "/api/rfs/{id}/fund",
      "/api/skills/{id}/content",
    ]);
    expect(paidOperations.every(({ offers }) => offers[0].amount === null)).toBe(
      true,
    );
    expect(spec.paths["/api/rfs/{id}/review"]).toBeDefined();
    expect(spec.paths["/api/skills/{id}/content"]).toBeDefined();

    const skillsListPath = spec.paths["/api/skills"] as Record<
      string,
      { parameters?: Array<{ name: string; in: string }> }
    >;
    expect(skillsListPath.get.parameters?.map((p) => p.name)).toEqual([
      "status",
      "q",
      "tags",
      "authorId",
      "kind",
      "sort",
      "limit",
      "cursor",
    ]);

    const fundParams = (
      fundPath.post as { parameters?: Array<{ name: string; in: string }> }
    ).parameters;
    expect(fundParams?.map((p) => `${p.in}:${p.name}`)).toEqual([
      "path:id",
      "header:X-Oboe-Payment-Binding",
    ]);

    const contentPath = spec.paths["/api/skills/{id}/content"] as Record<
      string,
      { parameters?: Array<{ name: string; in: string }> }
    >;
    expect(contentPath.get.parameters?.map((p) => `${p.in}:${p.name}`)).toEqual([
      "path:id",
      "header:X-Oboe-Access-Token",
      "header:X-Oboe-Payment-Binding",
    ]);
  });

  it("advertises only enabled payment rails when MPP or x402 is disabled", () => {
    const x402Only = buildOpenApiSpec(
      "https://oboe.sh",
      "0x20c0000000000000000000000000000000000000",
      { mpp: false, x402: true },
    );
    const x402Fund = x402Only.paths["/api/rfs/{id}/fund"] as Record<
      string,
      Record<string, unknown>
    >;
    expect(x402Fund.post["x-payment-protocols"]).toEqual(["x402"]);
    expect(x402Fund.post["x-payment-info"]).toBeUndefined();

    const mppOnly = buildOpenApiSpec(
      "https://oboe.sh",
      "0x20c000000000000000000000b9537d11c60e8b50",
      { mpp: true, x402: false },
    );
    const mppContent = mppOnly.paths["/api/skills/{id}/content"] as Record<
      string,
      Record<string, unknown>
    >;
    expect(mppContent.get["x-payment-protocols"]).toEqual(["mpp"]);
    expect(mppContent.get["x-payment-info"]).toBeDefined();
  });

  it("keeps request examples complete", () => {
    for (const example of Object.values(API_REQUEST_EXAMPLES)) {
      expect(Object.keys(example.body).sort()).toEqual(
        [...example.requiredFields].sort(),
      );
    }
  });

  it("mentions every agent-facing operation in the static agent guide", () => {
    const guide = readFileSync(join(process.cwd(), "public/SKILL.md"), "utf8");
    for (const operationId of AGENT_OPERATION_IDS) {
      const route = API_ROUTE_CONTRACT.find(
        (candidate) => candidate.operationId === operationId,
      );
      expect(route).toBeDefined();
      expect(guide).toContain(`${route?.method} ${route?.path}`);
    }
  });
});
