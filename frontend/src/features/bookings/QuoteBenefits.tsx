import { formatMoney } from "@/lib/formatting";
import { formatDuration } from "@/lib/formatting";
import { REWARD_RULES, TARIFF_NOTE, rewardPreview } from "@/features/loyalty/reward-rules";
import type { Quote } from "@/lib/api/schemas";

/** Server-computed reward and included minutes on a quote, with the rules that produced them. */
export function QuoteBenefits({ quote, rewardRequested }: { quote: Quote; rewardRequested: boolean }) {
  const p = rewardPreview(quote);
  return (
    <div className="flex flex-col gap-1 rounded-md border p-3 text-sm" data-testid="quote-benefits" aria-label="Reward and included minutes">
      <p className="text-xs text-foreground-muted">{TARIFF_NOTE}</p>
      {p.includedMinutes > 0 ? <p>Included membership minutes applied: <strong>{formatDuration(p.includedMinutes)}</strong>. They are reserved when the booking is made.</p> : null}
      {p.rewardMinutes > 0 ? (
        <>
          <p>Reward minutes applied: <strong>{formatDuration(p.rewardMinutes)}</strong></p>
          <ul className="list-disc pl-5">
            {quote.lines
              .filter((l) => (l.rewardMinutes ?? 0) > 0)
              .map((l) => (
                <li key={l.label}>
                  {l.label}: {formatDuration(l.rewardMinutes ?? 0)} of reward minutes{l.discount ? `, ${formatMoney(l.discount)} off` : ""}
                  {l.paidMinutes !== undefined ? `, ${formatDuration(l.paidMinutes)} paid` : ""}
                </li>
              ))}
          </ul>
          {p.unaffectedLines.length ? <p className="text-xs text-foreground-muted">No reward minutes on: {p.unaffectedLines.join(", ")}.</p> : null}
        </>
      ) : rewardRequested ? (
        <p role="status">The server applied no reward minutes to this quote. The customer may not have any that are eligible for this booking.</p>
      ) : null}
      <ul className="list-disc pl-5 text-xs text-foreground-muted" aria-label="Reward rules">
        {REWARD_RULES.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
    </div>
  );
}
