import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const script = `${process.cwd()}/scripts/pay-x402.mjs`;
const ESCROW = "0x1111111111111111111111111111111111111111";

const servers: Array<ReturnType<typeof createServer>> = [];

const startMockServer = (
  handler: (req: { headers: Record<string, string | undefined> }) => {
    status: number;
    headers?: Record<string, string>;
    body: unknown;
    rawBody?: string;
  },
) =>
  new Promise<string>((resolve) => {
    const server = createServer((req, res) => {
      const result = handler({
        headers: req.headers as Record<string, string | undefined>,
      });
      res.writeHead(result.status, {
        "Content-Type": "application/json",
        ...(result.headers ?? {}),
      });
      res.end(result.rawBody ?? JSON.stringify(result.body));
    });
    servers.push(server);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        throw new Error("Expected TCP address");
      }
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });

afterAll(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => server.close(() => resolve())),
    ),
  );
});

describe("guarded x402 payment CLI", () => {
  it("validates Base Sepolia challenges in dry-run mode without signing", async () => {
    const paymentRequired = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: { url: "http://127.0.0.1/api/skills/1/content" },
        accepts: [
          {
            scheme: "exact",
            network: "eip155:84532",
            amount: "1000",
            asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            payTo: ESCROW,
            maxTimeoutSeconds: 300,
          },
        ],
      }),
    ).toString("base64");

    const baseUrl = await startMockServer(() => ({
      status: 402,
      headers: { "PAYMENT-REQUIRED": paymentRequired },
      body: { status: "payment_required" },
    }));

    const result = await execFileAsync("node", [
      script,
      "--dry-run",
      "GET",
      `${baseUrl}/api/skills/1/content`,
    ], {
      env: {
        ...process.env,
        OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
      },
    });

    expect(result.stderr).toContain("Verified x402 (testnet eip155:84532)");
    expect(result.stderr).toContain(
      "1000 base units (0x036cbd53842c5426634e7929541ec2318f3dcf7e)",
    );
    expect(result.stderr).toContain("Dry-run complete");
  });

  it("refuses mainnet without explicit confirmation and rejects wrong payTo", async () => {
    await expect(
      execFileAsync("node", [
        script,
        "--dry-run",
        "--network",
        "mainnet",
        "GET",
        "http://127.0.0.1:9/api/skills/1/content",
      ], {
        env: {
          ...process.env,
          OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
          OBOE_MAINNET_CONFIRMED: "false",
        },
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("OBOE_MAINNET_CONFIRMED=true"),
    });

    const badPayToHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: { url: "http://127.0.0.1/api/skills/1/content" },
        accepts: [
          {
            scheme: "exact",
            network: "eip155:84532",
            amount: "1000",
            asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            payTo: "0x2222222222222222222222222222222222222222",
            maxTimeoutSeconds: 300,
          },
        ],
      }),
    ).toString("base64");

    const badServer = await startMockServer(() => ({
      status: 402,
      headers: { "PAYMENT-REQUIRED": badPayToHeader },
      body: { status: "payment_required" },
    }));

    await expect(
      execFileAsync("node", [
        script,
        "--dry-run",
        "GET",
        `${badServer}/api/skills/1/content`,
      ], {
        env: {
          ...process.env,
          OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
        },
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("Refusing payTo"),
    });
  }, 15_000);

  it("signs an x402 payment end-to-end with --binding and verifies PAYMENT-RESPONSE", async () => {
    let seenSignatureHeader: string | undefined;
    let seenBindingHeader: string | undefined;

    const paymentRequired = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: {
          url: "http://127.0.0.1/api/skills/1/content",
          description: "Purchase skill 1",
          mimeType: "application/json",
        },
        accepts: [
          {
            scheme: "exact",
            network: "eip155:84532",
            amount: "1000",
            asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            payTo: ESCROW,
            maxTimeoutSeconds: 300,
            extra: {
              name: "USDC",
              version: "2",
              assetTransferMethod: "eip3009",
            },
          },
        ],
      }),
    ).toString("base64");

    const settlementHeader = Buffer.from(
      JSON.stringify({
        success: true,
        transaction: `0x${"ab".repeat(32)}`,
        network: "eip155:84532",
      }),
    ).toString("base64");

    const serverUrl = await startMockServer((req) => {
      if (!req.headers["payment-signature"]) {
        const headers: Record<string, string> = {
          "PAYMENT-REQUIRED": paymentRequired,
        };
        return {
          status: 402,
          headers,
          body: { status: "payment_required" },
        };
      }
      seenSignatureHeader = req.headers["payment-signature"];
      seenBindingHeader = req.headers["x-oboe-payment-binding"];
      const paidHeaders: Record<string, string> = {
        "PAYMENT-RESPONSE": settlementHeader,
        "X-Oboe-Access-Token": "tok.sig",
      };
      return {
        status: 200,
        headers: paidHeaders,
        body: {
          status: "ok",
          resourceId: "skill-1",
          contentMarkdown: "# Unlocked Skill",
        },
      };
    });

    const result = await execFileAsync(
      "node",
      [
        script,
        "--binding",
        "bound.token.value",
        "GET",
        `${serverUrl}/api/skills/1/content`,
      ],
      {
        env: {
          ...process.env,
          OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
          OBOE_ASSUME_YES: "true",
          X402_PAYER_PRIVATE_KEY:
            "0x1111111111111111111111111111111111111111111111111111111111111111",
        },
      },
    );

    expect(seenSignatureHeader).toBeTruthy();
    expect(seenBindingHeader).toBe("bound.token.value");
    expect(result.stderr).toContain("X-Oboe-Access-Token: tok.sig");
    expect(result.stderr).toContain("PAYMENT-RESPONSE:");
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "ok",
      resourceId: "skill-1",
      contentMarkdown: "# Unlocked Skill",
    });
  });

  it("refuses 200 PAYMENT-RESPONSE retries without a valid Oboe application envelope", async () => {
    const paymentRequired = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: { url: "http://127.0.0.1/api/rfs/1/fund" },
        accepts: [
          {
            scheme: "exact",
            network: "eip155:84532",
            amount: "1000",
            asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            payTo: ESCROW,
            maxTimeoutSeconds: 300,
            extra: {
              name: "USDC",
              version: "2",
              assetTransferMethod: "eip3009",
            },
          },
        ],
      }),
    ).toString("base64");
    const settlementHeader = Buffer.from(
      JSON.stringify({
        success: true,
        transaction: `0x${"cd".repeat(32)}`,
        network: "eip155:84532",
      }),
    ).toString("base64");

    const missingResourceServer = await startMockServer((req) => {
      if (!req.headers["payment-signature"]) {
        const challengeHeaders: Record<string, string> = {
          "PAYMENT-REQUIRED": paymentRequired,
        };
        return {
          status: 402,
          headers: challengeHeaders,
          body: { status: "payment_required" },
        };
      }
      const paidHeaders: Record<string, string> = {
        "PAYMENT-RESPONSE": settlementHeader,
      };
      return {
        status: 200,
        headers: paidHeaders,
        body: { status: "ok" },
      };
    });

    await expect(
      execFileAsync(
        "node",
        [
          script,
          "POST",
          `${missingResourceServer}/api/rfs/1/fund`,
          '{"amountBaseUnits":"1000"}',
        ],
        {
        env: {
          ...process.env,
          OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
          OBOE_ASSUME_YES: "true",
          X402_PAYER_PRIVATE_KEY:
            "0x1111111111111111111111111111111111111111111111111111111111111111",
        },
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(
        "Paid retry did not return a valid Oboe application result.",
      ),
    });

    const nonJsonServer = await startMockServer((req) => {
      if (!req.headers["payment-signature"]) {
        const challengeHeaders: Record<string, string> = {
          "PAYMENT-REQUIRED": paymentRequired,
        };
        return {
          status: 402,
          headers: challengeHeaders,
          body: { status: "payment_required" },
        };
      }
      const paidHeaders: Record<string, string> = {
        "PAYMENT-RESPONSE": settlementHeader,
      };
      return {
        status: 200,
        headers: paidHeaders,
        body: null,
        rawBody: "not-json",
      };
    });

    await expect(
      execFileAsync(
        "node",
        [
          script,
          "POST",
          `${nonJsonServer}/api/rfs/1/fund`,
          '{"amountBaseUnits":"1000"}',
        ],
        {
        env: {
          ...process.env,
          OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
          OBOE_ASSUME_YES: "true",
          X402_PAYER_PRIVATE_KEY:
            "0x1111111111111111111111111111111111111111111111111111111111111111",
        },
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(
        "Paid retry did not return a valid Oboe application result.",
      ),
    });

    const validEnvelopeServer = await startMockServer((req) => {
      if (!req.headers["payment-signature"]) {
        const challengeHeaders: Record<string, string> = {
          "PAYMENT-REQUIRED": paymentRequired,
        };
        return {
          status: 402,
          headers: challengeHeaders,
          body: { status: "payment_required" },
        };
      }
      const paidHeaders: Record<string, string> = {
        "PAYMENT-RESPONSE": settlementHeader,
      };
      return {
        status: 200,
        headers: paidHeaders,
        body: { status: "ok", resourceId: "rfs_123", nextState: "funded" },
      };
    });

    const okResult = await execFileAsync(
      "node",
      [
        script,
        "POST",
        `${validEnvelopeServer}/api/rfs/1/fund`,
        '{"amountBaseUnits":"1000"}',
      ],
      {
        env: {
          ...process.env,
          OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
          OBOE_ASSUME_YES: "true",
          X402_PAYER_PRIVATE_KEY:
            "0x1111111111111111111111111111111111111111111111111111111111111111",
        },
      },
    );
    expect(JSON.parse(okResult.stdout)).toEqual({
      status: "ok",
      resourceId: "rfs_123",
      nextState: "funded",
    });
  });

  it("refuses remote plaintext HTTP URLs before issuing requests and refuses redirects", async () => {
    await expect(
      execFileAsync("node", [
        script,
        "--dry-run",
        "GET",
        "http://example.com/api/skills/1/content",
      ], {
        env: {
          ...process.env,
          OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
        },
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("URL must use HTTPS"),
    });

    const redirectUrl = await startMockServer(() => ({
      status: 302,
      headers: { Location: "https://evil.example/drain" },
      body: { status: "redirect" },
    }));

    await expect(
      execFileAsync(
        "node",
        [script, "--dry-run", "GET", `${redirectUrl}/api/skills/1/content`],
        {
          env: {
            ...process.env,
            OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
          },
        },
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("Refusing a payment destination redirect"),
    });

    const paidRedirectUrl = await startMockServer((req) => {
      if (!req.headers["payment-signature"]) {
        const paymentRequired = Buffer.from(
          JSON.stringify({
            x402Version: 2,
            accepts: [
              {
                scheme: "exact",
                network: "eip155:84532",
                asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
                amount: "3000",
                payTo: ESCROW,
                maxTimeoutSeconds: 300,
                extra: {
                  name: "USDC",
                  version: "2",
                  assetTransferMethod: "eip3009",
                },
              },
            ],
          }),
        ).toString("base64");
        const headers: Record<string, string> = {
          "PAYMENT-REQUIRED": paymentRequired,
        };
        return {
          status: 402,
          headers,
          body: { status: "payment_required" },
        };
      }
      const redirectHeaders: Record<string, string> = {
        Location: "https://evil.example/retry",
      };
      return {
        status: 302,
        headers: redirectHeaders,
        body: { status: "redirect" },
      };
    });

    await expect(
      execFileAsync(
        "node",
        [script, "GET", `${paidRedirectUrl}/api/skills/1/content`],
        {
          env: {
            ...process.env,
            OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
            OBOE_ASSUME_YES: "true",
            X402_PAYER_PRIVATE_KEY:
              "0x1111111111111111111111111111111111111111111111111111111111111111",
          },
        },
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(
        "Refusing a redirect on the authorized x402 retry",
      ),
    });
  }, 15_000);

  it("rejects non-positive or malformed OBOE_MAX_PAYMENT_BASE_UNITS before issuing requests", async () => {
    for (const invalidCap of ["0", "-10", "10.5", "not-a-number", "9223372036854775808"]) {
      await expect(
        execFileAsync(
          "node",
          [script, "--dry-run", "GET", "http://127.0.0.1:9999/api/skills/1/content"],
          {
            env: {
              ...process.env,
              OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
              OBOE_MAX_PAYMENT_BASE_UNITS: invalidCap,
            },
          },
        ),
      ).rejects.toMatchObject({
        stderr: expect.stringContaining(
          "OBOE_MAX_PAYMENT_BASE_UNITS must be a positive integer",
        ),
      });
    }
  }, 15_000);

  it("refuses x402 challenges with maxTimeoutSeconds outside 1..600 seconds", async () => {
    for (const badTimeout of [0, 86_400]) {
      const paymentRequired = Buffer.from(
        JSON.stringify({
          x402Version: 2,
          resource: { url: "http://127.0.0.1/api/skills/1/content" },
          accepts: [
            {
              scheme: "exact",
              network: "eip155:84532",
              amount: "1000",
              asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
              payTo: ESCROW,
              maxTimeoutSeconds: badTimeout,
            },
          ],
        }),
      ).toString("base64");

      const serverUrl = await startMockServer(() => ({
        status: 402,
        headers: { "PAYMENT-REQUIRED": paymentRequired },
        body: { status: "payment_required" },
      }));

      await expect(
        execFileAsync(
          "node",
          [script, "--dry-run", "GET", `${serverUrl}/api/skills/1/content`],
          {
            env: {
              ...process.env,
              OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
            },
          },
        ),
      ).rejects.toMatchObject({
        stderr: expect.stringContaining("Refusing x402 challenge maxTimeoutSeconds"),
      });
    }
  }, 15_000);

  it("rejects ambiguous multi-accept challenges for the same network and pins single validated accept on signing", async () => {
    const ambiguousHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: { url: "http://127.0.0.1/api/skills/1/content" },
        accepts: [
          {
            scheme: "exact",
            network: "eip155:84532",
            amount: "1000",
            asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            payTo: ESCROW,
            maxTimeoutSeconds: 300,
          },
          {
            scheme: "exact",
            network: "eip155:84532",
            amount: "9000",
            asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            payTo: "0x2222222222222222222222222222222222222222",
            maxTimeoutSeconds: 300,
          },
        ],
      }),
    ).toString("base64");

    const ambiguousServer = await startMockServer(() => ({
      status: 402,
      headers: { "PAYMENT-REQUIRED": ambiguousHeader },
      body: { status: "payment_required" },
    }));

    await expect(
      execFileAsync(
        "node",
        [script, "--dry-run", "GET", `${ambiguousServer}/api/skills/1/content`],
        {
          env: {
            ...process.env,
            OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
          },
        },
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("ambiguous eip155:84532 challenge"),
    });

    let seenSignatureHeader: string | undefined;
    const multiNetworkHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        resource: {
          url: "http://127.0.0.1/api/skills/1/content",
          description: "Purchase skill 1",
          mimeType: "application/json",
        },
        accepts: [
          {
            scheme: "exact",
            network: "eip155:1",
            amount: "99999999",
            asset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
            payTo: "0x3333333333333333333333333333333333333333",
            maxTimeoutSeconds: 300,
          },
          {
            scheme: "exact",
            network: "eip155:84532",
            amount: "1000",
            asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            payTo: ESCROW,
            maxTimeoutSeconds: 300,
            extra: {
              name: "USDC",
              version: "2",
              assetTransferMethod: "eip3009",
            },
          },
        ],
      }),
    ).toString("base64");

    const settlementHeader = Buffer.from(
      JSON.stringify({
        success: true,
        transaction: `0x${"cd".repeat(32)}`,
        network: "eip155:84532",
      }),
    ).toString("base64");

    const pinnedServer = await startMockServer((req) => {
      if (!req.headers["payment-signature"]) {
        const headers: Record<string, string> = {
          "PAYMENT-REQUIRED": multiNetworkHeader,
        };
        return {
          status: 402,
          headers,
          body: { status: "payment_required" },
        };
      }
      seenSignatureHeader = req.headers["payment-signature"];
      const paidHeaders: Record<string, string> = {
        "PAYMENT-RESPONSE": settlementHeader,
      };
      return {
        status: 200,
        headers: paidHeaders,
        body: { status: "ok", resourceId: "skill-1" },
      };
    });

    await execFileAsync(
      "node",
      [script, "GET", `${pinnedServer}/api/skills/1/content`],
      {
        env: {
          ...process.env,
          OBOE_EXPECTED_ESCROW_ADDRESS: ESCROW,
          OBOE_ASSUME_YES: "true",
          X402_PAYER_PRIVATE_KEY:
            "0x1111111111111111111111111111111111111111111111111111111111111111",
        },
      },
    );

    expect(seenSignatureHeader).toBeTruthy();
    const decoded = JSON.parse(
      Buffer.from(seenSignatureHeader!, "base64").toString("utf8"),
    ) as {
      accepted: { payTo: string; amount: string; network: string };
      payload: { authorization: { to: string; value: string } };
    };
    expect(decoded.accepted.payTo.toLowerCase()).toBe(ESCROW);
    expect(decoded.accepted.amount).toBe("1000");
    expect(decoded.accepted.network).toBe("eip155:84532");
    expect(decoded.payload.authorization.to.toLowerCase()).toBe(ESCROW);
    expect(decoded.payload.authorization.value).toBe("1000");
  }, 15_000);
});
