const EVM_ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
export const ZERO_EVM_ADDRESS =
  "0x0000000000000000000000000000000000000000";

export const MAX_TITLE_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 4_000;
export const MAX_SCOPE_LENGTH = 8_000;
export const MAX_TAGS_COUNT = 12;
export const MAX_TAG_LENGTH = 40;
export const MAX_SUMMARY_LENGTH = 1_000;
export const MAX_CONTENT_MARKDOWN_LENGTH = 200_000;
export const MAX_REVIEW_REASON_LENGTH = 2_000;

export const normalizeTags = (tags: readonly string[]) =>
  Array.from(
    new Set(
      tags
        .map((tag) => tag.trim().toLowerCase())
        .filter((tag) => tag.length > 0),
    ),
  );

export const normalizeEvmAddress = (rawValue: string): `0x${string}` | null => {
  const value = rawValue.trim();
  if (!EVM_ADDRESS_PATTERN.test(value)) {
    return null;
  }
  const normalized = value.toLowerCase() as `0x${string}`;
  return normalized === ZERO_EVM_ADDRESS ? null : normalized;
};
