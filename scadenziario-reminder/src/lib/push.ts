import { supabase } from "./supabase";

// Notifiche push su questo dispositivo. Il server (Edge Function push-reminders) fornisce la
// chiave pubblica VAPID e invia i promemoria; qui si gestiscono permesso e iscrizione.

export type PushState = "unsupported" | "denied" | "off" | "on";
export type TestResult = { devices: number; sent: number; failed: number; removed: number };

export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function base64UrlToBytes(text: string) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function sameBytes(a: ArrayBuffer | null, b: Uint8Array) {
  if (!a || a.byteLength !== b.length) return false;
  const view = new Uint8Array(a);
  return view.every((x, i) => x === b[i]);
}

async function registration() {
  // In produzione il service worker è già registrato da ServiceWorkerRegister.
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (!existing) await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return navigator.serviceWorker.ready;
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Stato delle notifiche su questo dispositivo, verificando anche che il server lo conosca. */
export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const sub = await currentSubscription();
  if (!sub || Notification.permission !== "granted") return "off";
  const { data, error } = await supabase.from("push_subscriptions").select("id").eq("endpoint", sub.endpoint).maybeSingle();
  if (error) throw error;
  return data ? "on" : "off";
}

export async function enablePush() {
  if (!pushSupported()) throw new Error("Questo browser non supporta le notifiche push.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Le notifiche sono bloccate per questo sito: riattivale dalle impostazioni del browser e riprova."
        : "Permesso per le notifiche non concesso.",
    );
  }

  const { data, error } = await supabase.functions.invoke<{ publicKey?: string }>("push-reminders", {
    body: { mode: "publicKey" },
  });
  if (error || !data?.publicKey) throw new Error("Impossibile preparare le notifiche. Riprova tra poco.");
  const serverKey = base64UrlToBytes(data.publicKey);

  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameBytes(sub.options.applicationServerKey, serverKey)) {
    await sub.unsubscribe(); // iscrizione fatta con chiavi diverse: va rifatta
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });

  const json = sub.toJSON();
  const { error: saveError } = await supabase.rpc("save_push_subscription", {
    p_endpoint: sub.endpoint,
    p_p256dh: json.keys?.p256dh ?? "",
    p_auth: json.keys?.auth ?? "",
    p_user_agent: navigator.userAgent,
  });
  if (saveError) throw new Error("Iscrizione non salvata. Riprova.");
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  const { error } = await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  if (error) throw new Error("Non è stato possibile disattivare le notifiche. Riprova.");
  await sub.unsubscribe();
}

export async function sendTestPush(): Promise<TestResult> {
  const { data, error } = await supabase.functions.invoke<TestResult>("push-reminders", { body: { mode: "test" } });
  if (error || !data) throw new Error("Invio della prova non riuscito. Riprova.");
  return data;
}
