// Web Push senza dipendenze: cifratura del messaggio (RFC 8291, "aes128gcm" di RFC 8188)
// e autenticazione del server con VAPID (RFC 8292). Usa solo WebCrypto, quindi gira
// uguale su Supabase Edge Functions (Deno) e in Node 20+ per i test.

export type PushSubscriptionKeys = { endpoint: string; p256dh: string; auth: string };
export type VapidKeys = { publicKey: string; privateKey: string; subject: string };
export type EncryptOptions = { salt?: Uint8Array; serverKeys?: { publicKey: string; privateKey: string } };

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

/** Chiave privata P-256 da "d" (32 byte) e chiave pubblica non compressa (65 byte), entrambe base64url. */
async function importPrivateKey(privateKey: string, publicKey: string, usage: "ECDH" | "ECDSA") {
  const pub = b64urlDecode(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("Chiave pubblica P-256 non valida");
  const jwk = {
    kty: "EC", crv: "P-256", d: privateKey,
    x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)), ext: true,
  };
  return usage === "ECDH"
    ? crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"])
    : crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/** Cifra il contenuto per un'iscrizione push (un solo record, RFC 8291 §4). */
export async function encryptPayload(
  payload: Uint8Array,
  sub: Pick<PushSubscriptionKeys, "p256dh" | "auth">,
  options: EncryptOptions = {},
): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("Chiavi dell'iscrizione non valide");

  let asPrivate: CryptoKey;
  let asPublic: Uint8Array;
  if (options.serverKeys) {
    asPrivate = await importPrivateKey(options.serverKeys.privateKey, options.serverKeys.publicKey, "ECDH");
    asPublic = b64urlDecode(options.serverKeys.publicKey);
  } else {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  }

  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivate, 256));

  // HKDF in due passi come da RFC 8291 §3.4 (una sola espansione da 32 byte basta).
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([1]));
  const ikm = await hmac(prkKey, keyInfo);

  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, enc.encode("Content-Encoding: aes128gcm\0\x01"))).slice(0, 16);
  const nonce = (await hmac(prk, enc.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);

  const record = concat(payload, new Uint8Array([2])); // 0x02 = ultimo (e unico) record
  const rs = 4096;
  if (record.length + 16 > rs) throw new Error("Contenuto della notifica troppo lungo");
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, record));

  const header = new Uint8Array(16 + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, rs);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

/** JWT VAPID firmato ES256 per l'origine del servizio push (RFC 8292 §2). */
export async function vapidJwt(endpoint: string, vapid: VapidKeys, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: nowSeconds + 12 * 3600,
    sub: vapid.subject,
  })));
  const key = await importPrivateKey(vapid.privateKey, vapid.publicKey, "ECDSA");
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`)),
  );
  return `${header}.${claims}.${b64urlEncode(signature)}`;
}

export type PushResult = { ok: boolean; status: number; gone: boolean; body: string };

/** Invia una notifica. gone=true significa iscrizione scaduta o revocata: va cancellata. */
export async function sendPush(
  sub: PushSubscriptionKeys,
  payload: unknown,
  vapid: VapidKeys,
  { ttl = 24 * 3600, urgency = "normal" as "very-low" | "low" | "normal" | "high", topic = "" } = {},
  http: typeof fetch = fetch,
): Promise<PushResult> {
  const body = await encryptPayload(enc.encode(JSON.stringify(payload)), sub);
  const headers: Record<string, string> = {
    Authorization: `vapid t=${await vapidJwt(sub.endpoint, vapid)}, k=${vapid.publicKey}`,
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(ttl),
    Urgency: urgency,
  };
  if (topic) headers.Topic = topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
  const res = await http(sub.endpoint, { method: "POST", headers, body });
  const text = res.ok ? "" : (await res.text()).slice(0, 300);
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410, body: text };
}
