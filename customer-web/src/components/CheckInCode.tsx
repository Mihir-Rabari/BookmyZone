/** The 6 digit code the customer tells staff at check in. Only shown while the booking is confirmed. */
export function CheckInCode({ code }: { code: string }) {
  return (
    <div className="rounded-2xl border border-brand/30 bg-brand-soft p-4 text-center" data-testid="checkin-code">
      <p className="text-xs font-bold uppercase tracking-wide text-brand-dark">Your check-in code</p>
      <p className="mt-1 text-4xl font-bold tracking-[0.3em] text-brand-dark tabular-nums">{code}</p>
      <p className="mt-1 text-xs text-slate-600">Tell this to the staff when you arrive. Do not share it with anyone else.</p>
    </div>
  );
}
