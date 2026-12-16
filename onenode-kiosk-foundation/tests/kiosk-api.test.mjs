import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { kioskApi } from "../src/kiosk-api.js";

globalThis.crypto ||= webcrypto;

function makeEnv({ role = "owner", tenantId = "shop-a", active = 1 } = {}) {
  const devices = [];
  const env = {
    devices,
    DB: {
      prepare(sql) {
        let args = [];
        return {
          bind(...values) { args = values; return this; },
          async first() {
            if (sql.includes("FROM sessions")) return { token: "user-session", tenant_id: tenantId, user_id: 7, role, expires_at: "2999-01-01T00:00:00.000Z" };
            if (sql.includes("FROM users")) return { id: 7, tenant_id: tenantId, role, active };
            if (sql.includes("FROM tenants")) return { id: tenantId, status: "active", archived_at: null };
            if (sql.includes("FROM kiosk_devices WHERE id=? AND device_token_hash")) {
              return devices.find(d => d.id === args[0] && d.hash === args[1] && !d.revoked_at) || null;
            }
            if (sql.includes("SELECT id FROM kiosk_devices")) return devices.find(d => d.tenant_id === args[0] && d.device_uid === args[1]) || null;
            return null;
          },
          async all() {
            if (sql.includes("FROM kiosk_devices WHERE tenant_id=?")) return { results: devices.filter(d => d.tenant_id === args[0] && !d.revoked_at) };
            return { results: [] };
          },
          async run() {
            if (sql.includes("INSERT INTO kiosk_devices")) {
              const [id, tenant_id, device_uid, device_name, platform, app_version, hash, last_seen_at, created_at, updated_at] = args;
              const existing = devices.find(d => d.tenant_id === tenant_id && d.device_uid === device_uid);
              const d = { id: existing?.id || id, tenant_id, device_uid, device_name, platform, app_version, status: "online", hash, last_seen_at, created_at, updated_at, revoked_at: null };
              if (existing) Object.assign(existing, d); else devices.push(d);
            }
            if (sql.includes("UPDATE kiosk_devices SET status='online'")) {
              const [last_seen_at, updated_at, app_version, id, tenant_id] = args;
              const d = devices.find(x => x.id === id && x.tenant_id === tenant_id);
              if (d) Object.assign(d, { status: "online", last_seen_at, updated_at, app_version });
            }
            return { success: true };
          }
        };
      }
    }
  };
  return env;
}
const req = (path, { method = "GET", token = "user-session", headers = {}, body } = {}) =>
  new Request("https://worker.test" + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });

test("registration requires an authenticated owner", async () => {
  const env = makeEnv({ role: "cashier" });
  const res = await kioskApi(req("/api/kiosk/devices/register", { method: "POST", body: { device_uid: "android-install-001", device_name: "Counter" } }), env);
  assert.equal(res.status, 403);
});

test("registration creates a device and returns a one-time token", async () => {
  const env = makeEnv();
  const res = await kioskApi(req("/api/kiosk/devices/register", { method: "POST", body: { device_uid: "android-install-001", device_name: "Counter Tablet", platform: "android" } }), env);
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  assert.ok(data.device_id);
  assert.equal(data.device_token.length, 64);
  assert.equal(env.devices.length, 1);
});

test("device listing is tenant-scoped", async () => {
  const env = makeEnv({ tenantId: "shop-a" });
  env.devices.push({ id: "d1", tenant_id: "shop-a", device_uid: "android-install-001", revoked_at: null });
  env.devices.push({ id: "d2", tenant_id: "shop-b", device_uid: "android-install-002", revoked_at: null });
  const res = await kioskApi(req("/api/kiosk/devices"), env);
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.devices.length, 1);
  assert.equal(data.devices[0].id, "d1");
});

test("unauthenticated registration is rejected", async () => {
  const env = makeEnv();
  const res = await kioskApi(req("/api/kiosk/devices/register", { method: "POST", token: "", body: { device_uid: "android-install-001", device_name: "Counter" } }), env);
  assert.equal(res.status, 401);
});


test("registered device can authenticate a heartbeat", async () => {
  const env = makeEnv();
  const registered = await kioskApi(req("/api/kiosk/devices/register", { method: "POST", body: { device_uid: "android-install-001", device_name: "Counter Tablet", platform: "android" } }), env);
  const registration = await registered.json();
  const heartbeat = await kioskApi(req("/api/kiosk/devices/heartbeat", {
    method: "POST", token: "",
    headers: { "x-onenode-device-id": registration.device_id, "x-onenode-device-token": registration.device_token },
    body: { app_version: "0.1.0" }
  }), env);
  const result = await heartbeat.json();
  assert.equal(heartbeat.status, 200);
  assert.equal(result.ok, true);
});
