import { afterEach, describe, expect, it, vi } from "vitest";

import { detectIncomingPaymentProtocol, handlePaidRequest } from "./gateway";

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
  it("detects incoming protocol headers accurately", () => {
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
  });

  it("emits both WWW-Authenticate (MPP) and PAYMENT-REQUIRED (x402) on unpaid 402", async () => {
    configureDualTestnet();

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
    expect(response.headers.get("WWW-Authenticate")).toContain("Payment ");
    expect(response.headers.get("PAYMENT-REQUIRED")).toBeTruthy();

    const body = (await response.json()) as {
      status: string;
      protocols: string[];
      accepts: Array<{ protocol: string }>;
    };
    expect(body.status).toBe("payment_required");
    expect(body.protocols).toEqual(["mpp", "x402"]);
    expect(body.accepts.map((entry) => entry.protocol)).toEqual(["mpp", "x402"]);
  });
});
