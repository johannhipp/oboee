import {
  TEMPO_MAINNET_CHAIN_ID,
  TEMPO_MAINNET_RPC_URL,
  TEMPO_MODERATO_RPC_URL,
} from "./tempo";

const shellQuote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;

const decodeChallengeChainId = (challenge: string): number | null => {
  const match = /(?:^|[,\s])request="([^"]+)"/.exec(challenge);
  if (!match) {
    return null;
  }
  try {
    const base64 =
      match[1].replace(/-/g, "+").replace(/_/g, "/") +
      "===".slice((match[1].length + 3) % 4);
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      methodDetails?: { chainId?: unknown };
    };
    return typeof parsed?.methodDetails?.chainId === "number"
      ? parsed.methodDetails.chainId
      : null;
  } catch {
    return null;
  }
};

interface PaymentCommandOptions {
  challenge: string;
  method: "GET" | "POST";
  url: string;
  jsonBody?: Record<string, string>;
}

export const buildTempoPaymentCommand = ({
  challenge,
  method,
  url,
  jsonBody,
}: PaymentCommandOptions) => {
  const isMainnet = decodeChallengeChainId(challenge) === TEMPO_MAINNET_CHAIN_ID;
  const rpcUrl = isMainnet ? TEMPO_MAINNET_RPC_URL : TEMPO_MODERATO_RPC_URL;
  const accountPrompt = isMainnet
    ? ': "${MPPX_ACCOUNT:?Set MPPX_ACCOUNT to an explicitly selected Tempo Mainnet account}"'
    : ': "${MPPX_ACCOUNT:?Set MPPX_ACCOUNT to an explicitly selected Tempo Moderato account}"';

  const curlParts = [
    "curl --fail-with-body --silent --show-error",
    `-X ${method}`,
    shellQuote(url),
    '-H "Authorization: $AUTHORIZATION"',
  ];
  if (jsonBody) {
    curlParts.push("-H 'Content-Type: application/json'");
    curlParts.push(`--data ${shellQuote(JSON.stringify(jsonBody))}`);
  }

  return [
    accountPrompt,
    `AUTHORIZATION=$(./node_modules/.bin/mppx sign --account "$MPPX_ACCOUNT" --rpc-url ${shellQuote(rpcUrl)} --challenge ${shellQuote(challenge)})`,
    curlParts.join(" \\\n  "),
  ].join("\n");
};
