// Logica della Edge Function push-reminders, separata dall'avvio (index.ts) per poterla testare.
//
// Modalità (sempre POST):
// - Job giornaliero (intestazione x-cron-secret): crea i promemoria maturati per tutti gli utenti
//   e invia le notifiche push non ancora consegnate.
// - {"mode":"publicKey"} con il token dell'utente collegato: restituisce la chiave pubblica VAPID
//   che il browser usa per iscriversi.
// - {"mode":"test"} con il token dell'utente collegato: notifica di prova ai suoi dispositivi.
//
// Segreti: nessuno da configurare a mano. Il segreto del job e le chiavi VAPID stanno nel Vault
// di Supabase e si leggono con la RPC push_config (solo service_role). Le chiavi VAPID vengono
// generate qui al primo avvio, quindi la chiave privata non esce mai da Supabase.
import { b64urlEncode, sendPush, type PushResult, type VapidKeys } from "../_shared/webpush.ts";

export type Env = { supabaseUrl: string; serviceRoleKey: string; vapidSubject: string };

type Pending = {
  event_id: string; subscription_id: string; endpoint: string; p256dh: string; auth: string;
  deadline_id: string; title: string; due_date: string; days_left: number;
};
type Subscription = { id: string; endpoint: string; p256dh: string; auth: string };
type Config = { cronSecret: string; vapid: VapidKeys };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function formatDateIT(iso: string) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export function reminderText(p: Pick<Pending, "title" | "due_date" | "days_left">) {
  const when = p.days_left <= 0 ? "Scade oggi" : p.days_left === 1 ? "Scade domani" : `Scade tra ${p.days_left} giorni`;
  return { title: `${when}: ${p.title}`, body: `Scadenza del ${formatDateIT(p.due_date)}. Tocca per aprirla.` };
}

export async function generateVapidKeys() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const publicKey = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const privateKey = (await crypto.subtle.exportKey("jwk", pair.privateKey)).d as string;
  return { publicKey, privateKey };
}

export function createHandler(env: Env, http: typeof fetch = fetch) {
  const rest = (path: string, init: RequestInit = {}) =>
    http(`${env.supabaseUrl}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: env.serviceRoleKey,
        Authorization: `Bearer ${env.serviceRoleKey}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });

  async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const res = await rest(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async function loadConfig(): Promise<Config> {
    type Row = { cron_secret: string | null; vapid: { publicKey: string; privateKey: string } | null };
    let [row] = await rpc<Row[]>("push_config");
    if (!row?.vapid) {
      // Primo avvio: genera le chiavi e le salva. Se due richieste arrivano insieme,
      // ne viene salvata una sola e entrambe rileggono quella.
      await rpc("store_push_vapid_keys", { p_keys: await generateVapidKeys() });
      [row] = await rpc<Row[]>("push_config");
    }
    if (!row?.vapid?.publicKey || !row.vapid.privateKey) throw new Error("Chiavi VAPID non disponibili");
    return { cronSecret: row.cron_secret ?? "", vapid: { ...row.vapid, subject: env.vapidSubject } };
  }

  async function currentUserId(req: Request): Promise<string | null> {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return null;
    const res = await http(`${env.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const user = (await res.json()) as { id?: string };
    return user.id ?? null;
  }

  async function deliver(cfg: Config, sub: Subscription, eventId: string | null, payload: unknown, topic: string) {
    let result: PushResult;
    try {
      result = await sendPush(sub, payload, cfg.vapid, { ttl: 12 * 3600, urgency: "high", topic }, http);
    } catch (e) {
      result = { ok: false, status: 0, gone: false, body: e instanceof Error ? e.message : String(e) };
    }
    await rpc("record_push_result", {
      p_subscription_id: sub.id, p_event_id: eventId, p_ok: result.ok,
      p_http_status: result.status || null, p_error: result.ok ? null : result.body || `HTTP ${result.status}`,
      p_gone: result.gone,
    });
    return result;
  }

  async function runDaily(cfg: Config) {
    const created = await rpc<number>("generate_due_reminders");
    const pending = await rpc<Pending[]>("pending_push_deliveries");
    let sent = 0, failed = 0, removed = 0;
    const gone = new Set<string>();
    for (const p of pending) {
      if (gone.has(p.subscription_id)) continue;
      const { title, body } = reminderText(p);
      const r = await deliver(
        cfg,
        { id: p.subscription_id, endpoint: p.endpoint, p256dh: p.p256dh, auth: p.auth },
        p.event_id,
        { title, body, url: `/deadlines/${p.deadline_id}`, tag: `promemoria-${p.event_id}` },
        p.event_id.replace(/-/g, "").slice(0, 32),
      );
      if (r.ok) sent++;
      else if (r.gone) { removed++; gone.add(p.subscription_id); }
      else failed++;
    }
    return { mode: "daily", created, pending: pending.length, sent, failed, removed };
  }

  async function runTest(cfg: Config, userId: string) {
    const subsRes = await rest(`push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=id,endpoint,p256dh,auth`);
    if (!subsRes.ok) throw new Error(`push_subscriptions: HTTP ${subsRes.status}`);
    const subs = (await subsRes.json()) as Subscription[];
    let sent = 0, failed = 0, removed = 0;
    for (const s of subs) {
      const r = await deliver(cfg, s, null, {
        title: "Notifiche attive",
        body: "Da ora i promemoria delle scadenze arrivano anche qui.",
        url: "/notifications",
        tag: "prova",
      }, "prova");
      if (r.ok) sent++; else if (r.gone) removed++; else failed++;
    }
    return { mode: "test", devices: subs.length, sent, failed, removed };
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return json({ error: "Metodo non consentito" }, 405);
    try {
      const body = (await req.json().catch(() => ({}))) as { mode?: string };
      if (body.mode === "test" || body.mode === "publicKey") {
        const userId = await currentUserId(req);
        if (!userId) return json({ error: "Accesso richiesto" }, 401);
        const cfg = await loadConfig();
        if (body.mode === "publicKey") return json({ publicKey: cfg.vapid.publicKey });
        return json(await runTest(cfg, userId));
      }
      const cfg = await loadConfig();
      if (!sameSecret(req.headers.get("x-cron-secret") ?? "", cfg.cronSecret)) return json({ error: "Non autorizzato" }, 401);
      return json(await runDaily(cfg));
    } catch (e) {
      console.error(e);
      return json({ error: "Errore interno" }, 500);
    }
  };
}
