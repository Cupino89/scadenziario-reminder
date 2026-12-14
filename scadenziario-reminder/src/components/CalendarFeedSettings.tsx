"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { supabase } from "@/lib/supabase";

type Feed = { token: string; created_at: string; last_access_at: string | null };

function feedUrl(token: string) {
  return `${window.location.origin}/calendario/${token}.ics`;
}

function when(iso: string | null) {
  if (!iso) return null;
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
}

export default function CalendarFeedSettings() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");

  async function load() {
    const { data, error } = await supabase.from("calendar_feeds").select("token, created_at, last_access_at").maybeSingle();
    if (error) setError("Impossibile leggere le impostazioni del calendario.");
    setFeed((data as Feed | null) ?? null);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  async function rotate(confirmFirst: boolean) {
    if (confirmFirst && !window.confirm("Il vecchio indirizzo smetterà subito di funzionare e dovrai aggiungere di nuovo il calendario. Continuare?")) return;
    setBusy(true);
    setInfo("");
    setError("");
    const { error } = await supabase.rpc("rotate_calendar_token");
    if (error) setError("Indirizzo non creato. Riprova.");
    else setInfo(confirmFirst ? "Nuovo indirizzo creato: quello vecchio non funziona più." : "Indirizzo creato: ora aggiungilo al tuo calendario.");
    await load();
    setBusy(false);
  }

  async function disable() {
    if (!window.confirm("Il calendario smetterà di aggiornarsi e le scadenze spariranno dai calendari collegati. Continuare?")) return;
    setBusy(true);
    setInfo("");
    setError("");
    const { error } = await supabase.from("calendar_feeds").delete().not("user_id", "is", null);
    if (error) setError("Non è stato possibile disattivare il calendario. Riprova.");
    else setInfo("Calendario disattivato.");
    await load();
    setBusy(false);
  }

  async function copy() {
    if (!feed) return;
    try {
      await navigator.clipboard.writeText(feedUrl(feed.token));
      setInfo("Indirizzo copiato.");
    } catch {
      setInfo("Copia non riuscita: seleziona l’indirizzo e copialo a mano.");
    }
  }

  const googleLink = feed ? `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feedUrl(feed.token).replace(/^https:/, "webcal:"))}` : "";

  return (
    <div className="card mt-5 p-4">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <CalendarDays size={20} /> Scadenze nel calendario
      </h2>
      <p className="mt-2 text-sm text-slate-500">
        Le scadenze compaiono nel calendario del telefono e del computer (Google Calendar, Samsung Calendar, Outlook…) e si
        aggiornano da sole: da pagare, pagate con ✓, scadute con ⚠ e le ricorrenze dei prossimi 12 mesi. Solo titolo e
        categoria, senza importi né note. Google ricontrolla il calendario ogni qualche ora, quindi le modifiche non sono istantanee.
      </p>

      {loading && <p className="mt-3 text-sm text-slate-500">Caricamento…</p>}

      {!loading && !feed && (
        <button className="button-primary mt-3" disabled={busy} onClick={() => void rotate(false)}>
          Crea l’indirizzo del calendario
        </button>
      )}

      {!loading && feed && (
        <>
          <label className="mt-3 block text-sm font-medium">
            Indirizzo segreto: chi lo conosce vede le tue scadenze
            <input className="input mt-1 font-mono text-xs" readOnly value={feedUrl(feed.token)} onFocus={(e) => e.currentTarget.select()} />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <a className="button-primary" href={googleLink} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={18} /> Aggiungi a Google Calendar
            </a>
            <button className="button-secondary" onClick={() => void copy()}>
              <Copy size={18} /> Copia indirizzo
            </button>
          </div>
          <p className="mt-3 text-sm text-slate-500">
            Se il pulsante non funziona: da computer apri Google Calendar → <em>Altri calendari</em> → <em>+</em> →{" "}
            <em>Da URL</em> e incolla l’indirizzo. Poi sul telefono, nell’app Google Calendar, attiva il calendario
            “Scadenziario” nelle impostazioni.
          </p>
          <p className="mt-2 text-sm text-slate-500">
            {feed.last_access_at
              ? `Ultimo aggiornamento scaricato da un calendario: ${when(feed.last_access_at)}.`
              : "Nessun calendario ha ancora scaricato questo indirizzo."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="button-secondary" disabled={busy} onClick={() => void rotate(true)}>
              <RefreshCw size={18} /> Genera nuovo indirizzo
            </button>
            <button className="button-secondary" disabled={busy} onClick={() => void disable()}>
              Disattiva
            </button>
          </div>
        </>
      )}

      {info && <p role="status" className="mt-3 text-sm text-green-700">{info}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </div>
  );
}
