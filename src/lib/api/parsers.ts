import {
  parsePositiveBaseUnits,
  parseTokenAmount,
} from "../../../shared/domain/money";
import { MAX_CONVEX_INT64 } from "../../../shared/domain/networks";
import {
  MAX_CONTENT_MARKDOWN_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_REVIEW_REASON_LENGTH,
  MAX_SCOPE_LENGTH,
  MAX_SUMMARY_LENGTH,
  MAX_TAGS_COUNT,
  MAX_TAG_LENGTH,
  MAX_TITLE_LENGTH,
  normalizeTags,
} from "../../../shared/domain/strings";
import type { RfsStatus } from "../../../shared/domain/status";
import { HttpProblem } from "./http";

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

export type MarketplaceSortOption =
  | "recent"
  | "bounty"
  | "nearly_funded"
  | "popular";

// Keep valid maximum-length markdown representable even when JSON escaping
// expands every content character to a six-byte escape sequence.
export const MAX_JSON_BODY_BYTES = 2_000_000;

export const readJsonObject = async (request: Request) => {
  let value: unknown;
  try {
    const declaredLength = request.headers.get("content-length")?.trim();
    if (
      declaredLength &&
      /^\d+$/.test(declaredLength) &&
      Number(declaredLength) > MAX_JSON_BODY_BYTES
    ) {
      throw new HttpProblem("PAYLOAD_TOO_LARGE", "Request body is too large.", 413);
    }

    const reader = request.body?.getReader();
    if (!reader) {
      throw new SyntaxError("Missing request body.");
    }
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new HttpProblem(
          "PAYLOAD_TOO_LARGE",
          "Request body is too large.",
          413,
        );
      }
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof HttpProblem) throw error;
    throw new HttpProblem(
      "INVALID_JSON",
      "Request body must be valid JSON.",
      400,
    );
  }
  if (!isObject(value)) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      "Request body must be a JSON object.",
      400,
    );
  }
  return value;
};

const requiredString = (
  object: Record<string, unknown>,
  field: string,
  message = `${field} must be a string.`,
) => {
  const value = object[field];
  if (typeof value !== "string") {
    throw new HttpProblem("INVALID_ARGUMENT", message, 400);
  }
  return value;
};

const optionalString = (object: Record<string, unknown>, field: string) => {
  const value = object[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new HttpProblem("INVALID_ARGUMENT", `${field} must be a string.`, 400);
  }
  return value;
};

const optionalNonNegativeInteger = (
  object: Record<string, unknown>,
  field: string,
) => {
  const value = object[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      `${field} must be a non-negative safe integer.`,
      400,
    );
  }
  return value;
};

const requiredStringArray = (
  object: Record<string, unknown>,
  field: string,
) => {
  const value = object[field];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      `${field} must be an array of strings.`,
      400,
    );
  }
  return value;
};

const requiredPositiveBaseUnits = (
  object: Record<string, unknown>,
  field: string,
) => {
  const value = requiredString(
    object,
    field,
    `${field} must be a positive integer string.`,
  );
  const parsed = parsePositiveBaseUnits(value);
  if (parsed === null) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      `${field} must be a positive integer string.`,
      400,
    );
  }
  if (parsed > MAX_CONVEX_INT64) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      `${field} must fit within int64 base units.`,
      400,
    );
  }
  return parsed;
};

const enforceLength = (value: string, field: string, maxLength: number) => {
  if (value.length > maxLength + 1024 || value.trim().length > maxLength) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      `${field} must be at most ${maxLength} characters.`,
      400,
    );
  }
  return value;
};

const enforceTags = (tags: string[]) => {
  const normalized = normalizeTags(tags);
  if (normalized.length > MAX_TAGS_COUNT) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      `tags must contain at most ${MAX_TAGS_COUNT} entries.`,
      400,
    );
  }
  for (const tag of normalized) {
    if (tag.length > MAX_TAG_LENGTH) {
      throw new HttpProblem(
        "INVALID_ARGUMENT",
        `Each tag must be at most ${MAX_TAG_LENGTH} characters.`,
        400,
      );
    }
  }
  return normalized;
};

export const parseCreateRfsRequest = async (request: Request) => {
  const body = await readJsonObject(request);
  const claimLeaseMs = optionalNonNegativeInteger(body, "claimLeaseMs");
  const reviewWindowMs = optionalNonNegativeInteger(body, "reviewWindowMs");
  return {
    title: enforceLength(requiredString(body, "title"), "title", MAX_TITLE_LENGTH),
    description: enforceLength(
      requiredString(body, "description"),
      "description",
      MAX_DESCRIPTION_LENGTH,
    ),
    scope: enforceLength(requiredString(body, "scope"), "scope", MAX_SCOPE_LENGTH),
    tags: enforceTags(requiredStringArray(body, "tags")),
    fundingThresholdBaseUnits: requiredPositiveBaseUnits(
      body,
      "fundingThresholdBaseUnits",
    ),
    minimumContributionBaseUnits: requiredPositiveBaseUnits(
      body,
      "minimumContributionBaseUnits",
    ),
    ...(claimLeaseMs !== undefined ? { claimLeaseMs } : {}),
    ...(reviewWindowMs !== undefined ? { reviewWindowMs } : {}),
  };
};

export const parseSubmitSkillRequest = async (request: Request) => {
  const body = await readJsonObject(request);
  return {
    contentMarkdown: enforceLength(
      requiredString(body, "contentMarkdown"),
      "contentMarkdown",
      MAX_CONTENT_MARKDOWN_LENGTH,
    ),
    summary: enforceLength(
      requiredString(body, "summary"),
      "summary",
      MAX_SUMMARY_LENGTH,
    ),
    tags: enforceTags(requiredStringArray(body, "tags")),
    purchasePriceBaseUnits: requiredPositiveBaseUnits(
      body,
      "purchasePriceBaseUnits",
    ),
  };
};

export const parseReviewRequest = async (request: Request) => {
  const body = await readJsonObject(request);
  const decision = requiredString(
    body,
    "decision",
    'decision must be "approve" or "reject".',
  );
  if (decision !== "approve" && decision !== "reject") {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      'decision must be "approve" or "reject".',
      400,
    );
  }
  const rawReason = optionalString(body, "reason");
  const reason =
    rawReason !== undefined
      ? enforceLength(rawReason, "reason", MAX_REVIEW_REASON_LENGTH)
      : undefined;
  return {
    decision: decision as "approve" | "reject",
    ...(reason !== undefined ? { reason } : {}),
  };
};

export const parseFundRequest = async (request: Request) => {
  const body = await readJsonObject(request);
  const amount = requiredString(
    body,
    "amount",
    "amount must be a positive decimal string.",
  );
  const amountBaseUnits = parseTokenAmount(amount);
  if (amountBaseUnits === null || amountBaseUnits <= BigInt(0)) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      "amount must be a positive decimal string.",
      400,
    );
  }
  return { amount: amount.trim(), amountBaseUnits };
};

export const parseWalletRequest = async (request: Request) => {
  const body = await readJsonObject(request);
  return { walletAddress: requiredString(body, "walletAddress") };
};

export const readTagParams = (searchParams: URLSearchParams) => {
  const tags = enforceTags(
    searchParams.getAll("tags").flatMap((value) => value.split(",")),
  );
  return tags.length > 0 ? tags : undefined;
};

const readKind = (
  value: string | null,
): "request" | "skill" | undefined => {
  if (value === null) {
    return undefined;
  }
  if (value === "request" || value === "skill") {
    return value;
  }
  throw new HttpProblem("INVALID_KIND", "kind filter is invalid.", 400);
};

const readStatus = (
  value: string | null,
): Exclude<RfsStatus, "cancelled"> | undefined => {
  if (value === null) {
    return undefined;
  }
  if (
    value === "open" ||
    value === "funded" ||
    value === "in_review" ||
    value === "published"
  ) {
    return value;
  }
  throw new HttpProblem("INVALID_STATUS", "status filter is invalid.", 400);
};

const readSort = (value: string | null): MarketplaceSortOption | undefined => {
  if (value === null) {
    return undefined;
  }
  if (
    value === "recent" ||
    value === "bounty" ||
    value === "nearly_funded" ||
    value === "popular"
  ) {
    return value;
  }
  throw new HttpProblem("INVALID_SORT", "sort parameter is invalid.", 400);
};

export const parseMarketplaceQuery = (url: string) => {
  const searchParams = new URL(url).searchParams;
  const rawLimit = searchParams.get("limit");
  let limit: number | undefined;
  if (rawLimit !== null) {
    if (!/^[1-9]\d?$/.test(rawLimit)) {
      throw new HttpProblem(
        "INVALID_PAGINATION",
        "limit must be an integer from 1 to 50.",
        400,
      );
    }
    limit = Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
      throw new HttpProblem(
        "INVALID_PAGINATION",
        "limit must be an integer from 1 to 50.",
        400,
      );
    }
  }
  const q = searchParams.get("q") ?? undefined;
  if (q !== undefined && q.length > 200) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      "q must be at most 200 characters.",
      400,
    );
  }
  const authorId = searchParams.get("authorId") ?? undefined;
  if (authorId !== undefined && authorId.length > 256) {
    throw new HttpProblem(
      "INVALID_ARGUMENT",
      "authorId must be at most 256 characters.",
      400,
    );
  }
  const cursor = searchParams.get("cursor") ?? undefined;
  if (cursor !== undefined && cursor.length > 128) {
    throw new HttpProblem("INVALID_CURSOR", "cursor is invalid.", 400);
  }
  const kind = readKind(searchParams.get("kind"));

  return {
    status: readStatus(searchParams.get("status")),
    q,
    authorId,
    tags: readTagParams(searchParams),
    ...(kind ? { kind } : {}),
    sort: readSort(searchParams.get("sort")),
    cursor,
    limit,
  };
};

export const requireIdempotencyKey = (headers: Headers) => {
  const value = headers.get("Idempotency-Key")?.trim();
  if (!value) {
    throw new HttpProblem(
      "INVALID_IDEMPOTENCY_KEY",
      "Idempotency-Key is required.",
      400,
    );
  }
  return value;
};
