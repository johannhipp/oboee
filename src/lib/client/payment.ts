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

const buildX402Command = (request: PaymentRequest) => {
  const parts = [
    "node scripts/pay-x402.mjs",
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
  if (!challenge && !x402Challenge) {
    throw new Error("The payment service returned an invalid challenge.");
  }

  const command = challenge
    ? buildTempoPaymentCommand({
        challenge,
        method: request.method,
        url: request.url,
        ...(request.jsonBody ? { jsonBody: request.jsonBody } : {}),
      })
    : buildX402Command(request);

  return {
    intent: request.intent,
    command,
    ...(x402Challenge ? { x402Command: buildX402Command(request) } : {}),
  };
};
