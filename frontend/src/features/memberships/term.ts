import { formatInstant } from "@/lib/formatting";
import type { CustomerMembership } from "@/lib/api/schemas";

/** "start to end" or "start, no end date". */
export function formatTerm(m: Pick<CustomerMembership, "startAt" | "endAt">, timeZone: string): string {
  const start = formatInstant(m.startAt, timeZone, { dateStyle: "medium" });
  return m.endAt ? `${start} to ${formatInstant(m.endAt, timeZone, { dateStyle: "medium" })}` : `${start}, no end date`;
}

/** Included and redeemed minutes are not in the published membership DTOs; usage columns show only when a row has them. */
export const hasUsage = (rows: readonly CustomerMembership[]) => rows.some((m) => m.includedMinutes !== undefined && m.redeemedMinutes !== undefined);
