#!/usr/bin/env bash

set -euo pipefail

MODERATO_CHAIN_ID="42431"
MODERATO_PATH_USD="0x20c0000000000000000000000000000000000000"
MAINNET_CHAIN_ID="4217"
MAINNET_USDC_E="0x20c000000000000000000000b9537d11c60e8b50"
MAINNET_PATH_USD="0x20c0000000000000000000000000000000000000"
REPOSITORY_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
MPPX_BIN="${MPPX_BIN:-$REPOSITORY_ROOT/node_modules/.bin/mppx}"

usage() {
  cat <<'EOF'
Make one guarded Oboe payment via MPP (Tempo).

Usage:
  MPPX_ACCOUNT=<name> OBOE_EXPECTED_ESCROW_ADDRESS=<0x...> \
    ./scripts/pay.sh [--dry-run] [--network testnet|mainnet] METHOD URL [JSON_BODY]

Examples:
  MPPX_ACCOUNT=demo OBOE_EXPECTED_ESCROW_ADDRESS=0x... \
    ./scripts/pay.sh --dry-run POST http://127.0.0.1:3000/api/rfs/<id>/fund '{"amount":"0.001"}'
  MPPX_ACCOUNT=demo OBOE_EXPECTED_ESCROW_ADDRESS=0x... \
    ./scripts/pay.sh GET http://127.0.0.1:3000/api/skills/<id>/content

Environment:
  MPPX_ACCOUNT                  Required mppx signer account name
  OBOE_EXPECTED_ESCROW_ADDRESS  Required nonzero recipient address to verify against challenge recipient
  OBOE_MAINNET_CONFIRMED=true   Required when --network mainnet is used
  OBOE_MAX_PAYMENT_BASE_UNITS   Optional positive integer cap override (<= int64)
  OBOE_MPP_RPC_URL              Optional Tempo RPC override (must be HTTPS except loopback)
  OBOE_ASSUME_YES=true          Skip interactive PAY confirmation in non-TTY automation

Defaults to --network testnet (Tempo Moderato chain 42431, pathUSD, max 9000 base units).
Passing --network mainnet requires OBOE_MAINNET_CONFIRMED=true and targets Tempo Mainnet (chain 4217).
Dry-run fetches and validates the challenge without signing or sending an authorized retry.
EOF
}

DRY_RUN=false
NETWORK_MODE="testnet"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h)
      usage
      exit 0
      ;;
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --network)
      NETWORK_MODE="${2:-}"
      shift 2
      ;;
    --)
      shift
      break
      ;;
    -*)
      echo "Unknown flag: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      break
      ;;
  esac
done

if [[ "$NETWORK_MODE" != "testnet" && "$NETWORK_MODE" != "mainnet" ]]; then
  echo "Invalid --network value: $NETWORK_MODE (expected testnet or mainnet)." >&2
  exit 2
fi

if [[ "$NETWORK_MODE" == "mainnet" ]]; then
  if [[ "${OBOE_MAINNET_CONFIRMED:-}" != "true" ]]; then
    echo "Refusing mainnet payment without OBOE_MAINNET_CONFIRMED=true." >&2
    exit 2
  fi
  EXPECTED_CHAIN_ID="$MAINNET_CHAIN_ID"
  DEFAULT_RPC_URL="https://rpc.tempo.xyz"
  DEFAULT_MAX_AMOUNT="100000000"
else
  EXPECTED_CHAIN_ID="$MODERATO_CHAIN_ID"
  DEFAULT_RPC_URL="https://rpc.moderato.tempo.xyz"
  DEFAULT_MAX_AMOUNT="9000"
fi

RPC_URL="${OBOE_MPP_RPC_URL:-$DEFAULT_RPC_URL}"
MAX_AMOUNT="${OBOE_MAX_PAYMENT_BASE_UNITS:-$DEFAULT_MAX_AMOUNT}"

METHOD="${1:-}"
URL="${2:-}"
BODY="${3:-}"
ACCOUNT="${MPPX_ACCOUNT:-}"
EXPECTED_RECIPIENT="${OBOE_EXPECTED_ESCROW_ADDRESS:-}"

if [[ -z "$METHOD" || -z "$URL" || -z "$ACCOUNT" || -z "$EXPECTED_RECIPIENT" ]]; then
  usage >&2
  exit 2
fi
for command in curl jq node sed tr; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "Required command is unavailable: $command" >&2
    exit 2
  fi
done
if [[ ! -x "$MPPX_BIN" ]]; then
  echo "Pinned mppx binary is unavailable. Run npm install first." >&2
  exit 2
fi
if ! node -e 'const value = new URL(process.argv[1]); const host = value.hostname.toLowerCase().replace(/^\[|\]$/g, ""); const loop = host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host); if (value.protocol !== "https:" && !(value.protocol === "http:" && loop)) process.exit(1)' "$URL"; then
  echo "URL must use HTTPS (plain HTTP is permitted only for loopback hosts)." >&2
  exit 2
fi
if ! node -e 'const value = new URL(process.argv[1]); const host = value.hostname.toLowerCase().replace(/^\[|\]$/g, ""); const loop = host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host); if (value.protocol !== "https:" && !(value.protocol === "http:" && loop)) process.exit(1)' "$RPC_URL"; then
  echo "OBOE_MPP_RPC_URL must use HTTPS (plain HTTP is permitted only for loopback hosts)." >&2
  exit 2
fi
if ! node -e 'const raw = process.argv[1]; if (!/^[1-9]\d*$/.test(raw) || BigInt(raw) > 9223372036854775807n) process.exit(1)' "$MAX_AMOUNT"; then
  echo "OBOE_MAX_PAYMENT_BASE_UNITS must be a positive integer within int64 bounds." >&2
  exit 2
fi
EXPECTED_RECIPIENT=$(printf '%s' "$EXPECTED_RECIPIENT" | tr '[:upper:]' '[:lower:]')
if [[ ! "$EXPECTED_RECIPIENT" =~ ^0x[0-9a-f]{40}$ || "$EXPECTED_RECIPIENT" == "0x0000000000000000000000000000000000000000" ]]; then
  echo "OBOE_EXPECTED_ESCROW_ADDRESS must be a valid nonzero address." >&2
  exit 2
fi
if [[ "$METHOD" != "GET" && "$METHOD" != "POST" ]]; then
  echo "Refusing unsupported method: $METHOD" >&2
  exit 2
fi
if [[ "$METHOD" == "POST" && -z "$BODY" ]]; then
  echo "POST requires a JSON body." >&2
  exit 2
fi
if [[ -n "$BODY" ]] && ! node -e 'JSON.parse(process.argv[1])' "$BODY" >/dev/null 2>&1; then
  echo "JSON_BODY must be valid JSON." >&2
  exit 2
fi

HEADER_FILE=$(mktemp)
BODY_FILE=$(mktemp)
trap 'rm -f "$HEADER_FILE" "$BODY_FILE"' EXIT

CURL_ARGS=(-sS -D "$HEADER_FILE" -o "$BODY_FILE" -w "%{http_code}" -X "$METHOD")
if [[ -n "$BODY" ]]; then
  CURL_ARGS+=(-H "Content-Type: application/json" --data "$BODY")
fi

HTTP_STATUS=$(curl "${CURL_ARGS[@]}" "$URL")
if [[ "$HTTP_STATUS" == "200" ]]; then
  cat "$BODY_FILE"
  exit 0
fi
if [[ "$HTTP_STATUS" != "402" ]]; then
  echo "Expected HTTP 402, received $HTTP_STATUS." >&2
  cat "$BODY_FILE" >&2
  exit 1
fi

CHALLENGE=$(sed -n 's/^www-authenticate: //Ip' "$HEADER_FILE" | head -1 | tr -d '\r')
if [[ -z "$CHALLENGE" ]]; then
  echo "The 402 response did not include WWW-Authenticate." >&2
  exit 1
fi

extract_parameter() {
  local name="$1"
  printf '%s' "$CHALLENGE" | sed -n "s/.*${name}=\"\([^\"]*\)\".*/\1/p"
}

CHALLENGE_METHOD=$(extract_parameter method)
CHALLENGE_INTENT=$(extract_parameter intent)
REQUEST_BASE64=$(extract_parameter request)
if [[ "$CHALLENGE_METHOD" != "tempo" || "$CHALLENGE_INTENT" != "charge" || -z "$REQUEST_BASE64" ]]; then
  echo "Refusing a challenge that is not tempo/charge." >&2
  exit 1
fi

REQUEST_JSON=$(node -e 'process.stdout.write(Buffer.from(process.argv[1], "base64url").toString("utf8"))' "$REQUEST_BASE64")
CHAIN_ID=$(jq -r '.methodDetails.chainId // empty' <<<"$REQUEST_JSON")
CURRENCY=$(jq -r '.currency // empty | ascii_downcase' <<<"$REQUEST_JSON")
RECIPIENT=$(jq -r '.recipient // empty | ascii_downcase' <<<"$REQUEST_JSON")
AMOUNT=$(jq -r '.amount // empty' <<<"$REQUEST_JSON")

if [[ "$CHAIN_ID" != "$EXPECTED_CHAIN_ID" ]]; then
  echo "Refusing chain $CHAIN_ID; expected Tempo $NETWORK_MODE ($EXPECTED_CHAIN_ID)." >&2
  exit 1
fi

if [[ "$NETWORK_MODE" == "testnet" ]]; then
  if [[ "$CURRENCY" != "$MODERATO_PATH_USD" ]]; then
    echo "Refusing token $CURRENCY; expected Moderato pathUSD." >&2
    exit 1
  fi
else
  if [[ "$CURRENCY" != "$MAINNET_USDC_E" && "$CURRENCY" != "$MAINNET_PATH_USD" ]]; then
    echo "Refusing token $CURRENCY; expected Tempo Mainnet USDC.e or pathUSD." >&2
    exit 1
  fi
fi

if [[ ! "$RECIPIENT" =~ ^0x[0-9a-f]{40}$ || "$RECIPIENT" == "0x0000000000000000000000000000000000000000" ]]; then
  echo "Refusing an invalid or zero recipient." >&2
  exit 1
fi
if [[ "$RECIPIENT" != "$EXPECTED_RECIPIENT" ]]; then
  echo "Refusing recipient $RECIPIENT; expected configured escrow $EXPECTED_RECIPIENT." >&2
  exit 1
fi
if ! node -e 'const amt = process.argv[1]; const cap = process.argv[2]; if (!/^[1-9]\d*$/.test(amt)) process.exit(1); const v = BigInt(amt); if (v < 1n || v > BigInt(cap)) process.exit(1)' "$AMOUNT" "$MAX_AMOUNT"; then
  echo "Refusing amount $AMOUNT; $NETWORK_MODE payments must be 1..$MAX_AMOUNT base units." >&2
  exit 1
fi

echo "Verified Tempo ($NETWORK_MODE) challenge: $AMOUNT base units ($CURRENCY) to $RECIPIENT" >&2

if [[ "$DRY_RUN" == "true" ]]; then
  "$MPPX_BIN" sign \
    --account "$ACCOUNT" \
    --rpc-url "$RPC_URL" \
    --dry-run true \
    --challenge "$CHALLENGE" >/dev/null
  echo "Dry-run complete; no credential was signed and no authorized retry was sent." >&2
  exit 0
fi

if [[ "${OBOE_ASSUME_YES:-false}" != "true" ]]; then
  if [[ ! -t 0 ]]; then
    echo "Interactive confirmation is required; set OBOE_ASSUME_YES=true only after reviewing the challenge." >&2
    exit 2
  fi
  read -r -p "Type PAY to authorize this $NETWORK_MODE transfer: " CONFIRMATION
  if [[ "$CONFIRMATION" != "PAY" ]]; then
    echo "Payment cancelled." >&2
    exit 1
  fi
fi

if ! AUTHORIZATION=$("$MPPX_BIN" sign \
  --account "$ACCOUNT" \
  --rpc-url "$RPC_URL" \
  --challenge "$CHALLENGE"); then
  echo "mppx could not sign the verified challenge; no authorized retry was sent." >&2
  exit 1
fi
if [[ ! "$AUTHORIZATION" =~ ^Payment[[:space:]]+ ]]; then
  echo "mppx returned an invalid Authorization value; no authorized retry was sent." >&2
  exit 1
fi
CURL_ARGS+=(-H "Authorization: $AUTHORIZATION")

PAID_STATUS=$(curl "${CURL_ARGS[@]}" "$URL")
if [[ "$PAID_STATUS" != "200" ]]; then
  echo "Paid retry returned HTTP $PAID_STATUS." >&2
  cat "$BODY_FILE" >&2
  exit 1
fi

RECEIPT=$(sed -n 's/^payment-receipt: //Ip' "$HEADER_FILE" | head -1 | tr -d '\r')
if [[ -z "$RECEIPT" ]]; then
  echo "Paid retry returned 200 without a Payment-Receipt; refusing to report success." >&2
  exit 1
fi
if ! jq -e '
  .status == "ok" and
  (.resourceId | type == "string" and length > 0)
' "$BODY_FILE" >/dev/null; then
  echo "Paid retry did not return a valid Oboe application result." >&2
  cat "$BODY_FILE" >&2
  exit 1
fi
ACCESS_TOKEN=$(sed -n 's/^x-oboe-access-token: //Ip' "$HEADER_FILE" | head -1 | tr -d '\r')
if [[ -n "$ACCESS_TOKEN" ]]; then
  echo "X-Oboe-Access-Token: $ACCESS_TOKEN" >&2
fi
echo "Payment-Receipt: $RECEIPT" >&2
cat "$BODY_FILE"
