/// <reference types="vite/client" />

import { anyApi } from "convex/server";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import {
  aggregateEarningsByAsset,
  sumUnsettledTestnetEarningsBaseUnits,
} from "./users";
import {
  normalizePayoutWalletAddress,
  savePayoutWalletPreference,
} from "./lib/wallet";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

describe("payout wallet validation", () => {
  it("normalizes a valid address and rejects invalid or zero addresses", () => {
    expect(
      normalizePayoutWalletAddress(" 0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD "),
    ).toBe("0xabcdefabcdefabcdefabcdefabcdefabcdefabcd");
    expect(() => normalizePayoutWalletAddress("not-an-address")).toThrow(
      "INVALID_WALLET_ADDRESS",
    );
    expect(() =>
      normalizePayoutWalletAddress("0x0000000000000000000000000000000000000000"),
    ).toThrow("INVALID_WALLET_ADDRESS");
  });

  it("includes every immutable earning in the unsettled testnet total", () => {
    expect(
      sumUnsettledTestnetEarningsBaseUnits([
        { netAmountBaseUnits: BigInt(990) },
        { netAmountBaseUnits: BigInt(495) },
        {
          network: "EIP155:84532",
          currencyAddress: "0x036CBD53842C5426634E7929541EC2318F3DCF7E",
          netAmountBaseUnits: BigInt(200),
        },
        {
          network: "eip155:84532",
          currencyAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          netAmountBaseUnits: BigInt(5_000),
        },
        {
          network: "eip155:8453",
          currencyAddress: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
          netAmountBaseUnits: BigInt(9_000),
        },
        {
          network: "eip155:4217",
          currencyAddress: "0x20c000000000000000000000b9537d11c60e8b50",
          netAmountBaseUnits: BigInt(7_000),
        },
      ]),
    ).toBe(BigInt(1_685));

    expect(
      aggregateEarningsByAsset([
        {
          currencyAddress: "0x20C0000000000000000000000000000000000000",
          network: "EIP155:42431",
          grossAmountBaseUnits: BigInt(1_000),
          platformFeeBaseUnits: BigInt(10),
          netAmountBaseUnits: BigInt(990),
          entryCount: 4,
        },
        {
          currencyAddress: "0x20c0000000000000000000000000000000000000",
          network: "eip155:42431",
          grossAmountBaseUnits: BigInt(500),
          platformFeeBaseUnits: BigInt(5),
          netAmountBaseUnits: BigInt(495),
        },
      ]),
    ).toEqual([
      {
        network: "eip155:42431",
        currencyAddress: "0x20c0000000000000000000000000000000000000",
        grossAmountBaseUnits: BigInt(1_500),
        platformFeeBaseUnits: BigInt(15),
        netAmountBaseUnits: BigInt(1_485),
        entryCount: 5,
      },
    ]);
  });

  it("rejects unauthenticated writes and keeps one normalized row per user", async () => {
    const t = convexTest({ schema, modules });
    await expect(
      t.mutation(anyApi.users.updateWallet, {
        walletAddress: "0x1111111111111111111111111111111111111111",
      }),
    ).rejects.toThrow("UNAUTHORIZED");

    await t.run((ctx) =>
      savePayoutWalletPreference(
        ctx,
        "user-1",
        "0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD",
      ),
    );
    await t.run((ctx) =>
      savePayoutWalletPreference(
        ctx,
        "user-1",
        "0x1111111111111111111111111111111111111111",
      ),
    );
    const rows = await t.run((ctx) => ctx.db.query("payoutWallets").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].walletAddress).toBe(
      "0x1111111111111111111111111111111111111111",
    );
  });
});
