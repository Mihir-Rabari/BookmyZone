# Acceptance matrix
Original functional-requirements-v1.md section 18 is normative: execute BK-01..07, AC-01..04, GM-01..02, PR-01..05, SU-01..02, SH-01..13, LY-01..06, CF-01..05, AU-01..02. SH-10/AU-02 assert no customer route/authorization; no positive customer self-service. Amend SU-02 to release and attention; PR-04 reserved duration, no overtime. Additional scenarios below; each Given/When/Then is required, fixture isolated, record API/DB/UI evidence as applicable.
| ID | Given / when | Then |
|---|---|---|
| B01 | 20 simultaneous same station interval | one allocation, 19 conflicts, no duplicate payment |
| B02 | 20 distinct feasible bookings | all succeed |
| B03 | stock N, competing overlapping requests | <=N, maintenance deducted throughout |
| B04 | Redis down, competing requests | no overlap, safe degradation |
| B05 | zero grace, deadline passes | release + attention, no auto no-show |
| B06 | late arrival within grace, full interval free | full duration, original quote, shift count unchanged |
| B07 | next slot occupied | no shortening/overwrite, attention resolution |
| B08 | missed admin check-in correction | audited actual time, revalidate resources |
| B09 | released booking shifted | same UID, unique shift UID, one allowance |
| B10 | tariff changed then shift | original quote unchanged |
| B11 | 67 actual/60 reserved | no overtime charge, earn eligible 60 only |
| B12 | extra play requested | new available booking |
| P01 | 10min hold expires vs capture | serialized, reconcile/refund if unavailable |
| P02 | invalid signature/amount or replay | reject/no duplicate credit |
| P03 | fixed or percent cancellation | configured fee, refund capped, ledger correct |
| P04 | paid no-show | forfeiture only on explicit admin confirmation |
| P05 | duplicate refund requests | one provider intent, no over-refund |
| M01 | create customer | one free non-expiring default plan |
| M02 | compound exclusive game rule | only exact eligible membership/context allowed |
| M03 | multiple stackable/nonstackable plans | deterministic configured benefits, no negative total |
| M04 | membership expires mid-slot | deny including shift/adjustment |
| M05 | version changed after booking | quote/history preserved |
| M06 | autopay no consent/revoked | no charge |
| L01 | reserve then complete | consume once; earn paid reserved minutes only |
| L02 | reward booking no-show | reserved reward forfeited |
| L03 | cancel/hold expiry | release valid reservation, no expired revival |
| L04 | cheaper reward expensive station | allowed subject to access and coverage |
| L05 | premium game/accessory coverage toggled | correct line coverage, no access bypass |
| L06 | simultaneous redemption | no negative balance/double spend |
| O01 | closed weekday/overnight/holiday | correct availability/business date |
| O02 | stock reduction/maintenance conflicts | reject or explicit resolution |
| O03 | archive/restore | history intact, restore validates |
| O04 | calendar range/filter | consistent events across day/week/month/custom/Kanban/Gantt |
| O05 | daily closing and correction | reconciled cash, audit, no double count |
| O06 | CSV/XLSX export | scoped filters, formula-safe, correct totals |
| O07 | daily report retry | one logical report revision, correct business day |
| O08 | daily S3 backup/restore | verified checksum, isolated restore integrity, alert on failure |
| S01 | production admin without MFA | privileged access denied |
| S02 | cross-tenant IDs/export/cache | no disclosure or mutation |
| S03 | CSRF/injection/rate abuse | rejected safely |
| U01 | change shared token/component | all consuming screens/themes update |
| U02 | light/dark/system and keyboard | consistent workflows, accessible focus/contrast |
Release requires traceability to original and amended requirements, unit/integration/e2e/acceptance evidence, security scans, migration/build and restore smoke. No tests executed by docs commit.
