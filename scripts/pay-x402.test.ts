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
      res.end(JSON.stringify(result.body));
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
  });
});
