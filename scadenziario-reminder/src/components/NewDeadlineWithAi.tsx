"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import DeadlineForm, { type DeadlinePrefill } from "@/components/DeadlineForm";
import { supabase } from "@/lib/supabase";
import { requestAiDraft } from "@/lib/aiClient";
import { findPossibleDuplicates, type ExistingDeadline, type PossibleDuplicate } from "@/lib/aiDraft";
import { formatDateIT } from "@/lib/date";

const MAX_CHARS = 600;

export default function NewDeadlineWithAi() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [prefill, setPrefill] = useState<DeadlinePrefill | undefined>();
  const [version, setVersion] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState<PossibleDuplicate[]>([]);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // /deadlines/new?ai=1 (pulsante della dashboard) apre subito il pannello.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("ai") === "1") setOpen(true);
  }, []);
  useEffect(() => {
    if (open) textRef.current?.focus();
  }, [open]);

  async function propose() {
    if (text.trim().length < 3) {
      setError("Scrivi qualche parola sulla scadenza da creare.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await requestAiDraft(text.trim());
      const { data } = await supabase
        .from("deadlines")
        .select("id, title, category, due_date, owner_id, asset_id")
        .is("deleted_at", null);
      setDuplicates(findPossibleDuplicates(res.draft, (data ?? []) as ExistingDeadline[]));
      setWarnings(res.warnings);
      setPrefill(res.draft);
      setVersion((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="card mt-6 p-5" aria-labelledby="ai-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="ai-title" className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles size={20} aria-hidden /> Crea con l’AI
          </h2>
          {!open && (
            <button type="button" className="button-secondary min-h-11" onClick={() => setOpen(true)}>
              Descrivila a parole
            </button>
          )}
        </div>
        {open && (
          <div className="mt-3">
            <label htmlFor="ai-text" className="block text-sm text-slate-600">
              Scrivi o detta (microfono della tastiera) la scadenza, per esempio: “assicurazione dell’auto il 15 settembre di
              ogni anno, circa 650 euro, avvisami un mese e tre giorni prima”.
            </label>
            <textarea
              id="ai-text"
              ref={textRef}
              className="input mt-2 min-h-28"
              maxLength={MAX_CHARS}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
            />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button type="button" className="button-primary min-h-11" onClick={() => void propose()} disabled={busy}>
                {busy ? "Sto preparando la proposta…" : "✨ Compila il modulo"}
              </button>
              <span className="text-xs text-slate-500">{text.length}/{MAX_CHARS}</span>
            </div>
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
            <p className="mt-2 text-xs text-slate-500">
              Il testo viene inviato al servizio AI solo per preparare la proposta. Niente viene salvato finché non premi Salva.
            </p>
          </div>
        )}
      </section>

      {prefill && (
        <section className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm" aria-live="polite">
          <p className="font-semibold text-amber-900">Proposta pronta: controlla i campi qui sotto e poi salva.</p>
          {warnings.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-900">
              {warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          )}
          {duplicates.length > 0 && (
            <div className="mt-3">
              <p className="font-semibold text-amber-900">Forse esiste già:</p>
              <ul className="mt-1 space-y-1">
                {duplicates.map((d) => (
                  <li key={d.id}>
                    <Link href={`/deadlines/${d.id}`} className="underline">{d.title}</Link>{" "}
                    <span className="text-amber-900">· {formatDateIT(d.due_date)} · {d.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <DeadlineForm key={version} prefill={prefill} />
    </>
  );
}
