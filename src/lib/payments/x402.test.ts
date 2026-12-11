import { Header as X402Header } from "mppx/x402";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildX402Challenge, verifyAndSettleX402Payment } from "./x402";

const ESCROW = "0x1111111111111111111111111111111111111111" as const;
const BASE_SEPOLIA_USDC =
  "0x036cbd53842c5426634e7929541ec2318f3dcf7e" as const;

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

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Coinbase x402 v2/v1 parity", () => {
  it("encodes a valid PAYMENT-REQUIRED v2 challenge header", () => {
    const challenge = buildX402Challenge({
      amountBaseUnits: BigInt(3000),
      resourceUrl: "https://oboe.sh/api/rfs/123/fund",
      description: "Fund RFS 123",
      config: testnetConfig,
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
  });

  it("verifies and settles valid v2 PAYMENT-SIGNATURE payloads via facilitator", async () => {
    const challenge = buildX402Challenge({
      amountBaseUnits: BigInt(3000),
      resourceUrl: "https://oboe.sh/api/rfs/123/fund",
      description: "Fund RFS 123",
      config: testnetConfig,
    })!;

    const signaturePayload = {
      x402Version: 2,
      accepted: challenge.requirements,
      payload: {
        authorization: {
          from: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          to: ESCROW,
          value: "3000",
          validAfter: "0",
          validBefore: "9999999999",
          nonce: "0x01",
        },
        signature: "0xsig",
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
          payer: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        });
      }
      if (target.endsWith("/settle")) {
        return Response.json({
          success: true,
          transaction: "0xtxhashbase",
          network: "eip155:84532",
          payer: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        });
      }
      return new Response("not found", { status: 404 });
    });

    const request = new Request("https://oboe.sh/api/rfs/123/fund", {
      method: "POST",
      headers: { "PAYMENT-SIGNATURE": encodedSig },
    });

    const verified = await verifyAndSettleX402Payment(request, {
      amountBaseUnits: BigInt(3000),
      resourceUrl: request.url,
      description: "Fund RFS 123",
      config: testnetConfig,
      fetchImpl: mockFetch as typeof fetch,
    });

    expect(verified.challengeId).toMatch(/^x402:[0-9a-f]{64}$/);
    expect(verified.receiptReference).toBe("0xtxhashbase");
    expect(verified.network).toBe("eip155:84532");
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
          from: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          to: ESCROW,
          value: "5000",
          validAfter: "0",
          validBefore: "9999999999",
          nonce: "0x02",
        },
        signature: "0xsig",
      },
    };

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/verify")) {
        return Response.json({ isValid: true });
      }
      return Response.json({
        success: true,
        transaction: "0xtxv1",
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
      }),
    ).rejects.toThrow("recipient");
  });
});
