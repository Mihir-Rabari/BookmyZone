# Traceability: customers, memberships, loyalty (FEAT-003)

| Requirement (source) | Code | Tests |
|---|---|---|
| Customer list, search, status filter, cursor pagination, URL filters (screen-specifications: Customers) | `src/features/customers/CustomersListScreen.tsx`, `use-cursor-pages.ts` | `e2e/customers-memberships.spec.ts` "list, validation, create..." |
| Create and edit customer with local and server validation (screen-specifications: forms validate locally and server-side) | `customers/CustomerFormDialog.tsx`, `customer-form.ts` | `customers/customer-form.test.ts`, e2e customers |
| Stable customer UID, default free plan, spend, contact (Customers) | `customers/CustomerProfileScreen.tsx` | e2e customers |
| Additional memberships, included/redeemed/remaining hours (Customers, user-workflows: Membership) | `customers/CustomerProfileScreen.tsx` (MembershipsSection), `customers/AddMembershipDialog.tsx` | e2e "adds a membership from the profile" |
| Reward balance, loyalty progress, ledger (Customers, Loyalty) | `customers/RewardsPanel.tsx`, `customers/hooks.ts` | e2e customers, e2e loyalty |
| Booking history (Customers) | `customers/CustomerProfileScreen.tsx` (HistorySection) | e2e customers |
| Archive and restore with confirmation, never hard delete (screen-specifications footer) | `CustomerProfileScreen.tsx`, `MembershipsListScreen.tsx`, `LoyaltyScreen.tsx` | e2e customers, "archives and restores a plan" |
| Plan list, versioned plan terms, price, validity, no unlimited or freezing plans (membership-rule-engine, final-business-policies) | `memberships/MembershipsListScreen.tsx`, `plan-form.ts` (validity 1 to 3650) | `memberships/plan-form.test.ts` |
| Compound rule builder: station/type, exact player count, game/accessory, inclusions and exclusions (membership-rule-engine predicates) | `memberships/PlanBuilder.tsx`, `MultiCheck.tsx`, `plan-form.ts` | `plan-form.test.ts`, `PlanBuilder.test.tsx`, e2e "builds a compound rule plan" |
| Benefit effects: included minutes, fixed and percentage discount, special tariff, paid N earns M, repeatable, accumulation and expiry days | `plan-form.ts`, `PlanBuilder.tsx` | `plan-form.test.ts` |
| Permitted days and times, exclusive premium access, renewal | `PlanBuilder.tsx`, `plan-form.ts` | `plan-form.test.ts` |
| Payload validated by Zod and the API schema (`membershipRuleSchema`) | `plan-form.ts` `planFormSchema`, `toPlanPayload`, `src/lib/api/schemas.ts` | `plan-form.test.ts` |
| Preview returns eligibility, explanation, applied and rejected rule reasons from the API | `memberships/PlanPreview.tsx`, `api.memberships.previewPlan` | `PlanBuilder.test.tsx`, e2e builds a compound rule plan |
| Stackable toggle and priority shown as pending policy, not hardcoded (D-010) | `components/feedback/pending-policy-notice.tsx`, `PlanBuilder.tsx`, `LoyaltyScreen.tsx` | `PlanBuilder.test.tsx`, e2e |
| Autopay consent display, explicit grant and revoke (user-workflows: Membership) | `memberships/ConsentPanel.tsx`, `MembershipDetailScreen.tsx` | `memberships/ConsentPanel.test.tsx`, e2e consent |
| Renew and cancel renewal | `MembershipDetailScreen.tsx`, `memberships/hooks.ts` | e2e consent |
| Loyalty program builder, window and expiry days, thresholds, reward coverage by game and accessory | `loyalty/LoyaltyScreen.tsx`, `loyalty/program-form.ts` | `loyalty/program-form.test.ts`, e2e loyalty |
| Accessibility, both themes, responsive widths | all screens | e2e axe (light and dark, builder sheet), viewport overflow at 1440, 820, 390 |

## API additions (hand typed, PROVISIONAL until the OpenAPI document is published)

* `membershipPlanSchema`: `renewable`, `rules[]` (`membershipRuleSchema`).
* `loyaltyProgramSchema`: `rewardGameIds`, `rewardAccessoryIds`.
* `planPreviewSchema`: `rejectedRules[]`.
* Plan create and update bodies send `priceMinor` as a digit string.

## Known gaps

* Paid hours per customer have no API field, so only included, redeemed and reward hours are shown.
* Plan edit uses PATCH with `expectedVersion`; true plan version history needs a backend endpoint.
