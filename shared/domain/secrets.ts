export const MIN_SECRET_LENGTH = 32;
export const MIN_DISTINCT_SECRET_CHARS = 8;

export const isStrongSecret = (
  value: string | undefined,
): value is string => {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  return (
    trimmed.length >= MIN_SECRET_LENGTH &&
    new Set(trimmed.toLowerCase()).size >= MIN_DISTINCT_SECRET_CHARS
  );
};
