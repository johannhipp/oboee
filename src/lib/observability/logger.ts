export const REQUEST_ID_HEADER = "X-Request-Id" as const;

const VALID_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{4,64}$/;
const SENSITIVE_KEY_PATTERN =
  /secret|token|key|password|authorization|cookie|signature|payment-signature|x-payment|private|binding|credential|bearer|jwt|session|passphrase|mnemonic|seed/i;
const CREDENTIAL_VALUE_PATTERN =
  /\b(Bearer|Payment)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const MAX_STRING_LENGTH = 512;
const MAX_REDACTION_DEPTH = 5;

export type LogLevel = "info" | "warn" | "error";

export const getOrCreateRequestId = (request: Request): string => {
  const incoming =
    request.headers.get(REQUEST_ID_HEADER)?.trim() ||
    request.headers.get("cf-ray")?.trim();
  if (incoming && VALID_REQUEST_ID_PATTERN.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
};

export const withRequestId = (response: Response, requestId: string): Response => {
  const headers = new Headers(response.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

const sanitizeLogString = (value: string) => {
  const scrubbed = value.replace(
    CREDENTIAL_VALUE_PATTERN,
    (_match, scheme: string) => `${scheme} [REDACTED]`,
  );
  return scrubbed.length > MAX_STRING_LENGTH
    ? `${scrubbed.slice(0, MAX_STRING_LENGTH)}...[truncated]`
    : scrubbed;
};

export const redactLogFields = (value: unknown, depth = 0): unknown => {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "string") {
    return sanitizeLogString(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeLogString(value.message),
    };
  }
  if (depth >= MAX_REDACTION_DEPTH) {
    return "[MaxDepth]";
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactLogFields(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactLogFields(entry, depth + 1);
      }
    }
    return out;
  }
  return String(value);
};

export const logEvent = (
  level: LogLevel,
  event: string,
  fields?: Record<string, unknown>,
) => {
  const safeFields =
    fields && typeof fields === "object"
      ? (redactLogFields(fields) as Record<string, unknown>)
      : {};
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: "oboe",
    event,
    ...safeFields,
  });

  if (level === "error") {
    console.error(payload);
  } else if (level === "warn") {
    console.warn(payload);
  } else {
    console.info(payload);
  }
};
