# Frontend implementation progress

| Feature | Status | Notes |
|---|---|---|
| FEAT-001 Foundation | done | Tokens, theme, icons, shared UI, API client plus mock, auth, shell, all 28 route files, unit and e2e smoke tests |
| FEAT-002..006 Screens | pending | Owned per `src/features/<domain>` |

Verification at FEAT-001: lint, typecheck, vitest, next build, Playwright (22 tests including axe in both themes) passed.
Continuation: build the screens in `src/features/*` replacing the ScreenFrame fallback; keep shared APIs stable (see frontend/README.md).
