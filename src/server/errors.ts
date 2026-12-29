/** An error whose message is safe and useful to show to the user. */
export class UserError extends Error {
  constructor(message: string, public readonly code = "USER_ERROR", public readonly details?: unknown) {
    super(message);
  }
}

export class NotAllowedError extends UserError {
  constructor(message = "You do not have permission to do this.") {
    super(message, "NOT_ALLOWED");
  }
}

/** Raised when a bill is saved but stock ran out meanwhile (FR-CTR-03). */
export class ShortStockError extends UserError {
  constructor(public readonly items: { medicine: string; requested: string; available: string }[]) {
    super(
      "Not enough stock: " + items.map((i) => `${i.medicine} (needed ${i.requested}, only ${i.available} left)`).join("; "),
      "SHORT_STOCK",
      items,
    );
  }
}

export function messageOf(err: unknown): string {
  if (err instanceof UserError) return err.message;
  if (err instanceof Error && /Batch_quantity_non_negative/.test(err.message)) {
    return "Stock changed while saving. Please try again.";
  }
  console.error(err);
  return "Something went wrong. Nothing was saved. Please try again.";
}
