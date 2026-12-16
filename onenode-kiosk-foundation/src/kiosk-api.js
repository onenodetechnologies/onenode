// OneNode Kiosk API. Imported by src/worker.js and routed for /api/kiosk/*.
// Uses the existing D1 sessions and tenants tables; no new auth system is introduced.
import { kioskApi } from "./kiosk-api.js";
const json = (status, payload) => new Response(JSON.stringify(payload), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});
const ok = (payload) => json(200, payload);
const err = (status, message) => json(status, { error: message });
const nowIso = () => new Date().toISOString();
const clean = (v, max = 80) => String(v ?? "").trim().slice(0, max);
const tokenHash = async (token) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};
const newToken = () => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
};

async function userSession(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const session = await env.DB.prepare(
    "SELECT * FROM sessions WHERE token=?"
  ).bind(token).first();
  if (!session || session.expires_at < nowIso() || session.tenant_id === "__admin") return null;
  const user = await env.DB.prepare(
    "SELECT id, tenant_id, role, active FROM users WHERE id=? AND tenant_id=?"
  ).bind(session.user_id, session.tenant_id).first();
  if (!user || !user.active) return null;
  const tenant = await env.DB.prepare(
    "SELECT id, archived_at, status, licence_start, licence_end FROM tenants WHERE id=?"
  ).bind(session.tenant_id).first();
  if (!tenant || tenant.archived_at) return null;
  return { session, user, tenant, tenantId: session.tenant_id };
}

export async function kioskApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  // Device heartbeat authenticates with the device-specific secret, not a staff password.
  if (path === "/api/kiosk/devices/heartbeat" && method === "POST") {
    const deviceId = clean(request.headers.get("x-onenode-device-id"), 80);
    const deviceToken = clean(request.headers.get("x-onenode-device-token"), 128);
    if (!deviceId || deviceToken.length < 40) return err(401, "Device credentials required");
    const hash = await tokenHash(deviceToken);
    const device = await env.DB.prepare(
      "SELECT id, tenant_id FROM kiosk_devices WHERE id=? AND device_token_hash=? AND revoked_at IS NULL"
    ).bind(deviceId, hash).first();
    if (!device) return err(401, "Device credentials are invalid or revoked");
    const b = await request.json().catch(() => ({}));
    const now = nowIso();
    await env.DB.prepare(
      "UPDATE kiosk_devices SET status='online', last_seen_at=?, updated_at=?, app_version=? WHERE id=? AND tenant_id=? AND revoked_at IS NULL"
    ).bind(now, now, clean(b.app_version, 30) || "0.1.0", device.id, device.tenant_id).run();
    return ok({ ok: true, device_id: device.id, server_time: now });
  }

  const auth = await userSession(request, env);
  if (!auth) return err(401, "Sign in again");
  const { tenantId, user, tenant } = auth;

  if (path === "/api/kiosk/devices/register" && method === "POST") {
    if (user.role !== "owner") return err(403, "Only the shop owner can register devices");
    if (tenant.status === "paused") return err(403, "This shop is paused");
    const b = await request.json().catch(() => ({}));
    const deviceUid = clean(b.device_uid, 80);
    const deviceName = clean(b.device_name, 80);
    const platform = clean(b.platform, 20).toLowerCase() || "android";
    if (!/^[A-Za-z0-9._:-]{8,80}$/.test(deviceUid)) return err(400, "A valid device_uid is required");
    if (!deviceName) return err(400, "device_name is required");
    if (platform !== "android") return err(400, "Only Android devices are supported in this release");

    // Re-registration by an authenticated owner rotates the device secret.
    const existing = await env.DB.prepare(
      "SELECT id FROM kiosk_devices WHERE tenant_id=? AND device_uid=?"
    ).bind(tenantId, deviceUid).first();
    const id = existing?.id || crypto.randomUUID();
    const deviceToken = newToken();
    const hash = await tokenHash(deviceToken);
    const now = nowIso();
    await env.DB.prepare(`
      INSERT INTO kiosk_devices
        (id, tenant_id, device_uid, device_name, platform, app_version,
         operating_mode, status, device_token_hash, last_seen_at, created_at, updated_at, revoked_at)
      VALUES (?, ?, ?, ?, ?, ?, 'normal', 'online', ?, ?, ?, ?, NULL)
      ON CONFLICT(tenant_id, device_uid) DO UPDATE SET
        device_name=excluded.device_name,
        platform=excluded.platform,
        app_version=excluded.app_version,
        status='online',
        device_token_hash=excluded.device_token_hash,
        last_seen_at=excluded.last_seen_at,
        updated_at=excluded.updated_at,
        revoked_at=NULL
    `).bind(id, tenantId, deviceUid, deviceName, platform,
      clean(b.app_version, 30) || "0.1.0", hash, now, now, now).run();

    return ok({
      ok: true,
      device_id: id,
      device_token: deviceToken,
      operating_mode: "normal",
      message: "Store this device token securely. It is only returned during registration."
    });
  }

  if (path === "/api/kiosk/devices" && method === "GET") {
    if (user.role !== "owner") return err(403, "Only the shop owner can view registered devices");
    const { results } = await env.DB.prepare(
      "SELECT id, device_uid, device_name, platform, app_version, operating_mode, status, last_seen_at, created_at FROM kiosk_devices WHERE tenant_id=? AND revoked_at IS NULL ORDER BY created_at DESC"
    ).bind(tenantId).all();
    return ok({ devices: results });
  }

  return err(404, "Not found");
}
