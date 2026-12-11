/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { applyContributionPayment } from "./contributions";
import { aggregateEarningsByAsset } from "./users";
import {
  cancelRfsForUser,
  claimRfsForUser,
  createRfsForUser,
  finalizeReviewImpl,
  reviewRfsForUser,
  submitRfsForUser,
  unclaimRfsForUser,
} from "./rfs";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const TOKEN = "0x20c0000000000000000000000000000000000000";

const VALID_MARKDOWN = `# Edge HTTP/2 Mitigation Playbook

## Detection
1. Monitor rapid stream resets per connection.
2. Alert when reset ratio exceeds 50%.

## Mitigation
Apply strict max concurrent streams and connection rate limits.`;

const VALID_SUMMARY =
  "Concrete HTTP/2 Rapid Reset detection, tuning, and rollback playbook.";

describe("RFS lifecycle and anti-abuse algorithms", () => {
  it("supports cancelling unfunded open requests but rejects cancelling funded ones", async () => {
    const t = convexTest({ schema, modules });

    const { rfsId } = await t.run((ctx) =>
      createRfsForUser(ctx, "author-1", {
        title: "Unfunded test",
        description: "Test description",
        scope: "Test scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(10),
        fundingTokenAddress: TOKEN,
      }),
    );

    await expect(
      t.run((ctx) => cancelRfsForUser(ctx, "other-user", rfsId)),
    ).rejects.toThrow("FORBIDDEN");

    const cancelled = await t.run((ctx) =>
      cancelRfsForUser(ctx, "author-1", rfsId),
    );
    expect(cancelled.nextState).toBe("cancelled");

    const { rfsId: fundedRfsId } = await t.run(async (ctx) => {
      const created = await createRfsForUser(ctx, "author-1", {
        title: "Funded test",
        description: "Test description",
        scope: "Test scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(10),
        fundingTokenAddress: TOKEN,
      });
      await applyContributionPayment(
        ctx,
        {
          rfsId: created.rfsId,
          amountBaseUnits: BigInt(10),
          currencyAddress: TOKEN,
          challengeId: "cancel-funded-1",
          receiptReference: "0x1",
        },
        { kind: "user", userId: "backer-1" },
      );
      return created;
    });

    await expect(
      t.run((ctx) => cancelRfsForUser(ctx, "author-1", fundedRfsId)),
    ).rejects.toThrow("INVALID_STATE");
  });

  it("enforces claim leases, voluntary unclaim, and reclamation after expiry", async () => {
    const t = convexTest({ schema, modules });
    const t0 = 1_700_000_000_000;
    const leaseMs = 60 * 60 * 1000; // 1h

    const { rfsId } = await t.run(async (ctx) => {
      const created = await createRfsForUser(ctx, "author-1", {
        title: "Lease test",
        description: "Test description",
        scope: "Test scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(10),
        fundingTokenAddress: TOKEN,
        claimLeaseMs: leaseMs,
      });
      await applyContributionPayment(
        ctx,
        {
          rfsId: created.rfsId,
          amountBaseUnits: BigInt(100),
          currencyAddress: TOKEN,
          challengeId: "lease-fund-1",
          receiptReference: "0x2",
        },
        { kind: "user", userId: "backer-1" },
      );
      return created;
    });

    await t.run((ctx) => claimRfsForUser(ctx, "claimant-1", rfsId, t0));

    // Another researcher cannot steal an active claim.
    await expect(
      t.run((ctx) => claimRfsForUser(ctx, "claimant-2", rfsId, t0 + 1000)),
    ).rejects.toThrow("ALREADY_CLAIMED");

    // Voluntary unclaim frees it immediately.
    await t.run((ctx) => unclaimRfsForUser(ctx, "claimant-1", rfsId, t0 + 1000));
    await t.run((ctx) => claimRfsForUser(ctx, "claimant-2", rfsId, t0 + 2000));

    // Once claimant-2's lease expires, claimant-1 can reclaim it.
    await expect(
      t.run((ctx) =>
        submitRfsForUser(
          ctx,
          "claimant-2",
          {
            rfsId,
            contentMarkdown: VALID_MARKDOWN,
            summary: VALID_SUMMARY,
            tags: ["security"],
            purchasePriceBaseUnits: BigInt(50),
          },
          t0 + 2000 + leaseMs + 1,
        ),
      ),
    ).rejects.toThrow("INVALID_STATE");

    const reclaimed = await t.run((ctx) =>
      claimRfsForUser(ctx, "claimant-1", rfsId, t0 + 2000 + leaseMs + 1),
    );
    expect(reclaimed.claimantUserId).toBe("claimant-1");
  });

  it("enforces deliverable quality gate, anti-self-dealing review, and cumulative backer unlock", async () => {
    const t = convexTest({ schema, modules });
    const t0 = 1_700_000_000_000;

    const { rfsId } = await t.run(async (ctx) => {
      const created = await createRfsForUser(ctx, "author-1", {
        title: "Review & cumulative unlock test",
        description: "Test description",
        scope: "Test scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(50),
        fundingTokenAddress: TOKEN,
      });
      // Backer-1 has two 30-unit contributions (< 50 each, >= 50 cumulative!).
      await ctx.db.insert("contributions", {
        rfsId: created.rfsId,
        backerUserId: "backer-1",
        amountBaseUnits: BigInt(30),
        currencyAddress: TOKEN,
        challengeId: "split-1",
        receiptReference: "0x3",
        status: "accepted",
      });
      await ctx.db.insert("contributions", {
        rfsId: created.rfsId,
        backerUserId: "backer-1",
        amountBaseUnits: BigInt(30),
        currencyAddress: TOKEN,
        challengeId: "split-2",
        receiptReference: "0x4",
        status: "accepted",
      });
      // Backer-2 puts in 40 (< 50 minimum, so should NOT get backer_unlock).
      await ctx.db.insert("contributions", {
        rfsId: created.rfsId,
        backerUserId: "backer-2",
        amountBaseUnits: BigInt(40),
        currencyAddress: TOKEN,
        challengeId: "split-3",
        receiptReference: "0x5",
        status: "accepted",
      });
      await ctx.db.patch(created.rfsId, {
        currentAmountBaseUnits: BigInt(100),
        backerCount: 3,
        status: "funded",
      });
      return created;
    });

    await t.run((ctx) => claimRfsForUser(ctx, "claimant-1", rfsId, t0));

    // Reject low-substance submission.
    await expect(
      t.run((ctx) =>
        submitRfsForUser(
          ctx,
          "claimant-1",
          {
            rfsId,
            contentMarkdown: "# Too short",
            summary: "Short",
            tags: ["security"],
            purchasePriceBaseUnits: BigInt(50),
          },
          t0 + 100,
        ),
      ),
    ).rejects.toThrow("INVALID_SUMMARY");

    // Valid submission enters in_review.
    const submitted = await t.run((ctx) =>
      submitRfsForUser(
        ctx,
        "claimant-1",
        {
          rfsId,
          contentMarkdown: VALID_MARKDOWN,
          summary: VALID_SUMMARY,
          tags: ["security"],
          purchasePriceBaseUnits: BigInt(50),
        },
        t0 + 100,
      ),
    );
    expect(submitted.nextState).toBe("in_review");

    // Claimant cannot approve their own submission.
    await expect(
      t.run((ctx) =>
        reviewRfsForUser(
          ctx,
          "claimant-1",
          { rfsId, decision: "approve" },
          t0 + 200,
        ),
      ),
    ).rejects.toThrow("FORBIDDEN");

    // Backer-1 has 60/100 weight (60% >= 50% quorum) -> approving publishes immediately!
    const reviewed = await t.run((ctx) =>
      reviewRfsForUser(
        ctx,
        "backer-1",
        { rfsId, decision: "approve" },
        t0 + 300,
      ),
    );
    expect(reviewed.nextState).toBe("published");

    // Verify cumulative backer unlock: backer-1 gets accessGrant, backer-2 does not!
    const grants = await t.run((ctx) => ctx.db.query("accessGrants").collect());
    expect(grants.map((g) => g.userId)).toEqual(["backer-1"]);
  });

  it("rejects bad submissions back to funded and allows expired review auto-finalization", async () => {
    const t = convexTest({ schema, modules });
    const t0 = 1_700_000_000_000;
    const reviewWindowMs = 60_000;

    const { rfsId } = await t.run(async (ctx) => {
      const created = await createRfsForUser(ctx, "author-1", {
        title: "Reject then finalize test",
        description: "Test description",
        scope: "Test scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(10),
        fundingTokenAddress: TOKEN,
        reviewWindowMs,
      });
      await applyContributionPayment(
        ctx,
        {
          rfsId: created.rfsId,
          amountBaseUnits: BigInt(100),
          currencyAddress: TOKEN,
          challengeId: "reject-fund-1",
          receiptReference: "0x6",
        },
        { kind: "user", userId: "backer-1" },
      );
      return created;
    });

    await t.run((ctx) => claimRfsForUser(ctx, "claimant-bad", rfsId, t0));
    await t.run((ctx) =>
      submitRfsForUser(
        ctx,
        "claimant-bad",
        {
          rfsId,
          contentMarkdown: VALID_MARKDOWN,
          summary: VALID_SUMMARY,
          tags: ["security"],
          purchasePriceBaseUnits: BigInt(50),
        },
        t0 + 100,
      ),
    );

    const rejected = await t.run((ctx) =>
      reviewRfsForUser(
        ctx,
        "backer-1",
        { rfsId, decision: "reject", reason: "Missing rollback steps" },
        t0 + 200,
      ),
    );
    expect(rejected.nextState).toBe("funded");

    // New claimant claims, submits, and finalizes after review window elapses.
    await t.run((ctx) => claimRfsForUser(ctx, "claimant-good", rfsId, t0 + 300));
    const sub2 = await t.run((ctx) =>
      submitRfsForUser(
        ctx,
        "claimant-good",
        {
          rfsId,
          contentMarkdown: VALID_MARKDOWN,
          summary: VALID_SUMMARY,
          tags: ["security"],
          purchasePriceBaseUnits: BigInt(50),
        },
        t0 + 400,
      ),
    );
    expect(sub2.reviewEndsAt).toBe(t0 + 400 + reviewWindowMs);

    // Cannot finalize before reviewEndsAt.
    await expect(
      t.run((ctx) => finalizeReviewImpl(ctx, rfsId, t0 + 400 + 1000)),
    ).rejects.toThrow("INVALID_STATE");

    // Finalizes cleanly once reviewEndsAt passes.
    const finalized = await t.run((ctx) =>
      finalizeReviewImpl(ctx, rfsId, t0 + 400 + reviewWindowMs + 1),
    );
    expect(finalized.nextState).toBe("published");
  });

  it("handles mixed-rail MPP and x402 funding pools with per-protocol earnings attribution", async () => {
    const t = convexTest({ schema, modules });
    const t0 = 1_700_000_000_000;
    const BASE_SEPOLIA_USDC = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";

    const { rfsId } = await t.run(async (ctx) => {
      const created = await createRfsForUser(ctx, "author-1", {
        title: "Mixed rail RFS",
        description: "Test description",
        scope: "Test scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(50),
        fundingTokenAddress: TOKEN,
      });
      await applyContributionPayment(
        ctx,
        {
          rfsId: created.rfsId,
          amountBaseUnits: BigInt(50),
          currencyAddress: TOKEN,
          network: "eip155:42431",
          paymentProtocol: "mpp",
          challengeId: "mixed-mpp-1",
          receiptReference: `0x${"11".repeat(32)}`,
        },
        { kind: "user", userId: "backer-mpp" },
      );
      await applyContributionPayment(
        ctx,
        {
          rfsId: created.rfsId,
          amountBaseUnits: BigInt(50),
          currencyAddress: BASE_SEPOLIA_USDC,
          network: "eip155:84532",
          paymentProtocol: "x402",
          challengeId: "mixed-x402-1",
          receiptReference: `0x${"22".repeat(32)}`,
        },
        { kind: "user", userId: "backer-x402" },
      );
      return created;
    });

    await t.run((ctx) => claimRfsForUser(ctx, "claimant-mixed", rfsId, t0));
    await t.run((ctx) =>
      submitRfsForUser(
        ctx,
        "claimant-mixed",
        {
          rfsId,
          contentMarkdown: VALID_MARKDOWN,
          summary: VALID_SUMMARY,
          tags: ["security"],
          purchasePriceBaseUnits: BigInt(50),
        },
        t0 + 100,
      ),
    );
    const review = await t.run((ctx) =>
      reviewRfsForUser(
        ctx,
        "backer-x402",
        { rfsId, decision: "approve" },
        t0 + 200,
      ),
    );
    expect(review.nextState).toBe("published");

    const { entries, grants } = await t.run(async (ctx) => ({
      entries: await ctx.db.query("earningEntries").collect(),
      grants: await ctx.db.query("accessGrants").collect(),
    }));

    expect(grants.map((g) => g.userId).sort()).toEqual([
      "backer-mpp",
      "backer-x402",
    ]);
    expect(entries).toHaveLength(2);
    const summary = aggregateEarningsByAsset(entries);
    expect(summary).toHaveLength(2);
    expect(summary.map((s) => s.paymentProtocol).sort()).toEqual(["mpp", "x402"]);
  });

  it("aggregates mixed-case legacy contribution networks without colliding on funding source keys", async () => {
    const t = convexTest({ schema, modules });
    const t0 = 1_700_000_000_000;
    const BASE_SEPOLIA_USDC = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";

    const { rfsId } = await t.run(async (ctx) => {
      const created = await createRfsForUser(ctx, "author-legacy-case", {
        title: "Mixed case network legacy RFS",
        description: "Test description",
        scope: "Test scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(50),
        fundingTokenAddress: TOKEN,
      });
      await ctx.db.insert("contributions", {
        rfsId: created.rfsId,
        backerUserId: "backer-upper",
        amountBaseUnits: BigInt(50),
        currencyAddress: BASE_SEPOLIA_USDC.toUpperCase(),
        network: "EIP155:84532",
        paymentProtocol: "x402",
        challengeId: "legacy-case-1",
        receiptReference: `0x${"33".repeat(32)}`,
        status: "accepted",
      });
      await ctx.db.insert("contributions", {
        rfsId: created.rfsId,
        backerUserId: "backer-lower",
        amountBaseUnits: BigInt(50),
        currencyAddress: BASE_SEPOLIA_USDC,
        network: "eip155:84532",
        paymentProtocol: "x402",
        challengeId: "legacy-case-2",
        receiptReference: `0x${"44".repeat(32)}`,
        status: "accepted",
      });
      await ctx.db.patch(created.rfsId, {
        currentAmountBaseUnits: BigInt(100),
        status: "funded",
      });
      return created;
    });

    await t.run((ctx) => claimRfsForUser(ctx, "claimant-legacy-case", rfsId, t0));
    await t.run((ctx) =>
      submitRfsForUser(
        ctx,
        "claimant-legacy-case",
        {
          rfsId,
          contentMarkdown: VALID_MARKDOWN,
          summary: VALID_SUMMARY,
          tags: ["security"],
          purchasePriceBaseUnits: BigInt(50),
        },
        t0 + 100,
      ),
    );
    const review = await t.run((ctx) =>
      reviewRfsForUser(
        ctx,
        "backer-lower",
        { rfsId, decision: "approve" },
        t0 + 200,
      ),
    );
    expect(review.nextState).toBe("published");

    const entries = await t.run((ctx) => ctx.db.query("earningEntries").collect());
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      grossAmountBaseUnits: BigInt(100),
      network: "eip155:84532",
      currencyAddress: BASE_SEPOLIA_USDC,
      paymentProtocol: "x402",
    });
  });
});
