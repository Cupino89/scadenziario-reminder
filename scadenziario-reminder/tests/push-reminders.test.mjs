// Test della Edge Function push-reminders con Supabase e servizi push simulati.
// Uso: node tests/push-reminders.test.mjs
import assert from "node:assert/strict";
import { b64urlDecode, b64urlEncode } from "../supabase/functions/_shared/webpush.ts";
import { createHandler, reminderText } from "../supabase/functions/push-reminders/handler.ts";

const enc = new TextEncoder();
// "Telefono" dell'esempio RFC 8291: chiavi note, così il servizio finto può decifrare.
const UA = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  priv: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};

async function decrypt(body) {
  const salt = body.slice(0, 16), idlen = body[20], asPublic = body.slice(21, 21 + idlen), cipher = body.slice(21 + idlen);
  const ua = b64urlDecode(UA.p256dh);
  const uaPriv = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: UA.priv, x: b64urlEncode(ua.slice(1, 33)), y: b64urlEncode(ua.slice(33)) },
    { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaPriv, 256));
  const hk = async (k, d) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), d));
  const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
  const prk = await hk(salt, await hk(await hk(b64urlDecode(UA.auth), shared), cat(enc.encode("WebPush: info\0"), ua, asPublic, new Uint8Array([1]))));
  const cek = (await hk(prk, enc.encode("Content-Encoding: aes128gcm\0\x01"))).slice(0, 16);
  const nonce = (await hk(prk, enc.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), cipher));
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

const SB = "https://progetto.supabase.co";
const env = { supabaseUrl: SB, serviceRoleKey: "service-key", vapidSubject: "https://scadenziario-reminder.vercel.app" };
// Vault finto: il segreto del job c'è già (lo crea la migrazione), le chiavi VAPID no.
const CRON = "segreto-cron-1234567890";
const vault = { cron: CRON, vapid: null, stores: 0 };

const sub = (id, endpoint) => ({ subscription_id: id, endpoint, p256dh: UA.p256dh, auth: UA.auth });
const pending = [
  { event_id: "11111111-1111-1111-1111-111111111111", ...sub("sA", "https://push.example/ok"), deadline_id: "d1", title: "Bollo auto", due_date: "2026-12-15", days_left: 1 },
  { event_id: "22222222-2222-2222-2222-222222222222", ...sub("sA", "https://push.example/ok"), deadline_id: "d2", title: "IMU", due_date: "2026-12-16", days_left: 2 },
  { event_id: "33333333-3333-3333-3333-333333333333", ...sub("sB", "https://push.example/gone"), deadline_id: "d1", title: "Bollo auto", due_date: "2026-12-15", days_left: 1 },
  { event_id: "44444444-4444-4444-4444-444444444444", ...sub("sB", "https://push.example/gone"), deadline_id: "d2", title: "IMU", due_date: "2026-12-16", days_left: 2 },
  { event_id: "55555555-5555-5555-5555-555555555555", ...sub("sC", "https://push.example/down"), deadline_id: "d3", title: "Assicurazione", due_date: "2026-12-14", days_left: 0 },
];

let records, delivered, pushHeaders;
async function fakeFetch(url, init = {}) {
  url = String(url);
  const h = new Headers(init.headers);
  if (url.startsWith(SB)) assert.ok(["service-key"].includes(h.get("apikey")), "chiamate a Supabase con la chiave di servizio");
  if (url === `${SB}/rest/v1/rpc/push_config`) return new Response(JSON.stringify([{ cron_secret: vault.cron, vapid: vault.vapid }]));
  if (url === `${SB}/rest/v1/rpc/store_push_vapid_keys`) {
    vault.stores++;
    if (vault.vapid) return new Response("false");
    vault.vapid = JSON.parse(init.body).p_keys;
    return new Response("true");
  }
  if (url === `${SB}/rest/v1/rpc/generate_due_reminders`) return new Response("3");
  if (url === `${SB}/rest/v1/rpc/pending_push_deliveries`) return new Response(JSON.stringify(pending));
  if (url === `${SB}/rest/v1/rpc/record_push_result`) { records.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); }
  if (url === `${SB}/auth/v1/user`) {
    return h.get("Authorization") === "Bearer token-utente" ? new Response(JSON.stringify({ id: "u1" })) : new Response("{}", { status: 401 });
  }
  if (url === `${SB}/rest/v1/push_subscriptions?user_id=eq.u1&select=id,endpoint,p256dh,auth`) {
    return new Response(JSON.stringify([{ id: "sA", endpoint: "https://push.example/ok", p256dh: UA.p256dh, auth: UA.auth }]));
  }
  if (url === "https://push.example/ok") {
    pushHeaders.push(Object.fromEntries(h));
    delivered.push(await decrypt(new Uint8Array(init.body)));
    return new Response("", { status: 201 });
  }
  if (url === "https://push.example/gone") return new Response("expired", { status: 410 });
  if (url === "https://push.example/down") throw new TypeError("fetch failed");
  throw new Error("URL inattesa: " + url);
}
const reset = () => { records = []; delivered = []; pushHeaders = []; };
const call = (handler, init) => handler(new Request(`${SB}/functions/v1/push-reminders`, { method: "POST", ...init }));
const handler = createHandler(env, fakeFetch);

// 0) Chiave pubblica: solo per utenti collegati; al primo avvio le chiavi vengono generate e salvate una volta.
reset();
assert.equal((await call(handler, { body: JSON.stringify({ mode: "publicKey" }) })).status, 401);
const pk = await (await call(handler, { body: JSON.stringify({ mode: "publicKey" }), headers: { Authorization: "Bearer token-utente" } })).json();
assert.equal(vault.stores, 1);
assert.match(pk.publicKey, /^[\w-]{87}$/);
assert.equal(b64urlDecode(pk.publicKey)[0], 4);
assert.equal(b64urlDecode(vault.vapid.privateKey).length, 32);
const pk2 = await (await call(handler, { body: JSON.stringify({ mode: "publicKey" }), headers: { Authorization: "Bearer token-utente" } })).json();
assert.equal(pk2.publicKey, pk.publicKey, "le chiavi non devono cambiare tra una chiamata e l'altra");
assert.equal(vault.stores, 1);
assert.ok(!JSON.stringify(pk).includes(vault.vapid.privateKey), "la chiave privata non esce mai");

// 1) Job senza segreto o con segreto sbagliato → 401, nessun invio.
reset();
assert.equal((await call(handler, { body: "{}" })).status, 401);
assert.equal((await call(handler, { body: "{}", headers: { "x-cron-secret": "sbagliato" } })).status, 401);
assert.equal(records.length + delivered.length, 0);

// 2) Job con il segreto giusto.
reset();
const res = await call(handler, { body: "{}", headers: { "x-cron-secret": CRON } });
assert.equal(res.status, 200);
assert.deepEqual(await res.json(), { mode: "daily", created: 3, pending: 5, sent: 2, failed: 1, removed: 1 });
assert.deepEqual(delivered, [
  { title: "Scade domani: Bollo auto", body: "Scadenza del 15/12/2026. Tocca per aprirla.", url: "/deadlines/d1", tag: "promemoria-11111111-1111-1111-1111-111111111111" },
  { title: "Scade tra 2 giorni: IMU", body: "Scadenza del 16/12/2026. Tocca per aprirla.", url: "/deadlines/d2", tag: "promemoria-22222222-2222-2222-2222-222222222222" },
]);
// Il dispositivo revocato viene registrato una volta sola e il suo secondo promemoria saltato.
assert.deepEqual(records.map((r) => [r.p_subscription_id, r.p_ok, r.p_gone, r.p_http_status]), [
  ["sA", true, false, 201], ["sA", true, false, 201], ["sB", false, true, 410], ["sC", false, false, null],
]);
assert.match(records[3].p_error, /fetch failed/);
const ph = pushHeaders[0];
assert.match(ph.authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
assert.ok(ph.authorization.endsWith(`k=${pk.publicKey}`), "firma con le chiavi salvate nel Vault");
assert.equal(ph["content-encoding"], "aes128gcm");
assert.equal(ph.ttl, "43200");
assert.equal(ph.urgency, "high");
assert.equal(ph.topic, "11111111111111111111111111111111");

// 3) Notifica di prova: solo con un utente collegato, solo ai suoi dispositivi, senza promemoria.
reset();
assert.equal((await call(handler, { body: JSON.stringify({ mode: "test" }) })).status, 401);
const t = await call(handler, { body: JSON.stringify({ mode: "test" }), headers: { Authorization: "Bearer token-utente" } });
assert.deepEqual(await t.json(), { mode: "test", devices: 1, sent: 1, failed: 0, removed: 0 });
assert.equal(delivered[0].title, "Notifiche attive");
assert.equal(records[0].p_event_id, null);

// 4) Preflight CORS per la chiamata dal browser, metodo sbagliato, chiavi VAPID mancanti.
assert.equal((await handler(new Request(SB, { method: "OPTIONS" }))).headers.get("Access-Control-Allow-Origin"), "*");
assert.equal((await handler(new Request(SB, { method: "GET" }))).status, 405);
// Vault senza segreto del job: il job non parte con nessun valore, nemmeno vuoto.
vault.cron = null;
assert.equal((await call(handler, { body: "{}", headers: { "x-cron-secret": "" } })).status, 401);
vault.cron = CRON;

// 5) Testi.
assert.equal(reminderText({ title: "X", due_date: "2026-12-14", days_left: 0 }).title, "Scade oggi: X");
assert.equal(reminderText({ title: "X", due_date: "2026-12-28", days_left: 14 }).title, "Scade tra 14 giorni: X");

console.log("PASS: chiavi VAPID generate una volta, segreto del job, invio e decifratura, revoca 410, errore di rete, prova utente, CORS, testi");
