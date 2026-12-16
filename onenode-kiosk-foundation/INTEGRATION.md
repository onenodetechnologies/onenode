# Integration into the existing Worker

1. Copy `migrations/0009_kiosk_devices.sql` into the repository's `migrations/` folder.
2. Copy `src/kiosk-api.js` into `src/`.
3. At the top of `src/worker.js`, add:
   ```js
   import { kioskApi } from "./kiosk-api.js";
   ```
4. In the Worker `fetch()` router, before the generic `/api/` 404 branch, add:
   ```js
   if (path.startsWith("/api/kiosk/")) return await kioskApi(request, env);
   ```
   Keep the existing `/api/app/`, `/api/admin/`, `/api/public/` and other routes unchanged.
5. Run locally first:
   ```powershell
   npx wrangler d1 migrations apply onenode --local
   npx wrangler dev
   ```
6. Run the test suite:
   ```powershell
   node --test tests/kiosk-api.test.mjs
   ```
7. Only after local checks pass, apply the migration to the remote D1 database and deploy the Worker:
   ```powershell
   npx wrangler d1 migrations apply onenode --remote
   npx wrangler deploy
   ```

Do not run the remote migration or deploy until the local test passes and you have checked the Cloudflare account/environment selected by Wrangler. Never paste API tokens into chat.

## Registration request

`POST /api/kiosk/devices/register`

Headers:
`Authorization: Bearer <existing-shop-user-session>`
`Content-Type: application/json`

Body:
```json
{
  "device_uid": "a-stable-random-android-install-id",
  "device_name": "Front Counter Tablet",
  "platform": "android",
  "app_version": "0.1.0"
}
```

The response contains `device_id` and a one-time `device_token`. Store the token in Android Keystore-backed encrypted storage. Do not log it or put it in analytics.

## Heartbeat request

`POST /api/kiosk/devices/heartbeat`

Headers:
`X-OneNode-Device-Id: <device_id>`
`X-OneNode-Device-Token: <device_token>`
`Content-Type: application/json`

Body:
```json
{ "app_version": "0.1.0" }
```

`GET /api/kiosk/devices` requires the existing shop owner session and returns only devices belonging to that session's tenant.
