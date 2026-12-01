# Medical Store Manager (Mobile)

Expo Router app with offline-first SQLite, role-based portals, and optional cloud sync.

## Prerequisites

- Node.js 20+
- Expo CLI (`npx expo` is enough)
- Android Studio emulator and/or Xcode for device builds

## Run locally

```bash
npm install
npx expo start
```

Press `a` for Android, `i` for iOS, or scan the QR code with Expo Go.

Typecheck:

```bash
npm run typecheck
```

Preview builds (requires [EAS CLI](https://docs.expo.dev/build/setup/) login):

```bash
npm run eas:build:android
npm run eas:build:ios
```

## Default logins

| Username | Password | Portal |
|----------|----------|--------|
| `admin` | `admin123` | Administrator (full menus + settings) |
| `shop` | `shop123` | Shop / cashier |
| `delivery` | `delivery123` | Delivery rider |

Supplier users must be created in **Settings → Create user** with role `supplier` and a linked supplier id.

## Architecture

- `app/` — Expo Router routes and portals `(admin)`, `(shop)`, `(supplier)`, `(delivery)`
- `src/api/` — Local business API used by screens
- `src/db/` — SQLite init and schema seed
- `src/cloud/sync.ts` — Connectivity banner data and sync cycle

See [docs/Application-Guide.md](./docs/Application-Guide.md) for role menus and workflows.