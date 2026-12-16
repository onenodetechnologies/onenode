# OneNode Android Foundation (starter)

This is a starter package for the first OneNode Kiosk milestone. It is designed to be copied into the existing `onenodetechnologies/onenode` repository without changing the current POS files.

## Repository layout
- `android/`: native Kotlin + Jetpack Compose starter.
- `migrations/0009_kiosk_devices.sql`: additive Cloudflare D1 migration.
- `src/kiosk-api.js`: isolated Worker route handler.
- `INTEGRATION.md`: exact, small integration steps.
- `tests/kiosk-api.test.mjs`: Node built-in tests for the route handler with a small D1 mock.

## Important status
The GitHub integration rejected branch creation with HTTP 403, so these files have **not** been pushed to GitHub and no existing files have been modified. The repository's `main` branch remains untouched.

The Worker tests use a mock D1 binding. They verify route behaviour and tenant scoping, but they do not replace testing against a deployed Cloudflare Worker. A live registration test requires applying the migration and deploying the Worker first.

## Android build
Open `android/` in Android Studio (recent stable version), allow Gradle sync, and set the Worker base URL in `android/gradle.properties`:
`ONENODE_API_BASE_URL=https://YOUR-WORKER-DOMAIN/`

Do not commit production credentials or tokens.
