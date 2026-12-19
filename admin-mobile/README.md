# BookMyZone Fast (React Native / Expo)

Phone-first React Native (Expo + Expo Router + TypeScript) admin app for the `/fast` console. Uses the **exact same NestJS + Better Auth backend, API contracts, wire adapter, and business rules** as `frontend/src/app/fast/*`.

## Features (100% parity with `/fast`)

- **Auth & Security**: Email/password sign-in, mandatory TOTP 2FA verification & enrollment (in-app QR matrix + copyable setup key + backup codes), forced temporary password change, global TOTP step-up verification modal, encrypted cookie jar (`expo-secure-store`), and `Origin` header support for backend CSRF protection.
- **Home (Live Floor)**: Walk-in & Bar order quick CTAs, Live / Free / Attention counters, server-clock-synced station cards (countdown, amber ≤10m, red ≤5m/overrun, arrival grace timer, idle gap timer), one-tap `QuickStart`, and all session actions (`Complete`, `Extend`, `End early`, `Change game`, `Add bar order`, `Mark collected`, `Correct arrival`).
- **Bookings**: Day navigator (Prev / Today / Next), `To do` / `All` toggle, booking cards with state badges, `QuickStart`, permitted actions, and full **Booking Detail** screen (live clock, bar tab, payment summary, quote lines, payments, time details).
- **Attention**: Open attention cases with kind-specific actions (`Confirm UTR`, `Confirm payment`, `Mark collected`, `Resolve` with all 5 actions: correct check-in, shift search, wait, cancel & refund preview, no-show).
- **Bar**: Auto-refreshing open orders queue (15s poll), `Serve` / `Cancel order`, `New order` modal with live session selector and stock-capped quantity steppers, and `Settle bar tab` modal.
- **New Booking Wizard (Full Screen)**: 2-step flow (Customer search + inline create customer → Duration, Venue-timezone start picker, free Stations/Bundles/Accessory entries, Games + Other, Players, Accessories, live server quote + benefits, Cash/UPI + UTR, Rewards & part payment, Customer dues, auto-check-in for walk-ins, and pending-UPI confirmation view).
- **In-App Server Settings**: Tap **Server connection** on the Login screen (or the server icon in the top bar) to switch between Android Emulator (`10.0.2.2:3001`), Localhost (`localhost:3001`), or your LAN/production URL and test `/health/live`.

## Setup

```bash
cd admin-mobile
npm install
cp .env.example .env
```

Start the existing backend from `../backend`:

```bash
cd ../backend
npm run start:dev
```

Run the mobile app:

```bash
cd ../admin-mobile
npx expo start
```

### Physical Phone Tips

1. Set `API Base URL` in `.env` (or in the app's **Server connection** modal) to `http://<your-computer-lan-ip>:3001`.
2. Keep `App Origin` as `http://localhost:3000` (which is already in `backend/.env.example` `TRUSTED_ORIGINS`), or add your custom origin to the backend's `TRUSTED_ORIGINS`.

## Verification

```bash
npm run typecheck
npm test
npx expo export --platform android --no-bytecode
```
