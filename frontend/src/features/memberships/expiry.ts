import type { CustomerMembership } from "@/lib/api/schemas";

/** Terms that end today and are still running. Uses the server flag, so the venue timezone decides. */
export const isExpiringToday = (m: Pick<CustomerMembership, "expiringToday" | "status">): boolean => m.expiringToday === true && m.status === "active";

export const expiringToday = <T extends Pick<CustomerMembership, "expiringToday" | "status">>(items: T[]): T[] => items.filter(isExpiringToday);

/** Terms waiting for the admin to confirm the UPI payment with a UTR. */
export const awaitingUtr = (m: Pick<CustomerMembership, "status">): boolean => m.status === "pending_payment" || m.status === "pending_confirmation";

/** The consent UI only exists while the server says autopay is on for the venue. */
export const autopayVisible = (items: Pick<CustomerMembership, "autopayEnabled">[]): boolean => items.some((m) => m.autopayEnabled === true);
