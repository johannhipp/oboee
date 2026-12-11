import { afterEach, describe, expect, it, vi } from "vitest";

import {
  REQUEST_ID_HEADER,
  getOrCreateRequestId,
  logEvent,
  redactLogFields,
  withRequestId,
} from "./logger";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("structured observability logger", () => {
  it("preserves safe incoming X-Request-Id or cf-ray and rejects malformed ones", () => {
    const valid = new Request("https://oboe.sh/api/health", {
      headers: { [REQUEST_ID_HEADER]: "req_abc-123.45" },
    });
    expect(getOrCreateRequestId(valid)).toBe("req_abc-123.45");

    const fromCfRay = new Request("https://oboe.sh/api/health", {
      headers: { "cf-ray": "8c123456789abcdef-FRA" },
    });
    expect(getOrCreateRequestId(fromCfRay)).toBe("8c123456789abcdef-FRA");

    const suspicious = new Request("https://oboe.sh/api/health", {
      headers: { [REQUEST_ID_HEADER]: "bad value with spaces/!@#" },
    });
    expect(getOrCreateRequestId(suspicious)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("redacts sensitive fields, converts bigints, and emits single-line JSON logs", () => {
    const redacted = redactLogFields({
      amountBaseUnits: BigInt(3000),
      authorization: "Payment secret-cred",
      accessToken: "tok.sig",
      nested: {
        facilitatorApiKey: "secret-key",
        network: "eip155:84532",
      },
    }) as Record<string, unknown>;

    expect(redacted.amountBaseUnits).toBe("3000");
    expect(redacted.authorization).toBe("[REDACTED]");
    expect(redacted.accessToken).toBe("[REDACTED]");
    expect(redacted.nested).toEqual({
      facilitatorApiKey: "[REDACTED]",
      network: "eip155:84532",
    });

    const spy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    logEvent("warn", "payment.refund_due", {
      requestId: "req-1",
      paymentProtocol: "x402",
      privateKey: "0xdeadbeef",
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(spy.mock.calls[0]?.[0])) as Record<
      string,
      unknown
    >;
    expect(parsed).toMatchObject({
      level: "warn",
      service: "oboe",
      event: "payment.refund_due",
      requestId: "req-1",
      paymentProtocol: "x402",
      privateKey: "[REDACTED]",
    });
  });

  it("attaches X-Request-Id header via withRequestId", () => {
    const res = withRequestId(Response.json({ status: "ok" }), "req-xyz1");
    expect(res.headers.get(REQUEST_ID_HEADER)).toBe("req-xyz1");
  });

  it("redacts expanded sensitive keys and scrubs inline Bearer/Payment credentials in strings and errors", () => {
    const redacted = redactLogFields({
      xOboePaymentBinding: "payload.sig",
      credential: "raw-credential",
      detail: "Upstream rejected Bearer super_secret_token_1234",
      error: new Error("Failed with Payment abcdefghijklmnop"),
    }) as Record<string, unknown>;

    expect(redacted.xOboePaymentBinding).toBe("[REDACTED]");
    expect(redacted.credential).toBe("[REDACTED]");
    expect(redacted.detail).toBe("Upstream rejected Bearer [REDACTED]");
    expect(redacted.error).toEqual({
      name: "Error",
      message: "Failed with Payment [REDACTED]",
    });
  });
});
