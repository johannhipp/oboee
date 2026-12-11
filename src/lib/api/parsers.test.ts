import { describe, expect, it } from "vitest";

import { MAX_CONVEX_INT64 } from "../../../shared/domain/networks";
import {
  parseCreateRfsRequest,
  parseFundRequest,
  parseMarketplaceQuery,
  parseSubmitSkillRequest,
  requireIdempotencyKey,
} from "./parsers";

describe("API request parsers", () => {
  it("accepts only explicit string base units at the JSON boundary", async () => {
    const request = new Request("https://oboe.test/api/rfs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Title",
        description: "Description",
        scope: "Scope",
        tags: [" Security ", "security"],
        fundingThresholdBaseUnits: "9000",
        minimumContributionBaseUnits: "1",
      }),
    });
    await expect(parseCreateRfsRequest(request)).resolves.toEqual({
      title: "Title",
      description: "Description",
      scope: "Scope",
      tags: ["security"],
      fundingThresholdBaseUnits: BigInt(9_000),
      minimumContributionBaseUnits: BigInt(1),
    });
  });

  it("parses decimal payment amounts without Number", async () => {
    const request = new Request("https://oboe.test/api/rfs/id/fund", {
      method: "POST",
      body: JSON.stringify({ amount: "0.003" }),
    });
    await expect(parseFundRequest(request)).resolves.toEqual({
      amount: "0.003",
      amountBaseUnits: BigInt(3_000),
    });
  });

  it("normalizes CSV and repeated tag filters identically", () => {
    expect(
      parseMarketplaceQuery("https://oboe.test/api/skills?tags=security,tempo")
        .tags,
    ).toEqual(["security", "tempo"]);
    expect(
      parseMarketplaceQuery(
        "https://oboe.test/api/skills?tags=security&tags=tempo",
      ).tags,
    ).toEqual(["security", "tempo"]);
  });

  it("requires a non-empty idempotency key when a route opts into one", () => {
    expect(() => requireIdempotencyKey(new Headers())).toThrow(
      "Idempotency-Key is required",
    );
    expect(
      requireIdempotencyKey(new Headers({ "Idempotency-Key": " retry-1 " })),
    ).toBe("retry-1");
  });

  it("enforces bounded input lengths on titles and tags", async () => {
    const oversizedRequest = new Request("https://oboe.test/api/rfs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "x".repeat(201),
        description: "Description",
        scope: "Scope",
        tags: ["security"],
        fundingThresholdBaseUnits: "9000",
        minimumContributionBaseUnits: "1",
      }),
    });
    await expect(parseCreateRfsRequest(oversizedRequest)).rejects.toThrow(
      "title must be at most 200",
    );
  });

  it("parses kind filters, trims fund decimals, and rejects int64 overflows or malformed query bounds", async () => {
    expect(
      parseMarketplaceQuery("https://oboe.test/api/skills?kind=skill&limit=25"),
    ).toMatchObject({ kind: "skill", limit: 25 });
    expect(
      parseMarketplaceQuery("https://oboe.test/api/skills?kind=request"),
    ).toMatchObject({ kind: "request" });
    expect(() =>
      parseMarketplaceQuery("https://oboe.test/api/skills?kind=invalid"),
    ).toThrow("kind filter is invalid");
    expect(() =>
      parseMarketplaceQuery("https://oboe.test/api/skills?limit=1e1"),
    ).toThrow("limit must be an integer from 1 to 50");
    expect(() =>
      parseMarketplaceQuery(`https://oboe.test/api/skills?q=${"a".repeat(201)}`),
    ).toThrow("q must be at most 200");
    expect(() =>
      parseMarketplaceQuery(
        `https://oboe.test/api/skills?cursor=${"c".repeat(129)}`,
      ),
    ).toThrow("cursor is invalid");

    await expect(
      parseFundRequest(
        new Request("https://oboe.test/api/rfs/id/fund", {
          method: "POST",
          body: JSON.stringify({ amount: "  0.003  " }),
        }),
      ),
    ).resolves.toEqual({
      amount: "0.003",
      amountBaseUnits: BigInt(3_000),
    });

    const overInt64 = (MAX_CONVEX_INT64 + BigInt(1)).toString();
    await expect(
      parseCreateRfsRequest(
        new Request("https://oboe.test/api/rfs", {
          method: "POST",
          body: JSON.stringify({
            title: "Title",
            description: "Description",
            scope: "Scope",
            tags: ["security"],
            fundingThresholdBaseUnits: overInt64,
            minimumContributionBaseUnits: "1",
          }),
        }),
      ),
    ).rejects.toThrow("int64");

    await expect(
      parseSubmitSkillRequest(
        new Request("https://oboe.test/api/rfs/id/submit", {
          method: "POST",
          body: JSON.stringify({
            contentMarkdown: "# Valid\nLine 2\nLine 3",
            summary: "Valid summary of enough characters.",
            tags: ["security"],
            purchasePriceBaseUnits: overInt64,
          }),
        }),
      ),
    ).rejects.toThrow("int64");
  });
});
