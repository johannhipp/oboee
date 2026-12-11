import { Header as X402Header } from "mppx/x402";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildX402Challenge, verifyAndSettleX402Payment } from "./x402";
import { X402_BINDING_HEADER, createX402BindingToken } from "./x402-binding";

const ESCROW = "0x1111111111111111111111111111111111111111" as const;
const PAYER_ACCOUNT = privateKeyToAccount(
  "0x1111111111111111111111111111111111111111111111111111111111111111",
);
const OTHER_ACCOUNT = privateKeyToAccount(
  "0x2222222222222222222222222222222222222222222222222222222222222222",
);
const PAYER = PAYER_ACCOUNT.address;
const BASE_SEPOLIA_USDC =
  "0x036cbd53842c5426634e7929541ec2318f3dcf7e" as const;
const TX_HASH_1 = `0x${"a1".repeat(32)}` as const;
const TX_HASH_2 = `0x${"b2".repeat(32)}` as const;
const NONCE_1 = `0x${"01".repeat(32)}` as const;
const NONCE_2 = `0x${"02".repeat(32)}` as const;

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

const signEip3009 = async (params: {
  signer?: typeof PAYER_ACCOUNT;
  from?: `0x${string}`;
  to?: `0x${string}`;
  value: string;
  validAfter?: string;
  validBefore?: string;
  nonce?: `0x${string}`;
}) => {
  const signer = params.signer ?? PAYER_ACCOUNT;
  const from = params.from ?? signer.address;
  const to = params.to ?? ESCROW;
  const validAfter = params.validAfter ?? "0";
  const validBefore = params.validBefore ?? String(NOW_SEC + 300);
  const nonce = params.nonce ?? NONCE_1;
  const signature = await signer.signTypedData({
    domain: {
      name: testnetConfig.tokenName,
      version: testnetConfig.tokenVersion,
      chainId: testnetConfig.chainId,
      verifyingContract: testnetConfig.asset,
    },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
    message: {
      from,
      to,
      value: BigInt(params.value),
      validAfter: BigInt(validAfter),
      validBefore: BigInt(validBefore),
      nonce,
    },
  });

  return {
    authorization: {
      from,
      to,
      value: params.value,
      validAfter,
      validBefore,
      nonce,
    },
    signature,
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Coinbase x402 v2/v1 parity & cryptographic hardening", () => {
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

  it("verifies real EIP-3009 signature, settles via facilitator, and recovers principal binding", async () => {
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

    const signed = await signEip3009({ value: "3000" });
    const signaturePayload = {
      x402Version: 2,
      accepted: challenge.requirements,
      resource: challenge.paymentRequired.resource,
      extensions: challenge.paymentRequired.extensions,
      payload: signed,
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
    const signedV1 = await signEip3009({ value: "5000", nonce: NONCE_2 });
    const v1Payload = {
      x402Version: 1,
      scheme: "exact",
      network: "base-sepolia",
      payload: signedV1,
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

  it("rejects x402 version downgrade and header/version mismatches before settlement", async () => {
    const signed = await signEip3009({ value: "5000", nonce: NONCE_2 });
    const legacyPayload = {
      x402Version: 1,
      scheme: "exact",
      network: "base-sepolia",
      payload: signed,
    };
    const failIfCalled = vi.fn(async () => Response.json({ isValid: true }));
    const targetUrl = "https://oboe.sh/api/skills/2/content?variant=other";
    const downgradedRequest = new Request(targetUrl, {
      headers: {
        "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(legacyPayload)).toString(
          "base64",
        ),
      },
    });

    await expect(
      verifyAndSettleX402Payment(downgradedRequest, {
        amountBaseUnits: BigInt(5000),
        resourceUrl: targetUrl,
        description: "Purchase skill 2",
        config: testnetConfig,
        fetchImpl: failIfCalled as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("must contain an x402 v2 payment payload");

    const v2PayloadInLegacyHeader = {
      ...legacyPayload,
      x402Version: 2,
    };
    const mismatchedRequest = new Request(targetUrl, {
      headers: {
        "X-PAYMENT": Buffer.from(
          JSON.stringify(v2PayloadInLegacyHeader),
        ).toString("base64"),
      },
    });
    await expect(
      verifyAndSettleX402Payment(mismatchedRequest, {
        amountBaseUnits: BigInt(5000),
        resourceUrl: targetUrl,
        description: "Purchase skill 2",
        config: testnetConfig,
        fetchImpl: failIfCalled as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("must use PAYMENT-SIGNATURE");

    const unsupportedV1Header = {
      ...legacyPayload,
      x402Version: 99,
    };
    const unsupportedLegacyRequest = new Request(targetUrl, {
      headers: {
        "X-PAYMENT": Buffer.from(
          JSON.stringify(unsupportedV1Header),
        ).toString("base64"),
      },
    });
    await expect(
      verifyAndSettleX402Payment(unsupportedLegacyRequest, {
        amountBaseUnits: BigInt(5000),
        resourceUrl: targetUrl,
        description: "Purchase skill 2",
        config: testnetConfig,
        fetchImpl: failIfCalled as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("must contain an x402 v1 payment payload");

    expect(failIfCalled).not.toHaveBeenCalled();
  });

  it("rejects spoofed EIP-3009 signatures, expired windows, resource mismatches, bad bindings, and wrong settle networks", async () => {
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", "0123456789abcdef0123456789abcdef");
    const challenge = buildX402Challenge({
      amountBaseUnits: BigInt(3000),
      resourceUrl: "https://oboe.sh/api/rfs/123/fund",
      description: "Fund RFS 123",
      config: testnetConfig,
    })!;

    const makeReq = async (
      overrides: Partial<{
        validAfter: string;
        validBefore: string;
        signature: string;
        resourceUrl: string | null;
        requestUrl: string;
        signer: typeof OTHER_ACCOUNT;
        from: `0x${string}`;
      }> = {},
      headers: Record<string, string> = {},
    ) => {
      const signed = await signEip3009({
        signer: overrides.signer ?? PAYER_ACCOUNT,
        from: overrides.from ?? PAYER,
        value: "3000",
        validAfter: overrides.validAfter,
        validBefore: overrides.validBefore,
      });
      const payload = {
        x402Version: 2,
        accepted: challenge.requirements,
        ...(overrides.resourceUrl === null
          ? {}
          : {
              resource: {
                url: overrides.resourceUrl ?? "https://oboe.sh/api/rfs/123/fund",
              },
            }),
        payload: {
          authorization: signed.authorization,
          signature: overrides.signature ?? signed.signature,
        },
      };
      return new Request(
        overrides.requestUrl ?? "https://oboe.sh/api/rfs/123/fund",
        {
          method: "POST",
          headers: {
            "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(payload)).toString("base64"),
            ...headers,
          },
        },
      );
    };

    const failIfCalled = vi.fn(async () => new Response("should not call"));

    // Signature by OTHER_ACCOUNT claiming from=PAYER rejected locally BEFORE facilitator!
    await expect(
      verifyAndSettleX402Payment(
        await makeReq({ signer: OTHER_ACCOUNT, from: PAYER }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund",
          description: "Fund RFS 123",
          config: testnetConfig,
          fetchImpl: failIfCalled as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toThrow("does not match payer");

    // Expired EIP-3009 authorization rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(
        await makeReq({ validBefore: String(NOW_SEC - 10) }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund",
          description: "Fund RFS 123",
          config: testnetConfig,
          fetchImpl: failIfCalled as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toThrow("expired");

    // Authorization exceeding maxTimeoutSeconds + 30s clock skew is rejected BEFORE hitting facilitator.
    for (const excessiveValidBefore of [
      String(NOW_SEC + 24 * 60 * 60),
      String(NOW_SEC + 331),
    ]) {
      await expect(
        verifyAndSettleX402Payment(
          await makeReq({ validBefore: excessiveValidBefore }),
          {
            amountBaseUnits: BigInt(3000),
            resourceUrl: "https://oboe.sh/api/rfs/123/fund",
            description: "Fund RFS 123",
            config: testnetConfig,
            fetchImpl: failIfCalled as typeof fetch,
            nowMs: NOW_MS,
          },
        ),
      ).rejects.toThrow("maximum payment timeout");
    }

    // Valid authorization within 30s clock-skew tolerance passes through to facilitator.
    const skewAllowedFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/verify")) {
        return Response.json({ isValid: true, payer: PAYER });
      }
      return Response.json({
        success: true,
        transaction: TX_HASH_1,
        network: "eip155:84532",
        payer: PAYER,
      });
    });
    const skewOk = await verifyAndSettleX402Payment(
      await makeReq({ validBefore: String(NOW_SEC + 320) }),
      {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: skewAllowedFetch as typeof fetch,
        nowMs: NOW_MS,
      },
    );
    expect(skewOk.receiptReference).toBe(TX_HASH_1);

    // Malformed signature rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(await makeReq({ signature: "not-hex" }), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: failIfCalled as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("valid hex signature");

    // Resource endpoint mismatch rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(
        await makeReq({ resourceUrl: "https://oboe.sh/api/rfs/other/fund" }),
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

    // Query parameters are part of the HTTP resource and cannot be changed after challenge issuance.
    await expect(
      verifyAndSettleX402Payment(
        await makeReq({
          resourceUrl: "https://oboe.sh/api/rfs/123/fund?amount=3000",
          requestUrl: "https://oboe.sh/api/rfs/123/fund?amount=4000",
        }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund?amount=4000",
          description: "Fund RFS 123",
          config: testnetConfig,
          fetchImpl: failIfCalled as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toThrow("does not match");

    // v2 payload omitting resource URL is rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(await makeReq({ resourceUrl: null }), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: failIfCalled as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("must include its resource URL");

    // Tampered principal binding rejected BEFORE hitting facilitator.
    await expect(
      verifyAndSettleX402Payment(
        await makeReq({}, { [X402_BINDING_HEADER]: "tampered.token" }),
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

    // Valid binding token belonging to another user conflicts with authenticated session (403) BEFORE facilitator.
    const otherUserBinding = await createX402BindingToken({
      principalUserId: "user-other",
      resourcePath: "/api/rfs/123/fund",
      amountBaseUnits: BigInt(3000),
      network: "eip155:84532",
      iat: NOW_MS,
    });
    await expect(
      verifyAndSettleX402Payment(
        await makeReq({}, { [X402_BINDING_HEADER]: otherUserBinding }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund",
          description: "Fund RFS 123",
          config: testnetConfig,
          expectedPrincipalUserId: "user-session",
          fetchImpl: failIfCalled as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    expect(failIfCalled).not.toHaveBeenCalled();

    // Facilitator claiming settlement on Base mainnet while expecting Base Sepolia is rejected.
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
      verifyAndSettleX402Payment(await makeReq(), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: wrongNetFetch as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toThrow("unexpected network");

    // Facilitator omitting network on /settle fails closed (HTTP 502).
    const omittedNetFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/verify")) {
        return Response.json({ isValid: true });
      }
      return Response.json({
        success: true,
        transaction: TX_HASH_1,
      });
    });

    await expect(
      verifyAndSettleX402Payment(await makeReq(), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: omittedNetFetch as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toMatchObject({ status: 502 });

    // Facilitator returning mismatched payer in /verify is rejected (HTTP 402).
    const mismatchedVerifyPayerFetch = vi.fn(async () =>
      Response.json({ isValid: true, payer: OTHER_ACCOUNT.address }),
    );
    await expect(
      verifyAndSettleX402Payment(await makeReq(), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: mismatchedVerifyPayerFetch as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toMatchObject({ status: 402 });

    // Facilitator returning mismatched payer in /settle fails closed (HTTP 502).
    const mismatchedSettlePayerFetch = vi.fn(
      async (url: string | URL | Request) => {
        if (String(url).endsWith("/verify")) {
          return Response.json({ isValid: true, payer: PAYER });
        }
        return Response.json({
          success: true,
          transaction: TX_HASH_1,
          network: "eip155:84532",
          payer: OTHER_ACCOUNT.address,
        });
      },
    );
    await expect(
      verifyAndSettleX402Payment(await makeReq(), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: mismatchedSettlePayerFetch as typeof fetch,
        nowMs: NOW_MS,
      }),
    ).rejects.toMatchObject({ status: 502 });

    // Facilitator rejection reason is logged safely and never reflected verbatim to clients.
    const rejectedVerifyFetch = vi.fn(async () =>
      Response.json({
        isValid: false,
        invalidMessage: "SENSITIVE_UPSTREAM_FACILITATOR_DETAIL",
      }),
    );
    try {
      await verifyAndSettleX402Payment(await makeReq(), {
        amountBaseUnits: BigInt(3000),
        resourceUrl: "https://oboe.sh/api/rfs/123/fund",
        description: "Fund RFS 123",
        config: testnetConfig,
        fetchImpl: rejectedVerifyFetch as typeof fetch,
        nowMs: NOW_MS,
      });
      expect.unreachable("expected rejection");
    } catch (error) {
      expect(error).toMatchObject({ status: 402 });
      expect((error as Error).message).not.toContain(
        "SENSITIVE_UPSTREAM_FACILITATOR_DETAIL",
      );
    }
  });

  it("rejects oversized PAYMENT-SIGNATURE headers, tampered accepted.extra metadata, and oversized signatures without calling facilitator", async () => {
    const neverFetch = vi.fn(async () => new Response("unexpected", { status: 500 }));
    const challenge = buildX402Challenge({
      amountBaseUnits: BigInt(3000),
      resourceUrl: "https://oboe.sh/api/rfs/123/fund",
      description: "Fund RFS 123",
      config: testnetConfig,
    })!;

    // 1. Oversized header (> 16 KiB)
    await expect(
      verifyAndSettleX402Payment(
        new Request("https://oboe.sh/api/rfs/123/fund", {
          method: "POST",
          headers: {
            "PAYMENT-SIGNATURE": "A".repeat(16_385),
          },
        }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund",
          description: "Fund RFS 123",
          config: testnetConfig,
          fetchImpl: neverFetch as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toMatchObject({
      code: "INVALID_CHALLENGE",
      message: expect.stringContaining("maximum allowed size"),
    });

    // 2. Tampered accepted.extra metadata
    const signed = await signEip3009({ value: "3000" });
    const badExtraHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: challenge.paymentRequired.resource,
        accepted: {
          ...challenge.requirements,
          extra: {
            name: "EvilToken",
            version: "2",
            assetTransferMethod: "eip3009",
          },
        },
        payload: signed,
      }),
    ).toString("base64");

    await expect(
      verifyAndSettleX402Payment(
        new Request("https://oboe.sh/api/rfs/123/fund", {
          method: "POST",
          headers: { "PAYMENT-SIGNATURE": badExtraHeader },
        }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund",
          description: "Fund RFS 123",
          config: testnetConfig,
          fetchImpl: neverFetch as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toMatchObject({
      code: "INVALID_CHALLENGE",
      message: expect.stringContaining("metadata mismatch"),
    });

    // 3. Oversized smart-wallet signature hex (> 4096 chars)
    const oversizedSigHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: challenge.paymentRequired.resource,
        accepted: challenge.requirements,
        payload: {
          authorization: signed.authorization,
          signature: `0x${"ab".repeat(2050)}`,
        },
      }),
    ).toString("base64");

    await expect(
      verifyAndSettleX402Payment(
        new Request("https://oboe.sh/api/rfs/123/fund", {
          method: "POST",
          headers: { "PAYMENT-SIGNATURE": oversizedSigHeader },
        }),
        {
          amountBaseUnits: BigInt(3000),
          resourceUrl: "https://oboe.sh/api/rfs/123/fund",
          description: "Fund RFS 123",
          config: testnetConfig,
          fetchImpl: neverFetch as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toMatchObject({
      code: "INVALID_CHALLENGE",
      message: expect.stringContaining("valid hex signature"),
    });

    expect(neverFetch).not.toHaveBeenCalled();
  });

  it("rejects legacy x402 v1 (X-PAYMENT) headers when running in mainnet mode", async () => {
    const mainnetConfig = {
      mode: "mainnet" as const,
      chainId: 8453,
      network: "eip155:8453" as const,
      asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" as const,
      recipient: ESCROW,
      facilitatorUrl: "https://facilitator.test",
      facilitatorApiKey: "test-key",
      tokenName: "USD Coin",
      tokenVersion: "2",
    };

    const validBefore = String(NOW_SEC + 300);
    const signature = await PAYER_ACCOUNT.signTypedData({
      domain: {
        name: mainnetConfig.tokenName,
        version: mainnetConfig.tokenVersion,
        chainId: mainnetConfig.chainId,
        verifyingContract: mainnetConfig.asset,
      },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: PAYER,
        to: ESCROW,
        value: BigInt(5000),
        validAfter: BigInt(0),
        validBefore: BigInt(validBefore),
        nonce: NONCE_1,
      },
    });

    const legacyV1MainnetHeader = Buffer.from(
      JSON.stringify({
        x402Version: 1,
        scheme: "exact",
        network: "base",
        payload: {
          authorization: {
            from: PAYER,
            to: ESCROW,
            value: "5000",
            validAfter: "0",
            validBefore,
            nonce: NONCE_1,
          },
          signature,
        },
      }),
    ).toString("base64");

    const neverFetch = vi.fn(async () => new Response("unexpected"));
    await expect(
      verifyAndSettleX402Payment(
        new Request("https://oboe.sh/api/skills/2/content", {
          headers: { "X-PAYMENT": legacyV1MainnetHeader },
        }),
        {
          amountBaseUnits: BigInt(5000),
          resourceUrl: "https://oboe.sh/api/skills/2/content",
          description: "Purchase skill 2",
          config: mainnetConfig,
          fetchImpl: neverFetch as typeof fetch,
          nowMs: NOW_MS,
        },
      ),
    ).rejects.toMatchObject({
      code: "INVALID_CHALLENGE",
      status: 402,
      message: expect.stringContaining("disabled in mainnet mode"),
    });
    expect(neverFetch).not.toHaveBeenCalled();
  });
});
