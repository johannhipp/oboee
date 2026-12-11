import "server-only";

import {
  DEFAULT_RECEIPT_TOKEN_TTL_MS,
  type ReceiptTokenPayload,
  createReceiptAccessToken as createToken,
  verifyReceiptAccessToken as verifyToken,
} from "../../../shared/domain/receiptToken";
import { readServerCommandSecret } from "../env/server";

export { DEFAULT_RECEIPT_TOKEN_TTL_MS, type ReceiptTokenPayload };

export const createReceiptAccessToken = (input: {
  skillId: string;
  purchaseId: string;
  receiptReference: string;
  network: string;
  iat?: number;
  ttlMs?: number;
}) => createToken(input, readServerCommandSecret());

export const verifyReceiptAccessToken = (
  token: string,
  expectedSkillId: string,
  now?: number,
) => verifyToken(token, expectedSkillId, readServerCommandSecret(), now);
