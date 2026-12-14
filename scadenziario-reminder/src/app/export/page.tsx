"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import AuthGuard from "@/components/AuthGuard";
import AppShell from "@/components/AppShell";
import { createFullExport, saveFile, type ExportProgress } from "@/lib/exportData";

type Done = {
  fileName: string;
  blob: Blob;
  counts: { deadlines: number; payments: number; documents: number; included: number; orphans: number };
  problems: string[];
};

function progressText(p: ExportProgress | null) {
  if (!p) return "";
  if (p.phase === "dati") return "Leggo scadenze, pagamenti e documenti…";
  if (p.phase === "documenti") return p.total ? `Scarico i documenti: ${p.done} di ${p.total}…` : "Nessun documento da scaricare…";
  return "Preparo l’archivio…";
}

function sizeText(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

export default function ExportPage() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true);
    setError("");
    setDone(null);
    try {
      const result = await createFullExport(setProgress);
      setDone(result);
      saveFile(result.blob, result.fileName);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Esportazione non riuscita. Riprova.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <AuthGuard>
      <AppShell>
        <h1 className="text-3xl font-bold">Esporta</h1>
        <p className="mt-2 text-slate-500">
          Scarica una copia completa dei tuoi dati in un unico file ZIP, da conservare o da aprire con Excel.
        </p>

        <div className="card mt-5 p-5">
          <h2 className="text-lg font-semibold">Cosa contiene</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
            <li>Scadenze (anche quelle nel cestino), occorrenze, pagamenti, documenti e persone e beni, in fogli CSV che Excel apre già divisi in colonne.</li>
            <li>Un riepilogo del totale pagato per anno e categoria.</li>
            <li>Tutte le ricevute e i documenti, in una cartella per scadenza.</li>
            <li>Un file con tutti i dati in formato tecnico, utile per un eventuale ripristino.</li>
          </ul>
          <p className="mt-3 text-sm text-slate-500">
            L’archivio viene creato su questo dispositivo: i dati non passano da altri servizi. Conservalo in un posto sicuro,
            perché contiene importi e ricevute.
          </p>
          <button className="button-primary mt-4" disabled={busy} onClick={() => void start()}>
            <Download size={18} /> {busy ? "Esportazione in corso…" : "Scarica l’archivio completo"}
          </button>
          {busy && <p role="status" className="mt-3 text-sm text-slate-600">{progressText(progress)}</p>}
          {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
        </div>

        {done && (
          <div className="card mt-5 p-5">
            <h2 className="text-lg font-semibold">Archivio pronto</h2>
            <p className="mt-2 text-sm text-slate-600">
              {done.fileName} · {sizeText(done.blob.size)} · {done.counts.deadlines} scadenze, {done.counts.payments} pagamenti,{" "}
              {done.counts.included} documenti su {done.counts.documents}
              {done.counts.orphans ? `, più ${done.counts.orphans} file non collegati` : ""}.
            </p>
            {done.problems.length > 0 && (
              <div role="alert" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
                <p className="font-semibold">Alcuni file non sono stati scaricati e mancano nell’archivio:</p>
                <ul className="mt-1 list-disc pl-5">
                  {done.problems.map((p) => <li key={p}>{p}</li>)}
                </ul>
                <p className="mt-1">Sono elencati anche nel file LEGGIMI. Riprova più tardi per includerli.</p>
              </div>
            )}
            <button className="button-secondary mt-4" onClick={() => saveFile(done.blob, done.fileName)}>
              <Download size={18} /> Scarica di nuovo
            </button>
          </div>
        )}
      </AppShell>
    </AuthGuard>
  );
}
