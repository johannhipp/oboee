import { Challenge } from "mppx";
import { afterEach, describe, expect, it, vi } from "vitest";

import { detectIncomingPaymentProtocol, handlePaidRequest } from "./gateway";
import { X402_BINDING_HEADER, verifyX402BindingToken } from "./x402-binding";

const configureDualTestnet = () => {
  vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
  vi.stubEnv("MPP_NETWORK", "tempo-moderato");
  vi.stubEnv(
    "MPP_RECIPIENT_ESCROW_ADDRESS",
    "0x1111111111111111111111111111111111111111",
  );
  vi.stubEnv(
    "MPP_FUNDING_TOKEN_ADDRESS",
    "0x20c0000000000000000000000000000000000000",
  );
  vi.stubEnv("MPP_SECRET_KEY", "0123456789abcdef0123456789abcdef");
  vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", "abcdef0123456789abcdef0123456789");
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Unified MPP + x402 payment gateway", () => {
  it("detects incoming protocol headers accurately and rejects dual-header smuggling", () => {
    expect(
      detectIncomingPaymentProtocol(
        new Headers({ Authorization: "Payment abc" }),
      ),
    ).toBe("mpp");
    expect(
      detectIncomingPaymentProtocol(
        new Headers({ "PAYMENT-SIGNATURE": "base64" }),
      ),
    ).toBe("x402");
    expect(
      detectIncomingPaymentProtocol(new Headers({ "X-PAYMENT": "base64" })),
    ).toBe("x402");
    expect(detectIncomingPaymentProtocol(new Headers())).toBeNull();
    expect(() =>
      detectIncomingPaymentProtocol(
        new Headers({
          Authorization: "Payment abc",
          "PAYMENT-SIGNATURE": "base64",
        }),
      ),
    ).toThrow("one payment protocol header");
    expect(() =>
      detectIncomingPaymentProtocol(
        new Headers({
          "PAYMENT-SIGNATURE": "base64-v2",
          "X-PAYMENT": "base64-v1",
        }),
      ),
    ).toThrow("one payment protocol header");
  });

  it("emits both WWW-Authenticate (MPP), PAYMENT-REQUIRED (x402), and signed X-Oboe-Payment-Binding on unpaid 402", async () => {
    configureDualTestnet();

    const response = await handlePaidRequest({
      request: new Request("https://oboe.sh/api/rfs/123/fund", {
        method: "POST",
      }),
      amountDecimal: "0.003",
      amountBaseUnits: BigInt(3000),
      description: "Fund RFS 123",
      externalId: "user-123",
      principalUserId: "user-123",
      onVerified: async () => Response.json({ status: "ok" }),
    });

    expect(response.status).toBe(402);
    expect(response.headers.get("WWW-Authenticate")).toContain("Payment ");
    expect(response.headers.get("PAYMENT-REQUIRED")).toBeTruthy();

    const mppChallenge = Challenge.fromResponse(response);
    expect(mppChallenge.realm).toBe("oboe.sh");
    expect(mppChallenge.opaque).toBeTruthy();
    expect(
      JSON.parse(Buffer.from(mppChallenge.opaque!, "base64url").toString()),
    ).toMatchObject({ _mppx_scope: "POST /api/rfs/123/fund" });
    expect(
      Challenge.verify(mppChallenge, {
        secretKey: "0123456789abcdef0123456789abcdef",
      }),
    ).toBe(true);

    const bindingToken = response.headers.get(X402_BINDING_HEADER);
    expect(bindingToken).toBeTruthy();
    await expect(
      verifyX402BindingToken(bindingToken!, {
        resourcePath: "/api/rfs/123/fund",
        amountBaseUnits: BigInt(3000),
        network: "eip155:84532",
      }),
    ).resolves.toBe("user-123");

    const body = (await response.json()) as {
      status: string;
      protocols: string[];
      accepts: Array<{ protocol: string }>;
    };
    expect(body.status).toBe("payment_required");
    expect(body.protocols).toEqual(["mpp", "x402"]);
    expect(body.accepts.map((entry) => entry.protocol)).toEqual(["mpp", "x402"]);
  });

  it("supports x402-only mode when MPP_ENABLED=false", async () => {
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
    vi.stubEnv("MPP_ENABLED", "false");
    vi.stubEnv(
      "X402_RECIPIENT_ADDRESS",
      "0x1111111111111111111111111111111111111111",
    );
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", "abcdef0123456789abcdef0123456789");

    const response = await handlePaidRequest({
      request: new Request("https://oboe.sh/api/rfs/123/fund", {
        method: "POST",
      }),
      amountDecimal: "0.003",
      amountBaseUnits: BigInt(3000),
      description: "Fund RFS 123",
      onVerified: async () => Response.json({ status: "ok" }),
    });

    expect(response.status).toBe(402);
    expect(response.headers.get("WWW-Authenticate")).toBeNull();
    expect(response.headers.get("PAYMENT-REQUIRED")).toBeTruthy();

    const body = (await response.json()) as {
      protocols: string[];
      accepts: Array<{ protocol: string }>;
    };
    expect(body.protocols).toEqual(["x402"]);
    expect(body.accepts.map((entry) => entry.protocol)).toEqual(["x402"]);

    // Incoming MPP credential fails closed with 503 when MPP is disabled.
    await expect(
      handlePaidRequest({
        request: new Request("https://oboe.sh/api/rfs/123/fund", {
          method: "POST",
          headers: { Authorization: "Payment fake-mpp" },
        }),
        amountDecimal: "0.003",
        amountBaseUnits: BigInt(3000),
        description: "Fund RFS 123",
        onVerified: async () => Response.json({ status: "ok" }),
      }),
    ).rejects.toThrow("MPP payment processing is disabled");
  });
});
