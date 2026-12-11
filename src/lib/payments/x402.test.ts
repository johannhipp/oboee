import { Header as X402Header } from "mppx/x402";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildX402Challenge, verifyAndSettleX402Payment } from "./x402";
import { X402_BINDING_HEADER, createX402BindingToken } from "./x402-binding";

const ESCROW = "0x1111111111111111111111111111111111111111" as const;
const PAYER = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const BASE_SEPOLIA_USDC =
  "0x036cbd53842c5426634e7929541ec2318f3dcf7e" as const;
const TX_HASH_1 = `0x${"a1".repeat(32)}` as const;
const TX_HASH_2 = `0x${"b2".repeat(32)}` as const;
const NONCE_1 = `0x${"01".repeat(32)}` as const;
const NONCE_2 = `0x${"02".repeat(32)}` as const;
const SIG_HEX = `0x${"ab".repeat(65)}` as const;

const testnetConfig = {
  mode: "testnet" as const,
  chainId: 84532,
  network: "eip155:84532" as const,
  asset: BASE_SEPOLIA_USDC,
  recipient: ESCROW,
  facilitatorUrl: "https://facilitator.test",
  facilitatorApiKey: "test-key",
  tokenName: "USDC",
  tokenVersion: "2",
};

const NOW_MS = 1_750_000_000_000;
const NOW_SEC = Math.floor(NOW_MS / 1000);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Coinbase x402 v2/v1 parity & hardening", () => {
  it("encodes a valid PAYMENT-REQUIRED v2 challenge header with signed oboeBinding extension", async () => {
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", "0123456789abcdef0123456789abcdef");
    const bindingToken = await createX402BindingToken({
      principalUserId: "user-42",
      resourcePath: "/api/rfs/123/fund",
      amountBaseUnits: BigInt(3000),
      network: "eip155:84532",
      iat: NOW_MS,
    });

    const challenge = buildX402Challenge({
      amountBaseUnits: BigInt(3000),
      resourceUrl: "https://oboe.sh/api/rfs/123/fund",
      description: "Fund RFS 123",
      config: testnetConfig,
      principalBindingToken: bindingToken,
    });

    expect(challenge).not.toBeNull();
    const decoded = X402Header.decodePaymentRequired(challenge!.headerValue);
    expect(decoded.x402Version).toBe(2);
    expect(decoded.accepts[0]).toMatchObject({
      scheme: "exact",
      network: "eip155:84532",
      amount: "3000",
      asset: BASE_SEPOLIA_USDC,
      payTo: ESCROW,
    });
    expect(decoded.extensions).toMatchObject({
      oboeBinding: {
        info: { token: bindingToken },
      },
    });
  });

  it("verifies and settles valid v2 PAYMENT-SIGNATURE payloads and recovers principal binding", async () => {
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", "0123456789abcdef0123456789abcdef");
    const bindingToken = await createX402BindingToken({
      principalUserId: "user-bound-1",
      resourcePath: "/api/rfs/123/fund",
      amountBaseUnits: BigInt(3000),
      network: "eip155:84532",
      iat: NOW_MS,
    });

    const challenge = buildX402Challenge({
      amountBaseUnits: BigInt(3000),
      resourceUrl: "https://oboe.sh/api/rfs/123/fund",
      description: "Fund RFS 123",
      config: testnetConfig,
      principalBindingToken: bindingToken,
    })!;

    const signaturePayload = {
      x402Version: 2,
      accepted: challenge.requirements,
      resource: challenge.paymentRequired.resource,
      extensions: challenge.paymentRequired.extensions,
      payload: {
        authorization: {
          from: PAYER,
          to: ESCROW,
          value: "3000",
          validAfter: "0",
          validBefore: String(NOW_SEC + 300),
          nonce: NONCE_1,
        },
        signature: SIG_HEX,
      },
    };
    const encodedSig = Buffer.from(JSON.stringify(signaturePayload)).toString(
      "base64",
    );

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/verify")) {
        return Response.json({
          isValid: true,
          payer: PAYER,
        });
      }
      if (target.endsWith("/settle")) {
        return Response.json({
          success: true,
          transaction: `0x${"A1".repeat(32)}`,
          network: "eip155:84532",
          payer: PAYER,
        });
      }
      return new Response("not found", { status: 404 });
    });

    const request = new Request("https://oboe.sh/api/rfs/123/fund", {
      method: "POST",
      headers: {
        "PAYMENT-SIGNATURE": encodedSig,
        [X402_BINDING_HEADER]: bindingToken,
      },
    });

    const verified = await verifyAndSettleX402Payment(request, {
      amountBaseUnits: BigInt(3000),
      resourceUrl: request.url,
      description: "Fund RFS 123",
      config: testnetConfig,
      fetchImpl: mockFetch as typeof fetch,
      nowMs: NOW_MS,
    });

    expect(verified.challengeId).toMatch(/^x402:[0-9a-f]{64}$/);
    expect(verified.receiptReference).toBe(TX_HASH_1);
    expect(verified.network).toBe("eip155:84532");
    expect(verified.principalUserId).toBe("user-bound-1");
    expect(verified.responseHeaders["PAYMENT-RESPONSE"]).toBeTruthy();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("supports legacy v1 X-PAYMENT headers and rejects tampered recipient or amount", async () => {
    const v1Payload = {
      x402Version: 1,
      scheme: "exact",
      network: "base-sepolia",
      payload: {
        authorization: {
          from: PAYER,
          to: ESCROW,
          value: "5000",
          validAfter: "0",
          validBefore: String(NOW_SEC + 300),
          nonce: NONCE_2,
        },
        signature: SIG_HEX,
      },
    };

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/verify")) {
        return Response.json({ isValid: true });
      }
      return Response.json({
        success: true,
        transaction: TX_HASH_2,
        network: "eip155:84532",
      });
    });

    const validReq = new Request("https://oboe.sh/api/skills/1/content", {
      headers: {
        "X-PAYMENT": Buffer.from(JSON.stringify(v1Payload)).toString("base64"),
      },
    });
    const verified = await verifyAndSettleX402Payment(validReq, {
      amountBaseUnits: BigInt(5000),
      resourceUrl: validReq.url,
      description: "Purchase skill 1",
      config: testnetConfig,
      fetchImpl: mockFetch as typeof fetch,
      nowMs: NOW_MS,
    });
    expect(verified.responseHeaders["PAYMENT-RESPONSE"]).toBeTruthy();
    expect(verified.responseHeaders["X-PAYMENT-RESPONSE"]).toBeTruthy();

    const tamperedPayload = {
      ...v1Payload,
      payload: {
        ...v1Payload.payload,
        authorization: {
          ...v1Payload.payload.authorization,
          to: "0x9999999999999999999999999999999999999999",
        },
      },
    };
    const tamperedReq = new Request("https://oboe.sh/api/skills/1/content", {
      headers: {
        "X-PAYMENT": Buffer.from(JSON.stringify(tamperedPayload)).toString("base64"),
      },
    });
    await expect(
      verifyAndSettleX402Payment(tamperedReq, {
        amountBaseUnits: BigInt(5000),
        resourceUrl: tamperedReq.url,
        description: "Purchase skill 1",
        config: testnetConfig,
        fetchImpl: mockFetch as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("recipient");
  });

  it("rejects expired authorizations, invalid signatures, resource URL mismatches, bad bindings, and wrong settle networks", async () => {
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", "0123456789abcdef0123456789abcdef");
    const challenge = buildX402Challenge({
      amountBaseUnits: BigInt(3000),
      resourceUrl: "https://oboe.sh/api/rfs/123/fund",
      description: "Fund RFS 123",
      config: testnetConfig,
    })!;

    const makeReq = (
      overrides: Partial<{
        validAfter: string;
        validBefore: string;
        signature: string;
        resourceUrl: string;
      }> = {},
      headers: Record<string, string> = {},
    ) => {
      const payload = {
        x402Version: 2,
        accepted: challenge.requirements,
        resource: { url: overrides.resourceUrl ?? "https://oboe.sh/api/rfs/123/fund" },
        payload: {
          authorization: {
            from: PAYER,
            to: ESCROW,
            value: "3000",
            validAfter: overrides.validAfter ?? "0",
            validBefore: overrides.validBefore ?? String(NOW_SEC + 300),
            nonce: NONCE_1,
          },
          signature: overrides.signature ?? SIG_HEX,
        },
      };
      return new Request("https://oboe.sh/api/rfs/123/fund", {
        method: "POST",
        headers: {
          "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(payload)).toString("base64"),
          ...headers,
        },
      });
    };

    const failIfCalled = vi.fn(async () => new Response("should not call"));

    // Expired EIP-3009 authorization rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(makeReq({ validBefore: String(NOW_SEC - 10) }), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: failIfCalled as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("expired");

    // Non-hex signature rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(makeReq({ signature: "not-hex" }), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: failIfCalled as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("hex string");

    // Resource endpoint mismatch rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(
        makeReq({ resourceUrl: "https://oboe.sh/api/rfs/other/fund" }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund",
          description: "Fund RFS 123",
          config: testnetConfig,
          fetchImpl: failIfCalled as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toThrow("does not match");

    // Tampered principal binding rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(
        makeReq({}, { [X402_BINDING_HEADER]: "tampered.token" }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund",
          description: "Fund RFS 123",
          config: testnetConfig,
          fetchImpl: failIfCalled as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toThrow("binding token");

    expect(failIfCalled).not.toHaveBeenCalled();

    // Facilitator claiming settlement on Base mainnet while server expects Base Sepolia is rejected.
    const wrongNetFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/verify")) {
        return Response.json({ isValid: true });
      }
      return Response.json({
        success: true,
        transaction: TX_HASH_1,
        network: "eip155:8453",
      });
    });

    await expect(
      verifyAndSettleX402Payment(makeReq(), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: wrongNetFetch as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("unexpected network");
  });
});
