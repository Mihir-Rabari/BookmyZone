import type { Quote } from "@/lib/api/schemas";

/** U-6 and U-7 wording. The server applies the rules; the UI explains the preview it receives. */
export const REWARD_RULES = [
  "Earliest-expiring reward minutes are redeemed first.",
  "Reward minutes are applied proportionally across the configured eligible lines, after membership benefits.",
  "Premium access restrictions still apply: reward minutes cannot unlock a premium station or game the customer may not use.",
] as const;

export const TARIFF_NOTE = "The full reserved duration is priced at the configured tariff. Nothing is rounded or prorated.";

export interface RewardPreview {
  /** Reward minutes the server applied to the whole quote. */
  rewardMinutes: number;
  /** Lines the server applied reward minutes to, with the minutes per line. */
  appliedLines: { label: string; rewardMinutes: number }[];
  /** Lines the server left without reward minutes. */
  unaffectedLines: string[];
  includedMinutes: number;
}

/** Reads the server's reward and included minutes off the quote. No pricing is recalculated. */
export function rewardPreview(quote: Pick<Quote, "lines" | "includedMinutes">): RewardPreview {
  const appliedLines = quote.lines.filter((l) => (l.rewardMinutes ?? 0) > 0).map((l) => ({ label: l.label, rewardMinutes: l.rewardMinutes ?? 0 }));
  return {
    rewardMinutes: appliedLines.reduce((a, l) => a + l.rewardMinutes, 0),
    appliedLines,
    unaffectedLines: quote.lines.filter((l) => !((l.rewardMinutes ?? 0) > 0)).map((l) => l.label),
    includedMinutes: quote.includedMinutes ?? 0,
  };
}

/** Reward minutes typed by the admin: blank means none. Whole positive minutes only; the server checks the balance. */
export function parseRewardMinutes(input: string): { minutes?: number; error?: string } {
  const t = input.trim();
  if (t === "") return {};
  if (!/^\d+$/.test(t) || Number(t) < 1) return { error: "Use whole minutes, at least 1" };
  return { minutes: Number(t) };
}
