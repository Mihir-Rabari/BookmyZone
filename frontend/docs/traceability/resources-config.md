# Traceability: resources and configuration (FEAT-004)

Spec source: `docs/frontend/screen-specifications.md`, `docs/frontend/user-workflows.md`, backend `api-contracts.md` and `final-business-policies.md`.

| Requirement | Code | Tests |
|---|---|---|
| Stations CRUD, capacity, type link, archive and restore with conflict preview | `features/stations/StationsScreen.tsx`, `features/resource-kit/ResourceCrudScreen.tsx` | `resource-kit/resources-config.test.tsx` (Stations), `e2e/resources-config.spec.ts` |
| Station types, archive blocked while active stations use them | `features/station-types/StationTypesScreen.tsx` | unit (Station types), e2e |
| Games with station type compatibility | `features/games/GamesScreen.tsx` | e2e (games) |
| Accessories, invalid stock reduction prevented against allocated bookings | `features/accessories/AccessoriesScreen.tsx` | unit (Accessories), e2e |
| Inventory: categories, serial, warranty, condition, stock total/allocated/maintenance/available by interval | `features/inventory/InventoryScreen.tsx`, `inventory/stock.ts` | `inventory/stock.test.ts`, e2e |
| Maintenance with booking conflict preview | `features/maintenance/MaintenanceScreen.tsx`, `maintenance/conflicts.ts` | `inventory/stock.test.ts`, e2e |
| Pricing: versioned tariffs, monotonic validation, quote preview | `features/pricing/model.ts`, `PricingScreen.tsx` | `pricing/model.test.ts`, unit, e2e |
| Working hours: per day, overnight, holidays, closures, impact preview | `features/working-hours/model.ts`, `WorkingHoursScreen.tsx` | `working-hours/model.test.ts`, e2e |
| Settings: grace incl. zero, grid, durations, horizon, hold, fee fixed or percent, theme, MFA state, job and backup status | `features/settings/model.ts`, `SettingsScreen.tsx` | `settings/model.test.ts`, unit, e2e |
| Publish with expectedVersion, explicit resolution, version conflict handling, version history | `features/config-kit/ConfigPublishPanel.tsx` | unit (Pricing), e2e |
| Data driven forms (no PC or PS5 specifics) | `features/resource-kit/fields.ts`, `ResourceForm.tsx` | `resource-kit/fields.test.ts` |

## Notes and gaps

* `GET /:kind/versions` (history) is not in api-contracts.md. Added to `ApiClient.config.versions` and the mock as PROVISIONAL.
* Resolution options (`keep-existing`, `flag-for-attention`) are provisional; shown with a "pending policy decision" note.
* Cancellation deadline and partial-payment fee basis are review items in the policy doc and are not configurable.
* Grid, durations and horizon are never defaulted. Blank means not configured.
* Inventory: the contract links accessories to bookings and assets to maintenance only, so other cells read "Not tracked".
* MFA enrollment is not built (DECISIONS D-007); Settings shows verification state only.
* Money inputs assume 2 minor-unit digits (same as `formatMoney`).
