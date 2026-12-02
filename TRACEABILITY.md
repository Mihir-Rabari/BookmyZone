# Traceability

Specification requirement to code to test. Backend IDs (BK/AC/GM/PR/SU/SH/LY/CF/AU, B/P/M/L/O/S/U) are added per screen feature as they are built.

| ID | Requirement | Code | Test | Status |
|---|---|---|---|---|
| F01 | login/MFA/reset/logout/session expiry | frontend/src/features/auth, (admin)/layout.tsx | e2e/smoke.spec.ts authentication | foundation done |
| F02 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F03 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F04 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F05 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F06 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F07 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F08 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F09 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F10 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F11 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F12 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F13 | see docs/frontend/acceptance-tests.md | pending in screen features | pending | pending |
| F14 | token/component propagation, both themes | frontend/src/design-system, src/styles | tokens.test.ts, theme.test.tsx, e2e theme | foundation done |
| F15 | keyboard/contrast/responsive/states | frontend/src/components/ui | e2e accessibility and responsive | foundation done |
| F16 | tenant isolation and cache clear | frontend/src/lib/auth/session.tsx, query/keys.ts | lib.test.ts query keys | foundation done |

| Spec item | Code | Test |
|---|---|---|
| Routes (routes-and-navigation.md) | src/lib/routes.ts, src/app/(admin) | lib.test.ts routes, e2e navigation |
| Error mapping (error-catalog.md) | src/lib/api/error-messages.ts | errors.test.ts |
| Idempotency and expectedVersion | src/lib/api/idempotency.ts, query/hooks.ts | idempotency.test.ts, mock.test.ts |
| Money minor units | src/lib/formatting | lib.test.ts |
| Status mapping | src/design-system/patterns/status.ts | status-badge.test.tsx |
| Mock never in production | next.config.ts, src/lib/api/index.ts | build refusal verified manually |
