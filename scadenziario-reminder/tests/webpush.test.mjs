// Test del modulo Web Push (supabase/functions/_shared/webpush.ts).
// Uso: node tests/webpush.test.mjs   (Node 22.18+ esegue direttamente i file .ts importati)
import assert from "node:assert/strict";
import {
  b64urlDecode, b64urlEncode, encryptPayload, vapidJwt,
} from "../supabase/functions/_shared/webpush.ts";

const enc = new TextEncoder();

// 1) Esempio ufficiale RFC 8291 §5: stesse chiavi e salt → stesso messaggio cifrato, byte per byte.
const rfc = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  expected:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const out = await encryptPayload(enc.encode(rfc.plaintext), { p256dh: rfc.uaPublic, auth: rfc.authSecret }, {
  salt: b64urlDecode(rfc.salt),
  serverKeys: { publicKey: rfc.asPublic, privateKey: rfc.asPrivate },
});
assert.equal(b64urlEncode(out), rfc.expected, "il messaggio cifrato non coincide con l'esempio RFC 8291");

// 2) Decifratura lato "telefono" con la chiave privata dell'esempio (percorso indipendente).
async function decrypt(body, uaPublicB64, uaPrivateB64, authB64) {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const cipher = body.slice(21 + idlen);
  const ua = b64urlDecode(uaPublicB64);
  const uaPriv = await crypto.subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", d: uaPrivateB64, x: b64urlEncode(ua.slice(1, 33)), y: b64urlEncode(ua.slice(33)),
  }, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaPriv, 256));
  const hk = async (k, d) => new Uint8Array(await crypto.subtle.sign("HMAC",
    await crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), d));
  const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
  const ikm = await hk(await hk(b64urlDecode(authB64), shared), cat(enc.encode("WebPush: info\0"), ua, asPublic, new Uint8Array([1])));
  const prk = await hk(salt, ikm);
  const cek = (await hk(prk, enc.encode("Content-Encoding: aes128gcm\0\x01"))).slice(0, 16);
  const nonce = (await hk(prk, enc.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce },
    await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), cipher));
  assert.equal(plain.at(-1), 2, "manca il delimitatore dell'ultimo record");
  return new TextDecoder().decode(plain.slice(0, -1));
}
assert.equal(await decrypt(out, rfc.uaPublic, rfc.uaPrivate, rfc.authSecret), rfc.plaintext);

// 3) Con chiavi effimere casuali (come in produzione) il telefono decifra comunque il JSON.
const payload = { title: "Scade domani", body: "Bollo auto · 15/12/2026", url: "/deadlines/x" };
const random = await encryptPayload(enc.encode(JSON.stringify(payload)), { p256dh: rfc.uaPublic, auth: rfc.authSecret });
assert.deepEqual(JSON.parse(await decrypt(random, rfc.uaPublic, rfc.uaPrivate, rfc.authSecret)), payload);
assert.notEqual(b64urlEncode(random.slice(0, 16)), rfc.salt, "il salt deve essere casuale");

// 4) JWT VAPID: struttura, scadenza ≤ 24 h, firma ES256 verificabile con la chiave pubblica.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
const vapid = { publicKey: b64urlEncode(pub), privateKey: jwk.d, subject: "https://scadenziario-reminder.vercel.app" };
const now = 1_800_000_000;
const jwt = await vapidJwt("https://fcm.googleapis.com/fcm/send/abc:def", vapid, now);
const [h, c, s] = jwt.split(".");
assert.deepEqual(JSON.parse(new TextDecoder().decode(b64urlDecode(h))), { typ: "JWT", alg: "ES256" });
const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(c)));
assert.equal(claims.aud, "https://fcm.googleapis.com");
assert.equal(claims.sub, vapid.subject);
assert.ok(claims.exp > now && claims.exp - now <= 24 * 3600);
assert.equal(b64urlDecode(s).length, 64, "firma ES256 in formato r||s da 64 byte");
assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, b64urlDecode(s), enc.encode(`${h}.${c}`)));

// 5) Contenuto troppo lungo rifiutato invece di essere troncato.
await assert.rejects(encryptPayload(new Uint8Array(5000), { p256dh: rfc.uaPublic, auth: rfc.authSecret }));

console.log("PASS: vettore RFC 8291, decifratura, chiavi casuali, JWT VAPID ES256, limite di lunghezza");
