/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";

import { internal } from "./_generated/api";
import schema from "./schema";
import { TEMPO_MODERATO_PATH_USD } from "../shared/domain/tempo";

const modules = import.meta.glob("./**/*.ts");

const ORIGINAL_DEMO_ENABLED = process.env.OBOE_DEMO_ENABLED;
const ORIGINAL_NETWORK_MODE = process.env.OBOE_NETWORK_MODE;
const ORIGINAL_ENVIRONMENT = process.env.OBOE_ENVIRONMENT;

const restoreEnv = () => {
  if (ORIGINAL_DEMO_ENABLED === undefined) {
    delete process.env.OBOE_DEMO_ENABLED;
  } else {
    process.env.OBOE_DEMO_ENABLED = ORIGINAL_DEMO_ENABLED;
  }
  if (ORIGINAL_NETWORK_MODE === undefined) {
    delete process.env.OBOE_NETWORK_MODE;
  } else {
    process.env.OBOE_NETWORK_MODE = ORIGINAL_NETWORK_MODE;
  }
  if (ORIGINAL_ENVIRONMENT === undefined) {
    delete process.env.OBOE_ENVIRONMENT;
  } else {
    process.env.OBOE_ENVIRONMENT = ORIGINAL_ENVIRONMENT;
  }
};

describe("CVE crowdfunding demo fixture", () => {
  afterEach(() => {
    restoreEnv();
  });

  it("fails closed when OBOE_DEMO_ENABLED is not enabled", async () => {
    delete process.env.OBOE_DEMO_ENABLED;
    const test = convexTest({ schema, modules });

    await expect(
      test.mutation(internal.demo.prepareCveCrowdfundingDemo, {
        runId: "omp-rehearsal-1",
      }),
    ).rejects.toThrow("Demo fixtures are disabled");
  });

  it("refuses mainnet or production environments even if demo flag is set", async () => {
    process.env.OBOE_DEMO_ENABLED = "true";
    process.env.OBOE_NETWORK_MODE = "mainnet";
    const test = convexTest({ schema, modules });

    await expect(
      test.mutation(internal.demo.prepareCveCrowdfundingDemo, {
        runId: "omp-rehearsal-1",
      }),
    ).rejects.toThrow("mainnet or production");
  });

  it("creates a fresh open Moderato request for every run", async () => {
    process.env.OBOE_DEMO_ENABLED = "true";
    delete process.env.OBOE_NETWORK_MODE;
    delete process.env.OBOE_ENVIRONMENT;
    const test = convexTest({ schema, modules });

    const first = await test.mutation(
      internal.demo.prepareCveCrowdfundingDemo,
      { runId: "omp-rehearsal-1" },
    );
    const second = await test.mutation(
      internal.demo.prepareCveCrowdfundingDemo,
      { runId: "omp-rehearsal-2" },
    );

    expect(first.rfsId).not.toBe(second.rfsId);
    expect(first).toMatchObject({
      currentAmountBaseUnits: "0",
      fundingThresholdBaseUnits: "9000",
      minimumContributionBaseUnits: "1000",
      nextState: "open",
    });

    const rows = await test.run((ctx) => ctx.db.query("rfs").collect());
    expect(rows).toHaveLength(2);
    expect(
      rows.every(
        (row) =>
          row.status === "open" &&
          row.fundingTokenAddress === TEMPO_MODERATO_PATH_USD &&
          row.currentAmountBaseUnits === BigInt(0),
      ),
    ).toBe(true);
  });

  it("rejects unsafe or ambiguous run identifiers", async () => {
    process.env.OBOE_DEMO_ENABLED = "true";
    const test = convexTest({ schema, modules });

    await expect(
      test.mutation(internal.demo.prepareCveCrowdfundingDemo, {
        runId: "../../production",
      }),
    ).rejects.toThrow("runId");
  });
});
