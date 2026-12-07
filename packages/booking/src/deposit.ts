// Deposits (ADR-0005 rule 4). Pure, so the API's amount and the web's preview are the same.

/**
 * What a guest pays online: `percent` of the price, rounded up to the minor unit. Fees paid on
 * the day are not part of the price. Null when the service takes no deposit, or the price is 0.
 * Integer arithmetic only: prices are at most 10^9 minor units, so the product stays exact.
 */
export function depositFor(priceAmount: number, percent: number | null): number | null {
  if (percent === null || priceAmount <= 0) return null;
  return Math.floor((priceAmount * percent + 99) / 100);
}
