"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Camera, FileUp, Sparkles, X } from "lucide-react";
import DeadlineForm, { type DeadlinePrefill } from "@/components/DeadlineForm";
import { supabase } from "@/lib/supabase";
import { giveDocumentConsent, hasDocumentConsent, requestAiDraft, requestAiDraftFromDocument, type AiDraftResponse } from "@/lib/aiClient";
import { attachmentTypeFor, findPossibleDuplicates, type DocumentMeta, type ExistingDeadline, type PossibleDuplicate } from "@/lib/aiDraft";
import { prepareDocument, type PreparedDocument } from "@/lib/documentPrep";
import { addDocument } from "@/lib/attachments";
import { formatDateIT } from "@/lib/date";

const MAX_CHARS = 600;
const DOC_LABELS: Record<string, string> = {
  bolletta: "Bolletta", avviso_pagamento: "Avviso di pagamento", f24: "F24", tari: "TARI", multa: "Multa", polizza: "Polizza", altro: "Documento",
};

export default function NewDeadlineWithAi() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "text" | "document">("");
  const [error, setError] = useState("");
  const [prefill, setPrefill] = useState<DeadlinePrefill | undefined>();
  const [version, setVersion] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState<PossibleDuplicate[]>([]);
  // Documento letto dall'AI: viene allegato solo quando si preme Salva.
  const [doc, setDoc] = useState<PreparedDocument | null>(null);
  const [docMeta, setDocMeta] = useState<DocumentMeta | null>(null);
  const [needConsent, setNeedConsent] = useState<File | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // /deadlines/new?ai=1 (pulsante della dashboard) apre subito il pannello.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("ai") === "1") setOpen(true);
  }, []);
  useEffect(() => {
    if (open) textRef.current?.focus();
  }, [open]);

  async function applyResponse(res: AiDraftResponse) {
    const { data } = await supabase
      .from("deadlines")
      .select("id, title, category, due_date, owner_id, asset_id, amount_expected")
      .is("deleted_at", null);
    setDuplicates(findPossibleDuplicates(res.draft, (data ?? []) as ExistingDeadline[]));
    setWarnings(res.warnings);
    setPrefill(res.draft);
    setVersion((v) => v + 1);
  }

  async function proposeFromText() {
    if (text.trim().length < 3) {
      setError("Scrivi qualche parola sulla scadenza da creare.");
      return;
    }
    setBusy("text");
    setError("");
    try {
      const res = await requestAiDraft(text.trim());
      setDoc(null);
      setDocMeta(null);
      await applyResponse(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function analyzeFile(file: File) {
    setBusy("document");
    setError("");
    try {
      const prepared = await prepareDocument(file);
      const res = await requestAiDraftFromDocument(prepared, text.trim());
      setDoc(prepared);
      setDocMeta(res.document);
      await applyResponse(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function onFileChosen(file: File | undefined) {
    if (!file) return;
    setOpen(true);
    setError("");
    try {
      if (!(await hasDocumentConsent())) {
        setNeedConsent(file);
        setConsentChecked(false);
        return;
      }
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    await analyzeFile(file);
  }

  async function acceptConsentAndAnalyze() {
    if (!needConsent) return;
    try {
      await giveDocumentConsent();
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    const file = needConsent;
    setNeedConsent(null);
    await analyzeFile(file);
  }

  async function attachAfterCreate(deadlineId: string) {
    if (!doc) return;
    const { data, error: occError } = await supabase
      .from("deadline_occurrences")
      .select("id")
      .eq("deadline_id", deadlineId)
      .order("due_date", { ascending: true })
      .limit(1);
    if (occError || !data?.[0]) throw new Error("Occorrenza non trovata");
    const label = docMeta?.document_type ? DOC_LABELS[docMeta.document_type] ?? "Documento" : "Documento";
    await addDocument(doc.attachFile, deadlineId, data[0].id, null, attachmentTypeFor(docMeta?.document_type),
      `${label} letto con la creazione AI${docMeta?.issuer ? ` (${docMeta.issuer})` : ""}`);
  }

  const working = busy !== "";

  return (
    <>
      <section className="card mt-6 p-5" aria-labelledby="ai-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="ai-title" className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles size={20} aria-hidden /> Crea con l’AI
          </h2>
          {!open && (
            <button type="button" className="button-secondary min-h-11" onClick={() => setOpen(true)}>
              Usa l’AI
            </button>
          )}
        </div>

        {open && (
          <div className="mt-3">
            <div className="flex flex-wrap gap-2">
              <button type="button" className="button-secondary min-h-11" disabled={working} onClick={() => cameraRef.current?.click()}>
                <Camera size={18} aria-hidden /> Fotografa il documento
              </button>
              <button type="button" className="button-secondary min-h-11" disabled={working} onClick={() => fileRef.current?.click()}>
                <FileUp size={18} aria-hidden /> Carica foto o PDF
              </button>
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden"
                onChange={(e) => { void onFileChosen(e.target.files?.[0]); e.target.value = ""; }} />
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden"
                onChange={(e) => { void onFileChosen(e.target.files?.[0]); e.target.value = ""; }} />
            </div>
            <p className="mt-2 text-xs text-slate-500">Bollette, avvisi pagoPA, F24, TARI, multe. PDF fino a 3 MB e 5 pagine.</p>

            {needConsent && (
              <div className="mt-3 rounded-xl border border-slate-300 bg-slate-50 p-4 text-sm" role="dialog" aria-labelledby="consent-title">
                <p id="consent-title" className="font-semibold">Prima di analizzare il documento</p>
                <p className="mt-1 text-slate-600">
                  Per leggerlo, il documento viene inviato al fornitore del servizio AI (oggi Anthropic, Claude). Lo Scadenziario non lo
                  conserva finché non premi Salva: a quel punto viene allegato alla scadenza nel tuo archivio privato.
                </p>
                <label className="mt-3 flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} />
                  <span>Ho capito e acconsento all’invio dei miei documenti al servizio AI.</span>
                </label>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="button-primary min-h-11" disabled={!consentChecked || working} onClick={() => void acceptConsentAndAnalyze()}>
                    Accetta e analizza
                  </button>
                  <button type="button" className="button-secondary min-h-11" onClick={() => setNeedConsent(null)}>Annulla</button>
                </div>
              </div>
            )}

            <label htmlFor="ai-text" className="mt-4 block text-sm text-slate-600">
              Oppure scrivi o detta (microfono della tastiera) la scadenza, per esempio: “assicurazione dell’auto il 15 settembre di ogni
              anno, circa 650 euro, avvisami un mese e tre giorni prima”. Con un documento, qui puoi aggiungere un’indicazione.
            </label>
            <textarea id="ai-text" ref={textRef} className="input mt-2 min-h-24" maxLength={MAX_CHARS} value={text}
              onChange={(e) => setText(e.target.value)} disabled={working} />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button type="button" className="button-primary min-h-11" onClick={() => void proposeFromText()} disabled={working}>
                {busy === "text" ? "Sto preparando la proposta…" : "✨ Compila dal testo"}
              </button>
              <span className="text-xs text-slate-500">{text.length}/{MAX_CHARS}</span>
            </div>
            {busy === "document" && <p role="status" className="mt-2 text-sm">Sto leggendo il documento…</p>}
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
            <p className="mt-2 text-xs text-slate-500">Niente viene salvato finché non premi Salva.</p>
          </div>
        )}
      </section>

      {prefill && (
        <section className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm" aria-live="polite">
          <p className="font-semibold text-amber-900">Proposta pronta: controlla i campi qui sotto e poi salva.</p>
          {doc && (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-amber-900">
              <span>
                {docMeta?.document_type ? DOC_LABELS[docMeta.document_type] : "Documento"}
                {docMeta?.issuer ? ` · ${docMeta.issuer}` : ""}: <b>{doc.name}</b> verrà allegato quando salvi.
              </span>
              <button type="button" className="inline-flex items-center gap-1 underline" onClick={() => { setDoc(null); setDocMeta(null); }}>
                <X size={14} aria-hidden /> Non allegarlo
              </button>
            </p>
          )}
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

      <DeadlineForm key={version} prefill={prefill} afterCreate={doc ? attachAfterCreate : undefined} />
    </>
  );
}
