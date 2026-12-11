/// <reference types="vite/client" />

import { anyApi } from "convex/server";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const TOKEN = "0x20c0000000000000000000000000000000000000";

describe("marketplace read model", () => {
  it("returns bounded, searchable discriminated metadata without paid content", async () => {
    const t = convexTest({ schema, modules });
    const { openRfsId, publishedRfsId, skillId } = await t.run(async (ctx) => {
      const base = {
        authorUserId: "author",
        description: "Origin desynchronization research",
        scope: "Gateway defenses",
        tags: ["security", "http"],
        fundingThresholdBaseUnits: BigInt(9_000),
        minimumContributionBaseUnits: BigInt(1),
        currentAmountBaseUnits: BigInt(0),
        fundingTokenAddress: TOKEN,
      };
      const openRfsId = await ctx.db.insert("rfs", {
        ...base,
        title: "Open request",
        status: "open",
      });
      const publishedRfsId = await ctx.db.insert("rfs", {
        ...base,
        title: "Published request",
        currentAmountBaseUnits: BigInt(9_000),
        status: "published",
      });
      const skillId = await ctx.db.insert("skills", {
        rfsId: publishedRfsId,
        authorUserId: "author",
        contentMarkdown: "# Secret paid content",
        summary: "Rapid Reset response playbook",
        tags: ["security", "http2"],
        purchasePriceBaseUnits: BigInt(5_000),
        status: "published",
      });
      return { openRfsId, publishedRfsId, skillId };
    });

    const first = await t.query(anyApi.marketplace.list, { limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.isDone).toBe(false);
    const second = await t.query(anyApi.marketplace.list, {
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(second.items).toHaveLength(1);
    expect(new Set([...first.items, ...second.items].map((item) => item.itemId))).toEqual(
      new Set([openRfsId, skillId]),
    );

    const search = await t.query(anyApi.marketplace.list, {
      q: "rapid reset",
      tags: [" SECURITY ", "http2"],
      limit: 10,
    });
    expect(search.items).toHaveLength(1);
    expect(search.items[0]).toMatchObject({
      kind: "skill",
      itemId: skillId,
      skillId,
      rfsId: publishedRfsId,
      detailHref: `/browse/${publishedRfsId}`,
    });
    expect(search.items[0]).not.toHaveProperty("contentMarkdown");
  });

  it("supports multi-word relevance ranking, sorting modes, and excludes cancelled listings", async () => {
    const t = convexTest({ schema, modules });
    await t.run(async (ctx) => {
      const base = {
        authorUserId: "author",
        description: "Security playbook",
        scope: "Bounded scope",
        tags: ["security"],
        minimumContributionBaseUnits: BigInt(1),
        fundingTokenAddress: TOKEN,
      };
      await ctx.db.insert("rfs", {
        ...base,
        title: "Cancelled listing",
        fundingThresholdBaseUnits: BigInt(9_000),
        currentAmountBaseUnits: BigInt(0),
        status: "cancelled",
      });
      await ctx.db.insert("rfs", {
        ...base,
        title: "Small bounty nearly funded",
        fundingThresholdBaseUnits: BigInt(100),
        currentAmountBaseUnits: BigInt(90),
        backerCount: 5,
        status: "open",
      });
      await ctx.db.insert("rfs", {
        ...base,
        title: "Already funded request",
        fundingThresholdBaseUnits: BigInt(1_000),
        currentAmountBaseUnits: BigInt(1_200),
        backerCount: 2,
        status: "funded",
      });
      await ctx.db.insert("rfs", {
        ...base,
        title: "Large bounty HTTP2 NGINX",
        fundingThresholdBaseUnits: BigInt(9_000),
        currentAmountBaseUnits: BigInt(1_000),
        backerCount: 1,
        status: "open",
      });
    });

    const all = await t.query(anyApi.marketplace.list, {});
    expect(all.items.map((item: { title: string }) => item.title)).not.toContain(
      "Cancelled listing",
    );

    const byBounty = await t.query(anyApi.marketplace.list, { sort: "bounty" });
    expect(byBounty.items[0].title).toBe("Large bounty HTTP2 NGINX");

    const nearlyFunded = await t.query(anyApi.marketplace.list, {
      sort: "nearly_funded",
    });
    expect(nearlyFunded.items.map((item: { title: string }) => item.title)).toEqual([
      "Small bounty nearly funded",
      "Large bounty HTTP2 NGINX",
      "Already funded request",
    ]);

    const popular = await t.query(anyApi.marketplace.list, { sort: "popular" });
    expect(popular.items[0].title).toBe("Small bounty nearly funded");

    const multiWord = await t.query(anyApi.marketplace.list, {
      q: "nginx http2",
    });
    expect(multiWord.items).toHaveLength(1);
    expect(multiWord.items[0].title).toBe("Large bounty HTTP2 NGINX");
  });

  it("prioritizes exact/prefix search hits, breaks equal funding-ratio ties cleanly, and filters by authorId", async () => {
    const t = convexTest({ schema, modules });
    await t.run(async (ctx) => {
      await ctx.db.insert("rfs", {
        authorUserId: "author-a",
        title: "Body mention only",
        description: "Covers tempo replay protection details",
        scope: "Scope",
        tags: ["misc"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(1),
        currentAmountBaseUnits: BigInt(50),
        fundingTokenAddress: TOKEN,
        status: "open",
      });
      await ctx.db.insert("rfs", {
        authorUserId: "author-a",
        title: "Tempo replay protection",
        description: "Covers edge checks",
        scope: "Scope",
        tags: ["tempo"],
        fundingThresholdBaseUnits: BigInt(1_000),
        minimumContributionBaseUnits: BigInt(1),
        currentAmountBaseUnits: BigInt(500),
        fundingTokenAddress: TOKEN,
        status: "open",
      });
      await ctx.db.insert("rfs", {
        authorUserId: "author-a",
        title: "Cancelled item",
        description: "Should not appear",
        scope: "Scope",
        tags: ["tempo"],
        fundingThresholdBaseUnits: BigInt(500),
        minimumContributionBaseUnits: BigInt(1),
        currentAmountBaseUnits: BigInt(0),
        fundingTokenAddress: TOKEN,
        status: "cancelled",
      });
      await ctx.db.insert("rfs", {
        authorUserId: "author-b",
        title: "Other author listing",
        description: "Should be excluded when filtering author-a",
        scope: "Scope",
        tags: ["tempo"],
        fundingThresholdBaseUnits: BigInt(500),
        minimumContributionBaseUnits: BigInt(1),
        currentAmountBaseUnits: BigInt(250),
        fundingTokenAddress: TOKEN,
        status: "open",
      });
    });

    const exactSearch = await t.query(anyApi.marketplace.list, {
      q: "Tempo replay protection",
    });
    expect(exactSearch.items.map((item: { title: string }) => item.title)).toEqual([
      "Tempo replay protection",
      "Body mention only",
    ]);

    const tieBreak = await t.query(anyApi.marketplace.list, {
      sort: "nearly_funded",
      authorId: "author-a",
    });
    expect(tieBreak.items.map((item: { title: string }) => item.title)).toEqual([
      "Tempo replay protection",
      "Body mention only",
    ]);
  });

  it("derives legacy request/skill popularity fallbacks when counters are omitted and indexes skills by authorId", async () => {
    const t = convexTest({ schema, modules });
    await t.run(async (ctx) => {
      const legacyReqId = await ctx.db.insert("rfs", {
        authorUserId: "author-legacy",
        title: "Legacy request without backerCount",
        description: "Legacy RFS",
        scope: "Scope",
        tags: ["legacy"],
        fundingThresholdBaseUnits: BigInt(1_000),
        minimumContributionBaseUnits: BigInt(10),
        currentAmountBaseUnits: BigInt(20),
        fundingTokenAddress: TOKEN,
        status: "open",
      });
      await ctx.db.insert("contributions", {
        rfsId: legacyReqId,
        backerUserId: "backer-1",
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        challengeId: "legacy-ch-1",
        receiptReference: "0xlegacy1",
        status: "accepted",
      });
      await ctx.db.insert("contributions", {
        rfsId: legacyReqId,
        backerUserId: "backer-2",
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        challengeId: "legacy-ch-2",
        receiptReference: "0xlegacy2",
        status: "accepted",
      });

      await ctx.db.insert("rfs", {
        authorUserId: "author-legacy",
        title: "Zero backer request",
        description: "Zero backers",
        scope: "Scope",
        tags: ["legacy"],
        fundingThresholdBaseUnits: BigInt(1_000),
        minimumContributionBaseUnits: BigInt(10),
        currentAmountBaseUnits: BigInt(0),
        backerCount: 0,
        fundingTokenAddress: TOKEN,
        status: "open",
      });

      const publishedRfsId = await ctx.db.insert("rfs", {
        authorUserId: "requester-1",
        title: "Legacy skill without purchaseCount",
        description: "Published skill",
        scope: "Scope",
        tags: ["legacy"],
        fundingThresholdBaseUnits: BigInt(1_000),
        minimumContributionBaseUnits: BigInt(10),
        currentAmountBaseUnits: BigInt(1_000),
        backerCount: 1,
        fundingTokenAddress: TOKEN,
        status: "published",
      });
      const legacySkillId = await ctx.db.insert("skills", {
        rfsId: publishedRfsId,
        authorUserId: "author-legacy",
        contentMarkdown: "# Legacy skill content\nLine 2\nLine 3",
        summary: "Legacy published skill summary",
        tags: ["legacy"],
        purchasePriceBaseUnits: BigInt(500),
        status: "published",
      });
      for (const idx of [1, 2, 3]) {
        await ctx.db.insert("purchases", {
          skillId: legacySkillId,
          buyerUserId: `buyer-${idx}`,
          amountBaseUnits: BigInt(500),
          currencyAddress: TOKEN,
          challengeId: `legacy-buy-${idx}`,
          receiptReference: `0xbuy${idx}`,
        });
      }

      const otherPublishedRfsId = await ctx.db.insert("rfs", {
        authorUserId: "requester-2",
        title: "Other author skill",
        description: "Should be excluded by authorId filter",
        scope: "Scope",
        tags: ["legacy"],
        fundingThresholdBaseUnits: BigInt(1_000),
        minimumContributionBaseUnits: BigInt(10),
        currentAmountBaseUnits: BigInt(1_000),
        backerCount: 1,
        fundingTokenAddress: TOKEN,
        status: "published",
      });
      await ctx.db.insert("skills", {
        rfsId: otherPublishedRfsId,
        authorUserId: "author-other",
        contentMarkdown: "# Other skill content\nLine 2\nLine 3",
        summary: "Other published skill summary",
        tags: ["legacy"],
        purchasePriceBaseUnits: BigInt(500),
        purchaseCount: 1,
        status: "published",
      });
    });

    const popularAuthor = await t.query(anyApi.marketplace.list, {
      sort: "popular",
      authorId: "author-legacy",
    });
    expect(
      popularAuthor.items.map(
        (item: {
          title: string;
          kind: string;
          backerCount?: number;
          purchaseCount?: number;
        }) => ({
          title: item.title,
          kind: item.kind,
          count: item.kind === "request" ? item.backerCount : item.purchaseCount,
        }),
      ),
    ).toEqual([
      { title: "Legacy skill without purchaseCount", kind: "skill", count: 3 },
      { title: "Legacy request without backerCount", kind: "request", count: 2 },
      { title: "Zero backer request", kind: "request", count: 0 },
    ]);
  });

  it("stabilizes item-anchored pagination across concurrent inserts and keeps legacy offset cursors", async () => {
    const t = convexTest({ schema, modules });
    const { firstInsertedId } = await t.run(async (ctx) => {
      const base = {
        authorUserId: "author",
        description: "Pagination stability",
        scope: "Scope",
        tags: ["pagination"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(1),
        currentAmountBaseUnits: BigInt(0),
        fundingTokenAddress: TOKEN,
        status: "open" as const,
      };
      const firstInsertedId = await ctx.db.insert("rfs", {
        ...base,
        title: "Older listing",
      });
      await ctx.db.insert("rfs", {
        ...base,
        title: "Newest initial listing",
      });
      return { firstInsertedId };
    });

    const page1 = await t.query(anyApi.marketplace.list, {
      kind: "request",
      limit: 1,
    });
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toMatch(/^item:/);

    await t.run(async (ctx) => {
      await ctx.db.insert("rfs", {
        authorUserId: "author",
        title: "Concurrent listing inserted between pages",
        description: "Pagination stability",
        scope: "Scope",
        tags: ["pagination"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(1),
        currentAmountBaseUnits: BigInt(0),
        fundingTokenAddress: TOKEN,
        status: "open",
      });
    });

    const page2 = await t.query(anyApi.marketplace.list, {
      kind: "request",
      limit: 1,
      cursor: page1.nextCursor,
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0].itemId).toBe(firstInsertedId);
    expect(page2.items[0].itemId).not.toBe(page1.items[0].itemId);

    // Numeric legacy offset cursor remains accepted
    const offsetPage = await t.query(anyApi.marketplace.list, {
      kind: "request",
      limit: 1,
      cursor: "1",
    });
    expect(offsetPage.items).toHaveLength(1);

    await expect(
      t.query(anyApi.marketplace.list, { cursor: "item:nonexistent-id" }),
    ).rejects.toThrow("INVALID_CURSOR");
    await expect(
      t.query(anyApi.marketplace.list, { cursor: "item:" }),
    ).rejects.toThrow("INVALID_CURSOR");
  });
});
