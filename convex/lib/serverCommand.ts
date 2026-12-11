import { ConvexError } from "convex/values";

import type { MutationCtx } from "../_generated/server";

import {
  BASE_MAINNET_CAIP2,
  BASE_SEPOLIA_CAIP2,
  MAX_CONVEX_INT64,
  TEMPO_MAINNET_CAIP2,
  TEMPO_MODERATO_CAIP2,
  isAllowedCurrencyForMode,
} from "../../shared/domain/networks";
import { normalizeEvmAddress } from "../../shared/domain/strings";
import {
  canonicalizePaymentServerCommand,
  type PaymentServerCommand,
} from "../../shared/server-command";
import { getNetworkMode, getServerCommandSecret } from "./env";

const COMMAND_TTL_MS = 60_000;
const CLOCK_SKEW_MS = 5_000;
const HEX_SIGNATURE_PATTERN = /^[0-9a-f]{64}$/;
const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;
const CAIP2_EVM_PATTERN = /^eip155:[1-9]\d*$/;
const TEMPO_NETWORKS = new Set<string>([
  TEMPO_MODERATO_CAIP2,
  TEMPO_MAINNET_CAIP2,
]);
const BASE_NETWORKS = new Set<string>([BASE_SEPOLIA_CAIP2, BASE_MAINNET_CAIP2]);

const commandError = (message: string): never => {
  throw new ConvexError({ code: "INVALID_COMMAND", message });
};

const hexToBytes = (value: string) => {
  if (!HEX_SIGNATURE_PATTERN.test(value)) {
    return commandError("Payment command signature is malformed.");
  }

  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
};

const validateCommandFields = (command: PaymentServerCommand, now: number) => {
  if (!command.resourceId.trim() || command.resourceId.length > 128) {
    commandError("Payment command resource is missing.");
  }
  if (
    command.amountBaseUnits.length > 19 ||
    !POSITIVE_INTEGER_PATTERN.test(command.amountBaseUnits) ||
    BigInt(command.amountBaseUnits) > MAX_CONVEX_INT64
  ) {
    commandError("Payment command amount must be positive base units.");
  }
  if (!normalizeEvmAddress(command.currencyAddress)) {
    commandError("Payment command currency is missing.");
  }
  if (
    !command.challengeId.trim() ||
    command.challengeId.length > 512 ||
    !command.receiptReference.trim() ||
    command.receiptReference.length > 256
  ) {
    commandError("Payment command receipt facts are incomplete.");
  }
  if (
    command.principalUserId !== undefined &&
    (!command.principalUserId.trim() || command.principalUserId.length > 256)
  ) {
    commandError("Payment command principal is invalid.");
  }
  if (!command.network.trim() || command.network.length > 32) {
    commandError("Payment command network is invalid.");
  }
  if (!CAIP2_EVM_PATTERN.test(command.network.trim())) {
    commandError("Payment command network must be a valid CAIP-2 chain ID.");
  }
  const normalizedNetwork = command.network.trim().toLowerCase();
  const matchesRail =
    command.paymentProtocol === "mpp"
      ? TEMPO_NETWORKS.has(normalizedNetwork)
      : BASE_NETWORKS.has(normalizedNetwork);
  if (!matchesRail) {
    commandError("Payment command protocol does not match network.");
  }
  const mode = getNetworkMode();
  if (
    !isAllowedCurrencyForMode(
      command.currencyAddress,
      command.network,
      command.paymentProtocol,
      mode,
    )
  ) {
    throw new ConvexError({
      code: "INVALID_CURRENCY",
      message: `Payment command currency or network is not valid for ${mode} mode.`,
    });
  }
  if (command.nonce.length < 16 || command.nonce.length > 128) {
    commandError("Payment command nonce is invalid.");
  }
  if (
    !Number.isSafeInteger(command.issuedAt) ||
    !Number.isSafeInteger(command.expiresAt) ||
    command.issuedAt > now + CLOCK_SKEW_MS ||
    command.expiresAt <= now ||
    command.expiresAt <= command.issuedAt ||
    command.expiresAt - command.issuedAt > COMMAND_TTL_MS
  ) {
    commandError("Payment command is expired or has an invalid lifetime.");
  }
};

export const verifyPaymentServerCommand = async (
  command: PaymentServerCommand,
  signature: string,
  now = Date.now(),
) => {
  validateCommandFields(command, now);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(getServerCommandSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const verified = await crypto.subtle.verify(
    "HMAC",
    key,
    hexToBytes(signature),
    new TextEncoder().encode(canonicalizePaymentServerCommand(command)),
  );
  if (!verified) {
    commandError("Payment command signature is invalid.");
  }
};

export const claimPaymentServerCommandNonce = async (
  ctx: MutationCtx,
  command: PaymentServerCommand,
  now = Date.now(),
) => {
  const expired = await ctx.db
    .query("paymentCommandNonces")
    .withIndex("by_expiresAt", (query) => query.lte("expiresAt", now))
    .take(100);
  await Promise.all(expired.map(({ _id }) => ctx.db.delete(_id)));

  const existing = await ctx.db
    .query("paymentCommandNonces")
    .withIndex("by_nonce", (query) => query.eq("nonce", command.nonce))
    .unique();
  if (existing && existing.expiresAt > now) {
    throw new ConvexError({
      code: "COMMAND_REPLAY",
      message: "Payment command nonce has already been consumed.",
    });
  }
  if (existing) {
    await ctx.db.delete(existing._id);
  }
  await ctx.db.insert("paymentCommandNonces", {
    nonce: command.nonce,
    expiresAt: command.expiresAt,
  });
};
