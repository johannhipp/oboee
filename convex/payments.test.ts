/// <reference types="vite/client" />

import { anyApi } from "convex/server";
import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";

import { assertNoReceiptReplay } from "./lib/paymentBoundary";
import { verifyPaymentServerCommand } from "./lib/serverCommand";
import { MAX_CONVEX_INT64 } from "../shared/domain/networks";
import { createReceiptAccessToken } from "../shared/domain/receiptToken";
import type { PaymentServerCommand } from "../shared/server-command";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const TOKEN = "0x20c0000000000000000000000000000000000000";
const SERVER_SECRET = "0123456789abcdef0123456789abcdef";

process.env.OBOE_SERVER_COMMAND_SECRET = SERVER_SECRET;

type TestPaymentCommand = {
  operation: "fund" | "purchase";
  resourceId: string;
  amountBaseUnits: string;
  currencyAddress: string;
  challengeId: string;
  receiptReference: string;
  principalUserId?: string;
  paymentProtocol?: "mpp" | "x402";
  network?: string;
  issuedAt: number;
  expiresAt: number;
  nonce: string;
};

const canonicalizeTestCommand = (command: TestPaymentCommand) =>
  JSON.stringify([
    "oboe-payment-v2",
    command.operation,
    command.resourceId,
    command.amountBaseUnits,
    command.currencyAddress,
    command.challengeId,
    command.receiptReference,
    command.principalUserId ?? "",
    command.paymentProtocol ?? "",
    command.network ?? "",
    command.issuedAt,
    command.expiresAt,
    command.nonce,
  ]);

const signTestCommand = async (command: TestPaymentCommand) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SERVER_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(canonicalizeTestCommand(command)),
  );
  return Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

type PaymentTestArgs = {
  operation: TestPaymentCommand["operation"];
  resourceId: string;
  amountBaseUnits: bigint;
  currencyAddress: string;
  challengeId: string;
  receiptReference: string;
  principalUserId?: string;
  paymentProtocol?: "mpp" | "x402";
  network?: string;
  issuedAt?: number;
  expiresAt?: number;
  nonce?: string;
};

let testNonceCounter = 0;

const createTestEnvelope = async (args: PaymentTestArgs) => {
  const issuedAt = args.issuedAt ?? Date.now();
  const command: TestPaymentCommand = {
    operation: args.operation,
    resourceId: args.resourceId,
    amountBaseUnits: args.amountBaseUnits.toString(),
    currencyAddress: args.currencyAddress,
    challengeId: args.challengeId,
    receiptReference: args.receiptReference,
    ...(args.principalUserId ? { principalUserId: args.principalUserId } : {}),
    paymentProtocol: args.paymentProtocol ?? "mpp",
    network: args.network ?? "eip155:42431",
    issuedAt,
    expiresAt: args.expiresAt ?? issuedAt + 30_000,
    nonce: args.nonce ?? `nonce-${++testNonceCounter}-${args.challengeId}`,
  };
  return { command, signature: await signTestCommand(command) };
};

const recordPayment = async (
  t: TestConvex<typeof schema>,
  args: PaymentTestArgs,
) => t.mutation(anyApi.paymentIngress.record, await createTestEnvelope(args));

const insertRfs = async (
  t: TestConvex<typeof schema>,
  overrides: Partial<{
    currentAmountBaseUnits: bigint;
    fundingThresholdBaseUnits: bigint;
    minimumContributionBaseUnits: bigint;
    status: "open" | "funded" | "in_review" | "published" | "cancelled";
  }> = {},
) =>
  await t.run(async (ctx) =>
    await ctx.db.insert("rfs", {
      authorUserId: "author",
      title: "Focused request",
      description: "A useful description",
      scope: "A bounded scope",
      tags: ["test"],
      fundingThresholdBaseUnits: overrides.fundingThresholdBaseUnits ?? BigInt(100),
      minimumContributionBaseUnits:
        overrides.minimumContributionBaseUnits ?? BigInt(1),
      currentAmountBaseUnits: overrides.currentAmountBaseUnits ?? BigInt(0),
      fundingTokenAddress: TOKEN,
      status: overrides.status ?? "open",
    }),
  );

describe("payment recording", () => {
  it("accepts only an expiring signed ingress and records anonymous identity explicitly", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);
    const now = Date.now();
    const command: TestPaymentCommand = {
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: "10",
      currencyAddress: TOKEN,
      challengeId: "challenge-signed-ingress",
      receiptReference: "0xsigned-ingress",
      paymentProtocol: "mpp",
      network: "eip155:42431",
      issuedAt: now,
      expiresAt: now + 30_000,
      nonce: "nonce-signed-ingress",
    };

    const result = await t.mutation(anyApi.paymentIngress.record, {
      command,
      signature: await signTestCommand(command),
    });

    expect(result).toMatchObject({ operation: "fund" });
    const contribution = await t.run((ctx) =>
      ctx.db.query("contributions").withIndex("by_challengeId", (q) =>
        q.eq("challengeId", command.challengeId),
      ).unique(),
    );
    expect(contribution?.backerUserId).toBeUndefined();
    expect(contribution?.anonymousPaymentReference).toBe(command.challengeId);
  });

  it("returns the original contribution for an exact paid retry", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);
    const args = {
      operation: "fund" as const,
      resourceId: rfsId,
      amountBaseUnits: BigInt(100),
      currencyAddress: TOKEN,
      challengeId: "challenge-fund-1",
      receiptReference: "0xreceipt1",
    };

    const first = await recordPayment(t, args);
    const retry = await recordPayment(t, args);

    expect(retry).toEqual(first);
    const state = await t.run(async (ctx) => ({
      rfs: await ctx.db.get(rfsId),
      contributions: await ctx.db.query("contributions").collect(),
      events: await ctx.db.query("paymentEvents").collect(),
    }));
    expect(state.rfs?.currentAmountBaseUnits).toBe(BigInt(100));
    expect(state.rfs?.status).toBe("funded");
    expect(state.contributions).toHaveLength(1);
    expect(state.events).toHaveLength(1);
  });

  it("rejects replay of an already-consumed signed command nonce while allowing fresh idempotent retries", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);
    const oneTimeEnvelope = await createTestEnvelope({
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: BigInt(10),
      currencyAddress: TOKEN,
      challengeId: "challenge-one-time-nonce",
      receiptReference: "0xone-time-nonce",
    });
    const firstOneTime = await t.mutation(
      anyApi.paymentIngress.record,
      oneTimeEnvelope,
    );
    await expect(
      t.mutation(anyApi.paymentIngress.record, oneTimeEnvelope),
    ).rejects.toThrow("COMMAND_REPLAY");
    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        challengeId: "challenge-one-time-nonce",
        receiptReference: "0xone-time-nonce",
      }),
    ).resolves.toEqual(firstOneTime);
    const nonceRows = await t.run((ctx) =>
      ctx.db.query("paymentCommandNonces").collect(),
    );
    expect(nonceRows).toHaveLength(2);
  });

  it("rejects a reused contribution challenge with changed payment facts", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, { fundingThresholdBaseUnits: BigInt(1_000) });
    const args = {
      operation: "fund" as const,
      resourceId: rfsId,
      amountBaseUnits: BigInt(100),
      currencyAddress: TOKEN,
      challengeId: "challenge-fund-2",
      receiptReference: "0xreceipt2",
    };
    await recordPayment(t, args);

    await expect(
      recordPayment(t, {
        ...args,
        amountBaseUnits: BigInt(101),
      }),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  });

  it("rejects replaying one paid challenge across funding and purchase", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, { fundingThresholdBaseUnits: BigInt(1_000) });
    const skillId = await t.run(async (ctx) =>
      await ctx.db.insert("skills", {
        rfsId,
        authorUserId: "author",
        contentMarkdown: "# Full content",
        summary: "Summary",
        tags: ["test"],
        purchasePriceBaseUnits: BigInt(50),
        status: "published",
      }),
    );

    await recordPayment(t, {
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: BigInt(50),
      currencyAddress: TOKEN,
      challengeId: "challenge-cross-resource",
      receiptReference: "0xshared-receipt",
    });

    await expect(
      recordPayment(t, {
        operation: "purchase",
        resourceId: skillId,
        amountBaseUnits: BigInt(50),
        currencyAddress: TOKEN,
        challengeId: "challenge-cross-resource",
        receiptReference: "0xshared-receipt",
      }),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  });

  it("returns the original purchase for an exact paid retry without duplicate grants", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, {
      currentAmountBaseUnits: BigInt(100),
      status: "published",
    });
    const skillId = await t.run(async (ctx) =>
      await ctx.db.insert("skills", {
        rfsId,
        authorUserId: "author",
        contentMarkdown: "# Full content",
        summary: "Summary",
        tags: ["test"],
        purchasePriceBaseUnits: BigInt(50),
        status: "published",
      }),
    );
    const args = {
      operation: "purchase" as const,
      resourceId: skillId,
      amountBaseUnits: BigInt(50),
      currencyAddress: TOKEN,
      challengeId: "challenge-buy-1",
      receiptReference: "0xreceipt3",
    };

    const first = await recordPayment(t, args);
    const retry = await recordPayment(t, args);

    expect(retry).toEqual(first);
    const state = await t.run(async (ctx) => ({
      purchases: await ctx.db.query("purchases").collect(),
      grants: await ctx.db.query("accessGrants").collect(),
      entries: await ctx.db.query("earningEntries").collect(),
      events: await ctx.db.query("paymentEvents").collect(),
    }));
    expect(state.purchases).toHaveLength(1);
    expect(state.grants).toHaveLength(0);
    expect(state.entries).toHaveLength(1);
    expect(state.events).toHaveLength(1);
  });

  it("rejects purchases whose amount or token differs from the listing", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, { status: "published" });
    const skillId = await t.run(async (ctx) =>
      await ctx.db.insert("skills", {
        rfsId,
        authorUserId: "author",
        contentMarkdown: "# Full content",
        summary: "Summary",
        tags: [],
        purchasePriceBaseUnits: BigInt(50),
        status: "published",
      }),
    );

    await expect(
      recordPayment(t, {
        operation: "purchase",
        resourceId: skillId,
        amountBaseUnits: BigInt(49),
        currencyAddress: TOKEN,
        challengeId: "challenge-buy-low",
        receiptReference: "0xreceipt-low",
      }),
    ).rejects.toThrow("INVALID_AMOUNT");

    await expect(
      recordPayment(t, {
        operation: "purchase",
        resourceId: skillId,
        amountBaseUnits: BigInt(50),
        currencyAddress: "0x1111111111111111111111111111111111111111",
        challengeId: "challenge-buy-token",
        receiptReference: "0xreceipt-token",
      }),
    ).rejects.toThrow("INVALID_CURRENCY");
  });

  it("rejects unsigned, tampered, and expired payment commands", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);
    const baseArgs = {
      operation: "fund" as const,
      resourceId: rfsId,
      amountBaseUnits: BigInt(10),
      currencyAddress: TOKEN,
      challengeId: "challenge-untrusted",
      receiptReference: "0xreceipt-untrusted",
    };
    const envelope = await createTestEnvelope(baseArgs);

    await expect(
      t.mutation(anyApi.paymentIngress.record, {
        ...envelope,
        signature: "0".repeat(64),
      }),
    ).rejects.toThrow("INVALID_COMMAND");
    await expect(
      t.mutation(anyApi.paymentIngress.record, {
        command: { ...envelope.command, amountBaseUnits: "11" },
        signature: envelope.signature,
      }),
    ).rejects.toThrow("INVALID_COMMAND");

    const expiredAt = Date.now() - 1_000;
    await expect(
      recordPayment(t, {
        ...baseArgs,
        challengeId: "challenge-expired",
        issuedAt: expiredAt - 30_000,
        expiresAt: expiredAt,
      }),
    ).rejects.toThrow("INVALID_COMMAND");
  });

  it("attributes a verified browser payment handoff to its signed-in user", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);

    await recordPayment(t, {
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: BigInt(10),
      currencyAddress: TOKEN,
      challengeId: "challenge-browser",
      receiptReference: "0xreceipt-browser",
      principalUserId: "user-browser",
    });

    const contribution = await t.run((ctx) =>
      ctx.db.query("contributions").withIndex("by_challengeId", (query) =>
        query.eq("challengeId", "challenge-browser"),
      ).unique(),
    );
    expect(contribution?.backerUserId).toBe("user-browser");
    expect(contribution?.anonymousPaymentReference).toBeUndefined();
  });

  it("treats malformed and wrong-table public IDs as not found", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);

    await expect(
      t.query(anyApi.rfs.getPublic, { rfsId: "not-a-convex-id" }),
    ).rejects.toThrow("NOT_FOUND");
    await expect(
      t.query(anyApi.purchases.checkAccess, { skillId: rfsId }),
    ).resolves.toEqual({ hasAccess: false, skill: null });
  });

  it("never exposes paid Markdown through public metadata queries", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, { status: "published" });
    const skillId = await t.run(async (ctx) =>
      await ctx.db.insert("skills", {
        rfsId,
        authorUserId: "author",
        contentMarkdown: "# This must stay paid",
        summary: "Public summary",
        tags: ["security"],
        purchasePriceBaseUnits: BigInt(50),
        status: "published",
      }),
    );

    const access = await t.query(anyApi.purchases.checkAccess, { skillId });
    const detail = await t.query(anyApi.skills.getBySkill, { skillId });

    expect(access.hasAccess).toBe(false);
    expect(access.skill).not.toHaveProperty("contentMarkdown");
    expect(detail.skill).not.toHaveProperty("contentMarkdown");
    await expect(
      t.query(anyApi.purchases.readEntitledContent, { skillId }),
    ).resolves.toBeNull();
  });

  it("returns one-shot content only from a server-verified purchase", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, { status: "published" });
    const skillId = await t.run(async (ctx) =>
      await ctx.db.insert("skills", {
        rfsId,
        authorUserId: "author",
        contentMarkdown: "# Paid result",
        summary: "Public summary",
        tags: [],
        purchasePriceBaseUnits: BigInt(50),
        status: "published",
      }),
    );

    const purchase = await recordPayment(t, {
      operation: "purchase",
      resourceId: skillId,
      amountBaseUnits: BigInt(50),
      currencyAddress: TOKEN,
      challengeId: "challenge-one-shot",
      receiptReference: "0xreceipt-one-shot",
    });

    expect(purchase).toMatchObject({
      operation: "purchase",
      contentMarkdown: "# Paid result",
    });

    const purchaseId = (purchase as { purchaseId: string }).purchaseId;
    await expect(
      t.query(anyApi.purchases.verifyReceiptAccess, {
        skillId,
        purchaseId,
        receiptReference: "0xreceipt-one-shot",
        network: "eip155:42431",
      }),
    ).rejects.toThrow();

    const forgedToken = await createReceiptAccessToken(
      {
        skillId,
        purchaseId,
        receiptReference: "0xreceipt-one-shot",
        network: "eip155:42431",
      },
      "wrong-secret-0123456789abcdef0123456789abcdef",
    );
    await expect(
      t.query(anyApi.purchases.verifyReceiptAccess, {
        skillId,
        receiptAccessToken: forgedToken,
      }),
    ).resolves.toEqual({ valid: false });

    const receiptAccessToken = await createReceiptAccessToken(
      {
        skillId,
        purchaseId,
        receiptReference: "0xreceipt-one-shot",
        network: "eip155:42431",
      },
      SERVER_SECRET,
    );

    await expect(
      t.query(anyApi.purchases.verifyReceiptAccess, {
        skillId,
        receiptAccessToken,
      }),
    ).resolves.toMatchObject({
      valid: true,
      skillId,
      contentMarkdown: "# Paid result",
    });

    const wrongNetworkToken = await createReceiptAccessToken(
      {
        skillId,
        purchaseId,
        receiptReference: "0xreceipt-one-shot",
        network: "eip155:84532",
      },
      SERVER_SECRET,
    );
    await expect(
      t.query(anyApi.purchases.verifyReceiptAccess, {
        skillId,
        receiptAccessToken: wrongNetworkToken,
      }),
    ).resolves.toEqual({ valid: false });

    await expect(
      t.query(anyApi.purchases.verifyReceiptAccess, {
        skillId: "wrong_skill_id",
        receiptAccessToken,
      }),
    ).resolves.toEqual({ valid: false });
  });

  it("reconciles concurrent post-threshold funding on funded RFS and records refund obligations after close", async () => {
    const t = convexTest({ schema, modules });
    const fundedRfsId = await insertRfs(t, {
      currentAmountBaseUnits: BigInt(100),
      fundingThresholdBaseUnits: BigInt(100),
      status: "funded",
    });

    const postThreshold = await recordPayment(t, {
      operation: "fund",
      resourceId: fundedRfsId,
      amountBaseUnits: BigInt(25),
      currencyAddress: TOKEN,
      challengeId: "challenge-post-threshold",
      receiptReference: "0xpost-threshold",
      principalUserId: "late-backer",
    });
    expect(postThreshold).toMatchObject({
      operation: "fund",
      outcome: "accepted_post_threshold",
      rfsNextState: "funded",
    });
    const fundedRfs = await t.run((ctx) => ctx.db.get(fundedRfsId));
    expect(fundedRfs?.currentAmountBaseUnits).toBe(BigInt(125));

    const publishedRfsId = await insertRfs(t, {
      currentAmountBaseUnits: BigInt(100),
      fundingThresholdBaseUnits: BigInt(100),
      status: "published",
    });
    const refundDue = await recordPayment(t, {
      operation: "fund",
      resourceId: publishedRfsId,
      amountBaseUnits: BigInt(25),
      currencyAddress: TOKEN,
      challengeId: "challenge-late-published",
      receiptReference: "0xlate-published",
    });
    expect(refundDue).toMatchObject({
      operation: "fund",
      outcome: "refund_due",
      rfsNextState: "published",
    });
    const obligations = await t.run((ctx) =>
      ctx.db.query("refundObligations").collect(),
    );
    expect(obligations).toHaveLength(1);
    expect(obligations[0]).toMatchObject({
      challengeId: "challenge-late-published",
      amountBaseUnits: BigInt(25),
      status: "pending",
    });
  });

  it("rejects contributions with mismatched currency when no multi-rail protocol is specified", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);

    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(10),
        currencyAddress: "0x1111111111111111111111111111111111111111",
        challengeId: "challenge-bad-currency",
        receiptReference: "0xbad-currency",
      }),
    ).rejects.toThrow("INVALID_CURRENCY");
  });

  it("accepts Base Sepolia USDC via x402 in testnet mode and rejects Base Mainnet USDC in testnet mode", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);

    const x402Fund = await recordPayment(t, {
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: BigInt(50),
      currencyAddress: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
      paymentProtocol: "x402",
      network: "eip155:84532",
      challengeId: "x402:sepolia-fund",
      receiptReference: "0xbasesepolia",
    });
    expect(x402Fund).toMatchObject({
      operation: "fund",
      outcome: "accepted",
    });

    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(50),
        currencyAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        paymentProtocol: "x402",
        network: "eip155:8453",
        challengeId: "x402:mainnet-rejected-in-testnet",
        receiptReference: "0xbasemainnet",
      }),
    ).rejects.toThrow("INVALID_CURRENCY");
  });

  it("rejects receiptReference replay across distinct challengeIds and half-populated v2 commands", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);

    await recordPayment(t, {
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: BigInt(10),
      currencyAddress: TOKEN,
      paymentProtocol: "mpp",
      network: "eip155:42431",
      challengeId: "challenge-first-receipt",
      receiptReference: `0x${"ff".repeat(32)}`,
    });

    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        paymentProtocol: "mpp",
        network: "eip155:42431",
        challengeId: "challenge-second-receipt",
        receiptReference: `0x${"FF".repeat(32)}`,
      }),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");

    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        paymentProtocol: "mpp",
        network: "   ",
        challengeId: "challenge-empty-network",
        receiptReference: `0x${"ee".repeat(32)}`,
      }),
    ).rejects.toThrow("INVALID_COMMAND");

    // Legacy v1 canonicalization signature is rejected now that only v2 is accepted.
    const v1Command: TestPaymentCommand = {
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: "10",
      currencyAddress: TOKEN,
      challengeId: "challenge-legacy-v1-command",
      receiptReference: `0x${"ed".repeat(32)}`,
      paymentProtocol: "mpp",
      network: "eip155:42431",
      issuedAt: Date.now(),
      expiresAt: Date.now() + 30_000,
      nonce: "nonce-legacy-v1-cmd",
    };
    const v1Key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(SERVER_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const v1SigBytes = await crypto.subtle.sign(
      "HMAC",
      v1Key,
      new TextEncoder().encode(
        JSON.stringify([
          "oboe-payment-v1",
          v1Command.operation,
          v1Command.resourceId,
          v1Command.amountBaseUnits,
          v1Command.currencyAddress,
          v1Command.challengeId,
          v1Command.receiptReference,
          "",
          v1Command.issuedAt,
          v1Command.expiresAt,
          v1Command.nonce,
        ]),
      ),
    );
    const v1Signature = Array.from(new Uint8Array(v1SigBytes), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    await expect(
      t.mutation(anyApi.paymentIngress.record, {
        command: v1Command,
        signature: v1Signature,
      }),
    ).rejects.toThrow("INVALID_COMMAND");

    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        paymentProtocol: "mpp",
        network: "tempo-moderato",
        challengeId: "challenge-bad-caip2",
        receiptReference: `0x${"dd".repeat(32)}`,
      }),
    ).rejects.toThrow("INVALID_COMMAND");

    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        paymentProtocol: "mpp",
        network: "eip155:84532",
        challengeId: "challenge-rail-mismatch",
        receiptReference: `0x${"cc".repeat(32)}`,
      }),
    ).rejects.toThrow("INVALID_COMMAND");

    // Pre-existing legacy mixed-case paymentEvent rows still trigger conflict against canonical lowercase replays.
    const legacyMixedReceipt = `0xAbCd${"12".repeat(30)}`;
    const legacyEventId = await t.run(async (ctx) =>
      ctx.db.insert("paymentEvents", {
        type: "fund",
        resourceId: rfsId,
        challengeId: "challenge-legacy-mixed",
        receiptReference: legacyMixedReceipt,
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        network: "eip155:42431",
        paymentProtocol: "mpp",
        status: "accepted",
      }),
    );
    await expect(
      t.run((ctx) =>
        assertNoReceiptReplay(ctx, {
          challengeId: "challenge-legacy-mixed-replay",
          receiptReference: legacyMixedReceipt.toLowerCase(),
          network: "eip155:42431",
        }),
      ),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");

    const migration = await t.mutation(
      anyApi.paymentIngress.backfillReceiptReferenceNormalized,
      { paginationOpts: { numItems: 10, cursor: null } },
    );
    expect(migration).toMatchObject({ isDone: true, updated: 1 });
    const migrated = await t.run((ctx) => ctx.db.get(legacyEventId));
    expect(migrated?.receiptReferenceNormalized).toBe(
      legacyMixedReceipt.toLowerCase(),
    );
    await expect(
      t.run((ctx) =>
        assertNoReceiptReplay(ctx, {
          challengeId: "challenge-legacy-mixed-after-backfill",
          receiptReference: legacyMixedReceipt.toLowerCase(),
          network: "eip155:42431",
        }),
      ),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  });

  it("records a refund obligation when contribution funding would overflow Convex int64", async () => {
    const t = convexTest({ schema, modules });
    const initialTotal = MAX_CONVEX_INT64 - BigInt(5);
    const rfsId = await insertRfs(t, {
      currentAmountBaseUnits: initialTotal,
      fundingThresholdBaseUnits: BigInt(100),
      status: "funded",
    });

    const outcome = await recordPayment(t, {
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: BigInt(10),
      currencyAddress: TOKEN,
      challengeId: "challenge-int64-overflow",
      receiptReference: `0x${"aa".repeat(32)}`,
    });

    expect(outcome).toMatchObject({
      operation: "fund",
      outcome: "refund_due",
      rfsNextState: "funded",
    });
    const rfs = await t.run((ctx) => ctx.db.get(rfsId));
    expect(rfs?.currentAmountBaseUnits).toBe(initialTotal);
    const obligations = await t.run((ctx) =>
      ctx.db.query("refundObligations").collect(),
    );
    expect(obligations).toHaveLength(1);
    expect(obligations[0]).toMatchObject({
      challengeId: "challenge-int64-overflow",
      reason: "RFS funding total exceeded int64 storage limit.",
      status: "pending",
    });
  });

  it("rejects commands exceeding Convex int64 amount or oversized identifier fields", async () => {
    const now = Date.now();
    const baseCommand: PaymentServerCommand = {
      operation: "fund",
      resourceId: "rfs_123",
      amountBaseUnits: (MAX_CONVEX_INT64 + BigInt(1)).toString(),
      currencyAddress: TOKEN,
      challengeId: "challenge-int64-limit",
      receiptReference: `0x${"bb".repeat(32)}`,
      paymentProtocol: "mpp",
      network: "eip155:42431",
      issuedAt: now,
      expiresAt: now + 30_000,
      nonce: "nonce-int64-limit-1234",
    };

    await expect(
      verifyPaymentServerCommand(
        baseCommand,
        await signTestCommand(baseCommand),
        now,
      ),
    ).rejects.toThrow("INVALID_COMMAND");

    const oversizedResource: PaymentServerCommand = {
      ...baseCommand,
      amountBaseUnits: "100",
      resourceId: "r".repeat(129),
    };
    await expect(
      verifyPaymentServerCommand(
        oversizedResource,
        await signTestCommand(oversizedResource),
        now,
      ),
    ).rejects.toThrow("INVALID_COMMAND");

    const oversizedChallenge: PaymentServerCommand = {
      ...baseCommand,
      amountBaseUnits: "100",
      challengeId: "c".repeat(513),
    };
    await expect(
      verifyPaymentServerCommand(
        oversizedChallenge,
        await signTestCommand(oversizedChallenge),
        now,
      ),
    ).rejects.toThrow("INVALID_COMMAND");
  });

  it("rejects invalid currency or network on closed RFS before creating refund obligations", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, { status: "published" });

    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(10),
        currencyAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        paymentProtocol: "mpp",
        network: "eip155:42431",
        challengeId: "challenge-invalid-currency-closed",
        receiptReference: `0x${"cc".repeat(32)}`,
      }),
    ).rejects.toThrow("INVALID_CURRENCY");

    const [obligations, events] = await t.run((ctx) =>
      Promise.all([
        ctx.db.query("refundObligations").collect(),
        ctx.db.query("paymentEvents").collect(),
      ]),
    );
    expect(obligations).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("blocks receipt replay across case-mismatched network strings", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t);
    const receiptReference = `0x${"dd".repeat(32)}`;

    await t.run(async (ctx) => {
      await ctx.db.insert("paymentEvents", {
        type: "fund",
        resourceId: rfsId,
        challengeId: "challenge-uppercase-network",
        receiptReference,
        amountBaseUnits: BigInt(10),
        currencyAddress: TOKEN,
        network: "EIP155:42431",
        paymentProtocol: "mpp",
        status: "accepted",
      });
    });

    await expect(
      t.run((ctx) =>
        assertNoReceiptReplay(ctx, {
          challengeId: "challenge-lowercase-replay",
          receiptReference,
          network: "eip155:42431",
        }),
      ),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  });

  it("rejects retrying legacy contribution and purchase challenges with mismatched network or protocol", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, { status: "published" });
    const skillId = await t.run(async (ctx) =>
      ctx.db.insert("skills", {
        rfsId,
        authorUserId: "author",
        contentMarkdown: "# Full content",
        summary: "Summary",
        tags: ["test"],
        purchasePriceBaseUnits: BigInt(50),
        status: "published",
      }),
    );

    const contribChallengeId = "legacy-contrib-challenge-1";
    const purchaseChallengeId = "legacy-purchase-challenge-1";
    await t.run(async (ctx) => {
      await ctx.db.insert("contributions", {
        rfsId,
        backerUserId: "user-legacy",
        amountBaseUnits: BigInt(100),
        currencyAddress: TOKEN,
        network: "eip155:42431",
        paymentProtocol: "mpp",
        challengeId: contribChallengeId,
        receiptReference: `0x${"e1".repeat(32)}`,
        status: "accepted",
      });
      await ctx.db.insert("purchases", {
        skillId,
        buyerUserId: "user-legacy",
        amountBaseUnits: BigInt(50),
        currencyAddress: TOKEN,
        network: "eip155:42431",
        paymentProtocol: "mpp",
        challengeId: purchaseChallengeId,
        receiptReference: `0x${"e2".repeat(32)}`,
      });
    });

    await expect(
      recordPayment(t, {
        operation: "fund",
        resourceId: rfsId,
        amountBaseUnits: BigInt(100),
        currencyAddress: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
        network: "eip155:84532",
        paymentProtocol: "x402",
        challengeId: contribChallengeId,
        receiptReference: `0x${"e1".repeat(32)}`,
        principalUserId: "user-legacy",
      }),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");

    await expect(
      recordPayment(t, {
        operation: "purchase",
        resourceId: skillId,
        amountBaseUnits: BigInt(50),
        currencyAddress: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
        network: "eip155:84532",
        paymentProtocol: "x402",
        challengeId: purchaseChallengeId,
        receiptReference: `0x${"e2".repeat(32)}`,
        principalUserId: "user-legacy",
      }),
    ).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  });

  it("records a durable refund_due obligation when settled contribution is below RFS minimum", async () => {
    const t = convexTest({ schema, modules });
    const rfsId = await insertRfs(t, {
      minimumContributionBaseUnits: BigInt(100),
      fundingThresholdBaseUnits: BigInt(1_000),
      currentAmountBaseUnits: BigInt(0),
      status: "open",
    });

    const outcome = await recordPayment(t, {
      operation: "fund",
      resourceId: rfsId,
      amountBaseUnits: BigInt(25),
      currencyAddress: TOKEN,
      paymentProtocol: "mpp",
      network: "eip155:42431",
      challengeId: "challenge-below-min-settled",
      receiptReference: `0x${"f1".repeat(32)}`,
    });

    expect(outcome).toMatchObject({
      operation: "fund",
      outcome: "refund_due",
      rfsNextState: "open",
    });

    const [rfs, events, obligations] = await t.run((ctx) =>
      Promise.all([
        ctx.db.get(rfsId),
        ctx.db.query("paymentEvents").collect(),
        ctx.db.query("refundObligations").collect(),
      ]),
    );
    expect(rfs?.currentAmountBaseUnits).toBe(BigInt(0));
    expect(rfs?.status).toBe("open");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      challengeId: "challenge-below-min-settled",
      status: "refund_due",
      amountBaseUnits: BigInt(25),
    });
    expect(obligations).toHaveLength(1);
    expect(obligations[0]).toMatchObject({
      challengeId: "challenge-below-min-settled",
      status: "pending",
      reason: "Payment settled below the RFS minimum contribution.",
    });
  });
});
