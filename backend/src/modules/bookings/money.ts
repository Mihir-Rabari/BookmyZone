/** Money as the API renders it: minor units as a string plus the currency. Kept apart from the services so they do not import each other. */
export const moneyOut = (amountMinor: number, currency: string) => ({ amountMinor: String(amountMinor), currency });
