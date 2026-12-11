#!/usr/bin/env node

import { x402Client, x402HTTPClient } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
import { createInterface } from "node:readline/promises";

const MAX_CONVEX_INT64 = (BigInt(1) << BigInt(63)) - BigInt(1);

const NETWORK_PROFILES = {
  testnet: {
    caip2: "eip155:84532",
    asset: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
    defaultMaxAmount: BigInt(9_000),
  },
  mainnet: {
    caip2: "eip155:8453",
    asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    defaultMaxAmount: BigInt(100_000_000),
  },
};

const usage = () => {
  console.log(`Make or inspect one guarded Oboe payment via Coinbase x402 (USDC on Base).

Usage:
  OBOE_EXPECTED_ESCROW_ADDRESS=<0x...> \\
    node scripts/pay-x402.mjs [--dry-run] [--network testnet|mainnet] [--binding <token>] METHOD URL [JSON_BODY]

Examples:
  OBOE_EXPECTED_ESCROW_ADDRESS=0x... \\
    node scripts/pay-x402.mjs --dry-run POST http://127.0.0.1:3000/api/rfs/<id>/fund '{"amount":"0.001"}'
  OBOE_EXPECTED_ESCROW_ADDRESS=0x... X402_PAYER_PRIVATE_KEY=0x... \\
    node scripts/pay-x402.mjs GET http://127.0.0.1:3000/api/skills/<id>/content

Environment:
  OBOE_EXPECTED_ESCROW_ADDRESS  Required nonzero recipient address to verify against payTo
  X402_PAYER_PRIVATE_KEY        0x-prefixed 32-byte key (required unless --dry-run)
  OBOE_MAINNET_CONFIRMED=true   Required when --network mainnet is used
  OBOE_MAX_PAYMENT_BASE_UNITS   Optional positive integer cap override (<= int64)
  OBOE_ASSUME_YES=true          Skip interactive PAY confirmation in non-TTY automation

Defaults to --network testnet (Base Sepolia eip155:84532, USDC, max 9000 base units).`);
};

const parseArgs = (argv) => {
  let dryRun = false;
  let networkMode = "testnet";
  let bindingToken = "";
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--network") {
      networkMode = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--binding") {
      bindingToken = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  return {
    dryRun,
    networkMode,
    bindingToken: bindingToken.trim(),
    method: positional[0] ?? "",
    url: positional[1] ?? "",
    body: positional[2] ?? "",
  };
};

const main = async () => {
  const { dryRun, networkMode, bindingToken, method, url, body } = parseArgs(
    process.argv.slice(2),
  );

  if (networkMode !== "testnet" && networkMode !== "mainnet") {
    throw new Error(
      `Invalid --network value: ${networkMode} (expected testnet or mainnet).`,
    );
  }
  if (networkMode === "mainnet" && process.env.OBOE_MAINNET_CONFIRMED !== "true") {
    throw new Error(
      "Refusing mainnet x402 payment without OBOE_MAINNET_CONFIRMED=true.",
    );
  }
  if (method !== "GET" && method !== "POST") {
    throw new Error("METHOD must be GET or POST.");
  }
  const parsedUrl = new URL(url);
  const destinationHost = parsedUrl.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  const isLoopback =
    destinationHost === "localhost" ||
    destinationHost === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(destinationHost);
  if (
    parsedUrl.protocol !== "https:" &&
    !(parsedUrl.protocol === "http:" && isLoopback)
  ) {
    throw new Error(
      "URL must use HTTPS (plain HTTP is permitted only for loopback hosts).",
    );
  }
  if (method === "POST" && !body) {
    throw new Error("POST requires a JSON_BODY.");
  }
  if (body) {
    JSON.parse(body);
  }

  const expectedRecipient = (
    process.env.OBOE_EXPECTED_ESCROW_ADDRESS ?? ""
  )
    .trim()
    .toLowerCase();
  if (
    !/^0x[0-9a-f]{40}$/.test(expectedRecipient) ||
    expectedRecipient === "0x0000000000000000000000000000000000000000"
  ) {
    throw new Error(
      "OBOE_EXPECTED_ESCROW_ADDRESS must be a valid nonzero EVM address.",
    );
  }

  const profile = NETWORK_PROFILES[networkMode];
  const rawMaxAmount = process.env.OBOE_MAX_PAYMENT_BASE_UNITS?.trim();
  if (
    rawMaxAmount !== undefined &&
    rawMaxAmount !== "" &&
    (!/^[1-9]\d*$/.test(rawMaxAmount) || BigInt(rawMaxAmount) > MAX_CONVEX_INT64)
  ) {
    throw new Error(
      "OBOE_MAX_PAYMENT_BASE_UNITS must be a positive integer within int64 bounds.",
    );
  }
  const maxAmount = rawMaxAmount ? BigInt(rawMaxAmount) : profile.defaultMaxAmount;

  const init = {
    method,
    redirect: "manual",
    ...(body
      ? { headers: { "Content-Type": "application/json" }, body }
      : {}),
  };

  const firstResponse = await fetch(url, init);
  if (firstResponse.status >= 300 && firstResponse.status < 400) {
    throw new Error("Refusing a payment destination redirect.");
  }
  if (firstResponse.status === 200) {
    process.stdout.write(await firstResponse.text());
    return;
  }
  if (firstResponse.status !== 402) {
    const errBody = await firstResponse.text().catch(() => "");
    throw new Error(
      `Expected HTTP 402, received ${firstResponse.status}: ${errBody}`,
    );
  }

  const rawHeader = firstResponse.headers.get("PAYMENT-REQUIRED");
  if (!rawHeader) {
    throw new Error("402 response did not include PAYMENT-REQUIRED header.");
  }

  const paymentRequired = JSON.parse(
    Buffer.from(rawHeader, "base64").toString("utf8"),
  );
  const accepts = Array.isArray(paymentRequired.accepts)
    ? paymentRequired.accepts
    : [];
  const matchingEntries = accepts.filter(
    (entry) =>
      entry &&
      entry.scheme === "exact" &&
      String(entry.network).toLowerCase() === profile.caip2,
  );
  if (matchingEntries.length === 0) {
    throw new Error(
      `Refusing x402 challenge: no exact ${profile.caip2} option present.`,
    );
  }
  if (matchingEntries.length > 1) {
    throw new Error(
      `Refusing x402 challenge: ambiguous ${profile.caip2} challenge contained ${matchingEntries.length} matching accept options.`,
    );
  }
  const matching = matchingEntries[0];

  const asset = String(matching.asset ?? "").toLowerCase();
  const payTo = String(matching.payTo ?? "").toLowerCase();
  const rawAmount = String(matching.amount ?? "");
  if (!/^[1-9]\d*$/.test(rawAmount)) {
    throw new Error(
      `Refusing x402 challenge amount "${rawAmount}": must be a positive integer.`,
    );
  }
  const amount = BigInt(rawAmount);

  if (asset !== profile.asset) {
    throw new Error(`Refusing asset ${asset}; expected ${profile.asset}.`);
  }
  if (payTo !== expectedRecipient) {
    throw new Error(
      `Refusing payTo ${payTo}; expected configured escrow ${expectedRecipient}.`,
    );
  }
  if (amount < BigInt(1) || amount > maxAmount) {
    throw new Error(
      `Refusing amount ${amount.toString()}; ${networkMode} cap is 1..${maxAmount.toString()}.`,
    );
  }
  if (
    matching.maxTimeoutSeconds !== undefined &&
    (!Number.isInteger(matching.maxTimeoutSeconds) ||
      matching.maxTimeoutSeconds < 1 ||
      matching.maxTimeoutSeconds > 600)
  ) {
    throw new Error(
      `Refusing x402 challenge maxTimeoutSeconds ${String(matching.maxTimeoutSeconds)}; must be 1..600 seconds.`,
    );
  }

  const headerBinding = firstResponse.headers.get("X-Oboe-Payment-Binding")?.trim();
  const effectiveBindingToken = bindingToken || headerBinding || "";

  const initPaid = {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      ...(effectiveBindingToken
        ? { "X-Oboe-Payment-Binding": effectiveBindingToken }
        : {}),
    },
  };

  console.error(
    `Verified x402 (${networkMode} ${profile.caip2}) challenge: ${amount.toString()} base units (${asset}) to ${payTo}`,
  );

  if (dryRun) {
    console.error("Dry-run complete; no x402 authorization was signed.");
    return;
  }

  const privateKey = process.env.X402_PAYER_PRIVATE_KEY?.trim();
  if (!privateKey || !/^0x[a-fA-F0-9]{64}$/.test(privateKey)) {
    throw new Error(
      "X402_PAYER_PRIVATE_KEY (0x-prefixed 32-byte hex) is required for live x402 payments.",
    );
  }

  if (process.env.OBOE_ASSUME_YES !== "true") {
    if (!process.stdin.isTTY) {
      throw new Error(
        "Interactive confirmation required; set OBOE_ASSUME_YES=true only after reviewing.",
      );
    }
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    const answer = await rl.question(
      `Type PAY to authorize this ${networkMode} x402 transfer: `,
    );
    rl.close();
    if (answer.trim() !== "PAY") {
      throw new Error("Payment cancelled.");
    }
  }

  const signer = privateKeyToAccount(privateKey);
  const coreClient = new x402Client().register(
    profile.caip2,
    new ExactEvmScheme(signer),
  );
  const httpClient = new x402HTTPClient(coreClient);
  const pinnedPaymentRequired = {
    ...paymentRequired,
    accepts: [matching],
  };
  const paymentPayload = await httpClient.createPaymentPayload(
    pinnedPaymentRequired,
  );
  if (
    paymentPayload.accepted &&
    (String(paymentPayload.accepted.payTo ?? "").toLowerCase() !==
      expectedRecipient ||
      String(paymentPayload.accepted.asset ?? "").toLowerCase() !==
        profile.asset ||
      String(paymentPayload.accepted.amount ?? "") !== rawAmount ||
      String(paymentPayload.accepted.network ?? "").toLowerCase() !==
        profile.caip2)
  ) {
    throw new Error(
      "Refusing signed x402 payload: accepted terms drifted from verified challenge.",
    );
  }
  if (
    paymentPayload.payload?.authorization &&
    (String(paymentPayload.payload.authorization.to ?? "").toLowerCase() !==
      expectedRecipient ||
      String(paymentPayload.payload.authorization.value ?? "") !== rawAmount)
  ) {
    throw new Error(
      "Refusing signed x402 payload: EIP-3009 authorization drifted from verified challenge.",
    );
  }
  const signatureHeaders = httpClient.encodePaymentSignatureHeader(paymentPayload);

  const paidResponse = await fetch(url, {
    ...initPaid,
    headers: {
      ...(initPaid.headers ?? {}),
      ...signatureHeaders,
    },
  });

  if (paidResponse.status >= 300 && paidResponse.status < 400) {
    throw new Error("Refusing a redirect on the authorized x402 retry.");
  }

  if (paidResponse.status !== 200) {
    const errBody = await paidResponse.text().catch(() => "");
    throw new Error(
      `Paid x402 retry returned HTTP ${paidResponse.status}: ${errBody}`,
    );
  }

  const settlementHeader = paidResponse.headers.get("PAYMENT-RESPONSE");
  if (!settlementHeader) {
    throw new Error(
      "Paid retry returned 200 without PAYMENT-RESPONSE; refusing to report success.",
    );
  }

  const paidBody = await paidResponse.text();
  let applicationResult;
  try {
    applicationResult = JSON.parse(paidBody);
  } catch {
    throw new Error(
      "Paid retry did not return a valid Oboe application result.",
    );
  }
  if (
    applicationResult?.status !== "ok" ||
    typeof applicationResult.resourceId !== "string" ||
    applicationResult.resourceId.length === 0
  ) {
    throw new Error(
      "Paid retry did not return a valid Oboe application result.",
    );
  }

  const accessTokenHeader = paidResponse.headers.get("X-Oboe-Access-Token");
  if (accessTokenHeader) {
    console.error(`X-Oboe-Access-Token: ${accessTokenHeader}`);
  }
  console.error(`PAYMENT-RESPONSE: ${settlementHeader}`);
  process.stdout.write(paidBody);
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
});
