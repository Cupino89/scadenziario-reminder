"use client";

import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { disablePush, enablePush, getPushState, sendTestPush, type PushState } from "@/lib/push";
import { supabase } from "@/lib/supabase";

const DEFAULT_HOUR = 10;
const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // dalle 6 alle 22

function message(error: unknown) {
  return error instanceof Error ? error.message : "Operazione non riuscita. Riprova.";
}

export default function PushSettings() {
  const [state, setState] = useState<PushState | "loading">("loading");
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [hour, setHour] = useState(DEFAULT_HOUR);

  useEffect(() => {
    getPushState().then(setState).catch(() => setState("off"));
    supabase
      .from("notification_preferences")
      .select("push_hour")
      .maybeSingle()
      .then(({ data }) => setHour(data?.push_hour ?? DEFAULT_HOUR));
  }, []);

  async function saveHour(value: number) {
    const previous = hour;
    setHour(value);
    setInfo("");
    setError("");
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return setError("Sessione scaduta: accedi di nuovo.");
    const { error } = await supabase
      .from("notification_preferences")
      .upsert({ user_id: auth.user.id, push_hour: value }, { onConflict: "user_id" });
    if (error) {
      setHour(previous);
      setError("Orario non salvato. Riprova.");
    } else {
      setInfo(`D’ora in poi i promemoria arrivano verso le ${value}:05.`);
    }
  }

  async function run(action: () => Promise<string | void>) {
    setBusy(true);
    setInfo("");
    setError("");
    try {
      const done = await action();
      if (done) setInfo(done);
    } catch (e) {
      setError(message(e));
    } finally {
      setState(await getPushState().catch(() => "off" as const));
      setBusy(false);
    }
  }

  const enable = () =>
    run(async () => {
      await enablePush();
      return "Notifiche attivate su questo dispositivo. Prova a inviarne una.";
    });

  const disable = () =>
    run(async () => {
      await disablePush();
      return "Notifiche disattivate su questo dispositivo.";
    });

  const test = () =>
    run(async () => {
      const r = await sendTestPush();
      if (r.sent > 0) return "Notifica di prova inviata: dovrebbe arrivare entro pochi secondi.";
      if (r.removed > 0) throw new Error("Questo dispositivo non risulta più iscritto: riattiva le notifiche.");
      throw new Error("Invio della prova non riuscito. Riprova tra poco.");
    });

  return (
    <div className="card mt-5 p-4">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <BellRing size={20} /> Notifiche sul telefono
      </h2>

      {state === "loading" && <p className="mt-2 text-sm text-slate-500">Verifica in corso…</p>}

      {state === "unsupported" && (
        <p className="mt-2 text-sm text-slate-500">
          Questo browser non supporta le notifiche push. Su Android usa Chrome; su iPhone aggiungi prima
          l’app alla schermata Home e aprila da lì.
        </p>
      )}

      {state === "denied" && (
        <p className="mt-2 text-sm text-slate-500">
          Le notifiche sono bloccate per questo sito. Riattivale dalle impostazioni del browser (icona accanto
          all’indirizzo → Autorizzazioni → Notifiche), poi ricarica la pagina.
        </p>
      )}

      {state === "off" && (
        <>
          <p className="mt-2 text-sm text-slate-500">
            Ricevi i promemoria delle scadenze anche a telefono bloccato, ogni giorno all’orario che scegli. Vanno
            attivate su ogni dispositivo che vuoi usare.
          </p>
          <button className="button-primary mt-3" disabled={busy} onClick={() => void enable()}>
            Attiva su questo dispositivo
          </button>
        </>
      )}

      {state === "on" && (
        <>
          <p className="mt-2 text-sm text-slate-500">
            Attive su questo dispositivo. I promemoria arrivano ogni giorno all’orario scelto (ora italiana), su tutti
            i dispositivi attivati.
          </p>
          <label className="mt-3 flex flex-wrap items-center gap-2 text-sm font-medium">
            Orario dei promemoria
            <select
              className="input w-auto"
              value={hour}
              disabled={busy}
              onChange={(e) => void saveHour(Number(e.target.value))}
            >
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, "0")}:05
                </option>
              ))}
            </select>
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="button-primary" disabled={busy} onClick={() => void test()}>
              Invia notifica di prova
            </button>
            <button className="button-secondary" disabled={busy} onClick={() => void disable()}>
              Disattiva su questo dispositivo
            </button>
          </div>
        </>
      )}

      {info && <p role="status" className="mt-3 text-sm text-green-700">{info}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </div>
  );
}
