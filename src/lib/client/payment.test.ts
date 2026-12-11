import { describe, expect, it } from "vitest";

import { paymentInstructionFromResponse } from "./payment";

describe("instruction payment client", () => {
  it("treats a 402 as a payment instruction, never as success", () => {
    const response = new Response(null, {
      status: 402,
      headers: { "WWW-Authenticate": "Payment challenge" },
    });
    const instruction = paymentInstructionFromResponse(response, {
      intent: "fund",
      method: "POST",
      url: "https://oboe.test/api/rfs/id/fund",
      jsonBody: { amount: "0.003" },
    });

    expect(instruction).toMatchObject({ intent: "fund" });
    expect(instruction?.command).toContain("Payment challenge");
  });

  it("returns no instruction for a paid response", () => {
    expect(
      paymentInstructionFromResponse(new Response(null, { status: 200 }), {
        intent: "purchase",
        method: "GET",
        url: "https://oboe.test/api/skills/id/content",
      }),
    ).toBeNull();
  });

  it("propagates X-Oboe-Payment-Binding into the x402 command", () => {
    const response = new Response(null, {
      status: 402,
      headers: {
        "WWW-Authenticate": "Payment challenge",
        "PAYMENT-REQUIRED": "encoded-x402",
        "X-Oboe-Payment-Binding": "bind.tok",
      },
    });
    const instruction = paymentInstructionFromResponse(response, {
      intent: "fund",
      method: "POST",
      url: "https://oboe.test/api/rfs/id/fund",
      jsonBody: { amount: "0.003" },
    });

    expect(instruction?.x402Command).toContain("--binding 'bind.tok'");
    expect(instruction?.x402Command).not.toContain("--network mainnet");
  });

  it("emits --network mainnet in x402 commands when PAYMENT-REQUIRED targets Base Mainnet", () => {
    const paymentRequired = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1000" }],
      }),
    ).toString("base64");
    const response = new Response(null, {
      status: 402,
      headers: {
        "PAYMENT-REQUIRED": paymentRequired,
      },
    });
    const instruction = paymentInstructionFromResponse(response, {
      intent: "purchase",
      method: "GET",
      url: "https://oboe.sh/api/skills/skill-1/content",
    });

    expect(instruction?.command).toContain("node scripts/pay-x402.mjs --network mainnet");
    expect(instruction?.x402Command).toContain(
      "node scripts/pay-x402.mjs --network mainnet",
    );
  });
});
