# BookMyZone customer web

Standalone customer-facing app (Vite + React 19 + TypeScript + Tailwind 4). Customer role only: sign up / log in with mobile OTP (MSG91 via the backend), browse venues, book sessions, see upcoming/current/past bookings, loyalty and memberships.

It talks only to the backend's `/api/v1/customer` routes with a bearer token (stored in localStorage).

```
cd customer-web
npm install
npm run dev        # http://localhost:5174, proxies /api to VITE_API_BASE (default http://localhost:3001)
npm run typecheck
npm run build
```

- Dev: with no MSG91 key the backend returns `devCode` and the app auto-fills it.
- Production: serve `dist/` behind the same origin as the API, or set `VITE_API_URL` at build time and add the app origin to the backend's `CUSTOMER_APP_ORIGINS`.
- Payments are manual UPI: a booking is held until the venue confirms the transfer.
