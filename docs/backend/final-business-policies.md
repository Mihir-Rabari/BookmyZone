# Final business policies — 2026-12-02
Authoritative over earlier drafts. Admin-only scope and all prior confirmed requirements remain. User approved all ten decisions below.
1. Membership stacking configurable per membership; access restrictions always enforced independently.
2. Cancellation fee supports fixed minor-unit amount or percentage; no-show forfeits payment.
3. Reserve reward at booking; consume on completed gameplay.
4. Late check-in full-duration adjustment does not consume manual shift allowance.
5. Earn on eligible paid reserved duration only after completion.
6. Reward coverage configurable per game/accessory; premium access still requires eligible membership.
7. Confirmed no-show forfeits reserved reward hours.
8. Preserve historical quotes; version membership rules and configurations.
9. Membership must cover entire reserved gameplay period, including shifted/adjusted interval.
10. Mandatory MFA for production admins.
## Simulator verification
Inspected shiftBooking in BookMyZone Simulator v3.html: successful shift appends unique shift event and changes start/s/e only; does not recalculate price or duration. Preserve original quote and duration on shift, revalidate access and reward eligibility; reject if ineligible, offer admin refund/resolution rather than silent repricing. Original simulator has no complete membership/payment model; these are new requirements.
## Proposed deterministic implementation defaults (review before release)
Stacking: plan version has stackable flag and priority; benefits from different plans combine only if all participating plans permit it; choose best eligible nonstacking alternative by lowest payable amount, tie by priority then stable rule ID. Explicit exclusive access deny overrides general grants; resource-specific allowed plan set is mandatory. No duplicate earning of same paid minutes within same program. Independent programs may each earn when eligible. Cap discounts at applicable charge, no negative totals; apply fixed discounts before percentage discounts, round once per line to minor units, preserve evaluation trace. No arbitrary executable rule code.
Cancellation: choose fixed OR percentage per policy (not both cumulatively), percentage basis captured booking amount, cap fee at captured amount, subtract previous refunds, round half-up; no-show no refund except explicitly authorized correction. Release reserved reward on cancellation if still valid; expired grants do not revive. No-show forfeiture is separate ledger event. Hold reward reservation atomically with pending checkout and release on expiry. Reserve valid reward covering full gameplay interval; completion after expiry consumes existing reservation, not a new redemption. Shift/adjustment revalidates entire interval. Paid minutes exclude redeemed/included minutes; mixed payment allocation must be explicit in quote. No additional earning for unpaid overrun.
Show-up deadline proposed min(start+grace,end); zero grace permits check-in at start only, expiry worker and check-in serialized; late correction requires audit and availability. Pending payment hold expires at min(created+10min,start); no customer checkout in v1. Cash walk-in immediate. Proposed admin refund override requires MFA step-up and reason; cancellation deadline, exact fee basis for partially paid bookings, provider mandate eligibility and active hold limits remain review items. Do not silently implement unapproved policy as confirmed.
