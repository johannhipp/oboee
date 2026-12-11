import { BASE_MAINNET_CAIP2 } from "../tempo";
import { buildTempoPaymentCommand } from "../payment-command";

export type PaymentInstruction = {
  command: string;
  x402Command?: string;
  intent: "fund" | "purchase";
};

type PaymentRequest = {
  intent: PaymentInstruction["intent"];
  method: "GET" | "POST";
  url: string;
  jsonBody?: Record<string, string>;
};

const shellQuote = (value: string) => `'${value.replace(/'/g, `'"'"'`)}'`;

const decodePaymentRequiredIsMainnet = (headerValue: string): boolean => {
  try {
    const normalized = headerValue.trim().replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "===".slice((normalized.length + 3) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      accepts?: Array<{ network?: unknown }>;
    };
    return Boolean(
      parsed.accepts?.some(
        (entry) =>
          typeof entry?.network === "string" &&
          entry.network.trim().toLowerCase() === BASE_MAINNET_CAIP2,
      ),
    );
  } catch {
    return false;
  }
};

const buildX402Command = (
  request: PaymentRequest,
  bindingToken?: string | null,
  isMainnet = false,
) => {
  const parts = [
    "node scripts/pay-x402.mjs",
    ...(isMainnet ? ["--network mainnet"] : []),
    ...(bindingToken?.trim()
      ? [`--binding ${shellQuote(bindingToken.trim())}`]
      : []),
    request.method,
    shellQuote(request.url),
    ...(request.jsonBody ? [shellQuote(JSON.stringify(request.jsonBody))] : []),
  ];
  return parts.join(" ");
};

export const paymentInstructionFromResponse = (
  response: Response,
  request: PaymentRequest,
): PaymentInstruction | null => {
  if (response.status !== 402) {
    return null;
  }
  const challenge = response.headers.get("WWW-Authenticate");
  const x402Challenge = response.headers.get("PAYMENT-REQUIRED");
  const bindingToken = response.headers.get("X-Oboe-Payment-Binding");
  if (!challenge && !x402Challenge) {
    throw new Error("The payment service returned an invalid challenge.");
  }

  const isX402Mainnet = x402Challenge
    ? decodePaymentRequiredIsMainnet(x402Challenge)
    : false;

  const command = challenge
    ? buildTempoPaymentCommand({
        challenge,
        method: request.method,
        url: request.url,
        ...(request.jsonBody ? { jsonBody: request.jsonBody } : {}),
      })
    : buildX402Command(request, bindingToken, isX402Mainnet);

  return {
    intent: request.intent,
    command,
    ...(x402Challenge
      ? { x402Command: buildX402Command(request, bindingToken, isX402Mainnet) }
      : {}),
  };
};
