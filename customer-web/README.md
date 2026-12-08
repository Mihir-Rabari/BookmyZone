# BookMyZone customer web

Standalone customer-facing app (Vite + React 19 + TypeScript + Tailwind 4). Customer role only: sign up / log in with mobile OTP (ConnectOTP via the backend), browse venues, book sessions, see upcoming/current/past bookings, loyalty and memberships.

It talks only to the backend's `/api/v1/customer` routes with a bearer token (stored in localStorage).

```
cd customer-web
npm install
npm run dev        # http://localhost:5174, proxies /api to VITE_API_BASE (default http://localhost:3001)
npm run typecheck
npm run build
```

- Dev: start the backend with `CUSTOMER_OTP_DEV_ECHO=true` (never honoured in production). With no `CONNECTOTP_SECRET_KEY`, or an `sk_test_` key, it then returns `devCode` and the app fills it in. Without the flag and without a live key, sending the OTP answers 503.
- Production: serve `dist/` behind the same origin as the API, or set `VITE_API_URL` at build time and add the app origin to the backend's `CUSTOMER_APP_ORIGINS`.
- Payments are manual UPI: a booking is held until the venue confirms the transfer.
