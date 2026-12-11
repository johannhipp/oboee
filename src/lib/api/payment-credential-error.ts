export class PaymentCredentialError extends Error {
  readonly code = "INVALID_CHALLENGE";

  constructor(message: string) {
    super(message);
    this.name = "PaymentCredentialError";
  }
}
