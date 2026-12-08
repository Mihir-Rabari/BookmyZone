/** The venue's UPI details shown at checkout. Override per deployment with VITE_UPI_ID / VITE_UPI_NAME / VITE_UPI_PHONE. */
const env = import.meta.env as Record<string, string | undefined>;
export const UPI = {
  id: env.VITE_UPI_ID ?? '8347572204@okbizaxis',
  name: env.VITE_UPI_NAME ?? 'VIRTUAL PLAYSTATION',
  phone: env.VITE_UPI_PHONE ?? '+91 83475 72204',
};

/** A upi:// link that opens the customer's UPI app with payee and amount filled in (amount in paise). */
export const upiLink = (amountMinor: string | number, note: string) =>
  `upi://pay?pa=${encodeURIComponent(UPI.id)}&pn=${encodeURIComponent(UPI.name)}&am=${(Number(amountMinor) / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(note)}`;
