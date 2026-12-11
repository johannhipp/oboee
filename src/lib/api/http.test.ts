import { afterEach, describe, expect, it, vi } from "vitest";

import {
  HttpProblem,
  okWrite,
  problem,
  responseFromError,
  withApiRequestId,
} from "./http";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("HTTP envelopes", () => {
  it("emits typed write extras without response round-tripping", async () => {
    const response = okWrite(
      "purchase",
      "purchase-1",
      "published",
      {
        accessGranted: true,
        receiptReference: "0xreceipt",
      },
      201,
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      resourceType: "purchase",
      resourceId: "purchase-1",
      nextState: "published",
      accessGranted: true,
      receiptReference: "0xreceipt",
    });
  });

  it("emits explicit problem envelopes", async () => {
    const response = problem("INVALID_ARGUMENT", "Bad input.", 422);
    expect(response.status).toBe(422);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      status: "error",
      code: "INVALID_ARGUMENT",
      message: "Bad input.",
    });
  });

  it.each([
    ["UNAUTHORIZED", 401],
    ["NOT_FOUND", 404],
    ["FORBIDDEN", 403],
    ["INVALID_STATE", 409],
    ["COMMAND_REPLAY", 409],
    ["INVALID_AMOUNT", 400],
  ])("maps %s to HTTP %i", async (code, status) => {
    const response = responseFromError(
      new Error(JSON.stringify({ code, message: "Mapped problem." })),
    );
    expect(response.status).toBe(status);
  });

  it("preserves an explicit boundary problem", async () => {
    const response = responseFromError(
      new HttpProblem("INVALID_CURSOR", "Bad cursor.", 400),
    );
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_CURSOR",
      message: "Bad cursor.",
    });
  });

  it("redacts unknown errors and returns a traceable correlation ID", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = responseFromError(new Error("database password leaked"));

    expect(response.status).toBe(500);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload).toMatchObject({
      status: "error",
      code: "INTERNAL_ERROR",
      message: "Unexpected server error.",
    });
    expect(payload.correlationId).toEqual(expect.any(String));
    expect(JSON.stringify(payload)).not.toContain("password");
  });

  it("propagates or mints X-Request-Id for both success and error responses", async () => {
    const okResponse = await withApiRequestId(
      new Request("https://oboe.sh/api/rfs", {
        headers: { "X-Request-Id": "req-incoming-42" },
      }),
      async (requestId) =>
        okWrite("rfs", "rfs-1", "open", { echoedId: requestId }),
    );
    expect(okResponse.headers.get("X-Request-Id")).toBe("req-incoming-42");
    await expect(okResponse.json()).resolves.toMatchObject({
      echoedId: "req-incoming-42",
    });

    const errResponse = await withApiRequestId(
      new Request("https://oboe.sh/api/rfs"),
      async () => {
        throw new HttpProblem("UNAUTHORIZED", "Sign in required.", 401);
      },
    );
    expect(errResponse.status).toBe(401);
    expect(errResponse.headers.get("X-Request-Id")).toBeTruthy();
    expect(errResponse.headers.get("Cache-Control")).toBe("no-store");
  });
});
