import { afterEach, describe, expect, it, vi } from "vitest";

import { createX402BindingToken, verifyX402BindingToken } from "./x402-binding";

const SECRET = "0123456789abcdef0123456789abcdef";
const NOW = 1_750_000_000_000;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("x402 binding tokens", () => {
  it("verifies a matching binding token and rejects tampered or mismatched fields", async () => {
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", SECRET);

    const token = await createX402BindingToken({
      principalUserId: "user-123",
      resourcePath: "/api/rfs/abc/fund",
      amountBaseUnits: BigInt(3000),
      network: "eip155:84532",
      iat: NOW,
    });

    await expect(
      verifyX402BindingToken(token, {
        resourcePath: "/api/rfs/abc/fund",
        amountBaseUnits: BigInt(3000),
        network: "eip155:84532",
        now: NOW + 1_000,
      }),
    ).resolves.toBe("user-123");

    const [encodedPayload, sig] = token.split(".");
    await expect(
      verifyX402BindingToken(`${encodedPayload}.${sig!.slice(0, -2)}aa`, {
        resourcePath: "/api/rfs/abc/fund",
        amountBaseUnits: BigInt(3000),
        network: "eip155:84532",
        now: NOW + 1_000,
      }),
    ).resolves.toBeNull();

    await expect(
      verifyX402BindingToken(token, {
        resourcePath: "/api/rfs/other/fund",
        amountBaseUnits: BigInt(3000),
        network: "eip155:84532",
        now: NOW + 1_000,
      }),
    ).resolves.toBeNull();

    await expect(
      verifyX402BindingToken(token, {
        resourcePath: "/api/rfs/abc/fund",
        amountBaseUnits: BigInt(5000),
        network: "eip155:84532",
        now: NOW + 1_000,
      }),
    ).resolves.toBeNull();

    await expect(
      verifyX402BindingToken(token, {
        resourcePath: "/api/rfs/abc/fund",
        amountBaseUnits: BigInt(3000),
        network: "eip155:8453",
        now: NOW + 1_000,
      }),
    ).resolves.toBeNull();
  });

  it("rejects expired, future-dated, and invalid binding parameters", async () => {
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", SECRET);

    const token = await createX402BindingToken({
      principalUserId: "user-123",
      resourcePath: "/api/skills/s1/content",
      amountBaseUnits: BigInt(5000),
      network: "eip155:84532",
      iat: NOW,
    });

    await expect(
      verifyX402BindingToken(token, {
        resourcePath: "/api/skills/s1/content",
        amountBaseUnits: BigInt(5000),
        network: "eip155:84532",
        now: NOW + 16 * 60 * 1000,
      }),
    ).resolves.toBeNull();

    await expect(
      verifyX402BindingToken(token, {
        resourcePath: "/api/skills/s1/content",
        amountBaseUnits: BigInt(5000),
        network: "eip155:84532",
        now: NOW - 120_000,
      }),
    ).resolves.toBeNull();

    await expect(
      createX402BindingToken({
        principalUserId: "  ",
        resourcePath: "/api/skills/s1/content",
        amountBaseUnits: BigInt(5000),
        network: "eip155:84532",
        iat: NOW,
      }),
    ).rejects.toThrow("principalUserId");

    await expect(
      createX402BindingToken({
        principalUserId: "user-123",
        resourcePath: "/api/skills/s1/content",
        amountBaseUnits: BigInt(0),
        network: "eip155:84532",
        iat: NOW,
      }),
    ).rejects.toThrow("positive");

    await expect(
      createX402BindingToken({
        principalUserId: "user-123",
        resourcePath: "/api/skills/s1/content",
        amountBaseUnits: BigInt(5000),
        network: "eip155:84532",
        iat: 0,
      }),
    ).rejects.toThrow("timestamp");
  });

  it("normalizes surrounding whitespace on resourcePath when creating and verifying tokens", async () => {
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", SECRET);

    const token = await createX402BindingToken({
      principalUserId: "  user-123  ",
      resourcePath: "  /api/rfs/abc/fund  ",
      amountBaseUnits: BigInt(3000),
      network: " EIP155:84532 ",
      iat: NOW,
    });

    await expect(
      verifyX402BindingToken(token, {
        resourcePath: "/api/rfs/abc/fund  ",
        amountBaseUnits: BigInt(3000),
        network: "eip155:84532",
        now: NOW + 1_000,
      }),
    ).resolves.toBe("user-123");

    await expect(
      verifyX402BindingToken(`${"A".repeat(4_097)}.sig`, {
        resourcePath: "/api/rfs/abc/fund",
        amountBaseUnits: BigInt(3000),
        network: "eip155:84532",
        now: NOW + 1_000,
      }),
    ).resolves.toBeNull();
  });
});
