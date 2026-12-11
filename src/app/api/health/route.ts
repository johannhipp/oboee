import {
  readAuthServerConfiguration,
  readMppServerConfigurationOptional,
  readNetworkMode,
  readX402ServerConfiguration,
} from "@/lib/env/server";
import {
  REQUEST_ID_HEADER,
  getOrCreateRequestId,
  logEvent,
} from "@/lib/observability/logger";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request);
  const timestamp = new Date().toISOString();

  let networkMode: "testnet" | "mainnet" | "invalid" = "invalid";
  let modeError: string | undefined;
  try {
    networkMode = readNetworkMode();
  } catch (error) {
    modeError =
      error instanceof Error ? error.message : "Invalid network configuration.";
  }

  let convexConfigured = false;
  try {
    readAuthServerConfiguration();
    convexConfigured = true;
  } catch {
    convexConfigured = false;
  }

  let mppConfigured = false;
  let mppEnabled = process.env.MPP_ENABLED?.trim().toLowerCase() !== "false";
  let mppCaip2: string | undefined;
  try {
    const mpp = readMppServerConfigurationOptional();
    if (!mpp) {
      mppEnabled = false;
    } else {
      mppConfigured = true;
      mppCaip2 = mpp.caip2;
    }
  } catch {
    mppConfigured = false;
  }

  let x402Configured = false;
  const x402Enabled = process.env.X402_ENABLED?.trim().toLowerCase() !== "false";
  let x402Caip2: string | undefined;
  try {
    const x402 = readX402ServerConfiguration();
    if (x402) {
      x402Configured = true;
      x402Caip2 = x402.network;
    }
  } catch {
    x402Configured = false;
  }

  const anyPaymentRail = mppConfigured || x402Configured;
  const status =
    networkMode === "invalid"
      ? "error"
      : convexConfigured && anyPaymentRail
        ? "ok"
        : "degraded";
  const httpStatus = status === "error" ? 503 : 200;

  logEvent(status === "error" ? "warn" : "info", "health.check", {
    requestId,
    status,
    networkMode,
    convexConfigured,
    mppConfigured,
    x402Configured,
  });

  return Response.json(
    {
      status,
      timestamp,
      networkMode,
      ...(modeError ? { error: modeError } : {}),
      checks: {
        convex: { configured: convexConfigured },
        mpp: {
          enabled: mppEnabled,
          configured: mppConfigured,
          ...(mppCaip2 ? { network: mppCaip2 } : {}),
        },
        x402: {
          enabled: x402Enabled,
          configured: x402Configured,
          ...(x402Caip2 ? { network: x402Caip2 } : {}),
        },
      },
    },
    {
      status: httpStatus,
      headers: {
        "Cache-Control": "no-store",
        [REQUEST_ID_HEADER]: requestId,
      },
    },
  );
}
