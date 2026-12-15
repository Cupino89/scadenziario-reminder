"use client";

import { useRef, useState } from "react";
import { Camera, FileText, Images } from "lucide-react";
import { classifyFile, documentAccept, rejectedMessage } from "@/lib/fileFormat";
import { convertToJpeg } from "@/lib/documentPrep";

type Props = {
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  /** false per l'AI, che legge solo foto e PDF. */
  allowWord?: boolean;
  /** Titolo sopra i pulsanti, es. "Aggiungi ricevuta". */
  label?: string;
  busy?: boolean;
  busyLabel?: string;
};

/**
 * Tre pulsanti distinti, così il telefono non mostra il menu "Fotocamera / File":
 * Fotocamera (scatta subito), Galleria (solo immagini), Documento (PDF e Word: l'unico che apre l'archivio).
 * Sul computer si possono anche trascinare i file sui pulsanti.
 * Le foto HEIC/WEBP vengono convertite in JPG; i formati non ammessi sono scartati con un avviso.
 */
export default function FilePickButtons({ onFiles, multiple = false, disabled = false, allowWord = true, label, busy = false, busyLabel }: Props) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const documents = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [converting, setConverting] = useState(false);
  const [notice, setNotice] = useState("");
  const off = disabled || busy || converting;

  async function take(list: FileList | null) {
    const picked = Array.from(list ?? []);
    const chosen = multiple ? picked : picked.slice(0, 1);
    if (!chosen.length) return;
    setNotice("");
    const ok: File[] = [];
    const rejected: string[] = [];
    const errors: string[] = [];
    for (const file of chosen) {
      const what = classifyFile(file, allowWord);
      if (what === "ok") ok.push(file);
      else if (what === "reject") rejected.push(file.name);
      else {
        setConverting(true);
        try { ok.push(await convertToJpeg(file)); }
        catch (e) { errors.push((e as Error).message); }
        finally { setConverting(false); }
      }
    }
    setNotice([rejectedMessage(rejected, allowWord), ...errors].filter(Boolean).join(" "));
    if (ok.length) onFiles(ok);
  }

  const tile = "flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border bg-white px-2 py-3 text-sm font-medium text-slate-800 transition hover:border-slate-500 active:bg-slate-50 disabled:opacity-50";
  const pick = (input: React.RefObject<HTMLInputElement | null>) => () => input.current?.click();
  // take() copia subito l'elenco dei file, quindi si può svuotare il campo per poter riscegliere lo stesso file.
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => { void take(e.currentTarget.files); e.currentTarget.value = ""; };
  const status = converting ? "Preparo la foto…" : busy && busyLabel ? busyLabel : "";

  return (
    <div className="space-y-2">
      {label && <p className="text-sm font-medium">{label}</p>}
      <div
        onDragOver={(e) => { e.preventDefault(); if (!off) setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!off) void take(e.dataTransfer.files); }}
        className={`grid grid-cols-3 gap-2 rounded-2xl p-1 transition [@media(pointer:fine)]:grid-cols-2 ${over ? "bg-blue-50 outline-dashed outline-2 outline-blue-500" : ""}`}
      >
        {/* Sul computer la fotocamera non serve: si nasconde quando il puntatore è un mouse. */}
        <button type="button" className={`${tile} border-slate-300 [@media(pointer:fine)]:hidden`} disabled={off} onClick={pick(camera)}>
          <Camera size={22} aria-hidden className="text-slate-700" /> Fotocamera
        </button>
        <button type="button" className={`${tile} border-slate-300`} disabled={off} onClick={pick(gallery)}>
          <Images size={22} aria-hidden className="text-slate-700" /> Galleria
        </button>
        <button type="button" className={`${tile} border-slate-300`} disabled={off} onClick={pick(documents)}>
          <FileText size={22} aria-hidden className="text-slate-700" /> Documento
        </button>
      </div>
      <p className="text-xs text-slate-500">
        {allowWord ? "Foto, PDF o Word" : "Foto o PDF"} · fino a 10 MB{multiple ? " · anche più file" : ""}
        <span className="hidden [@media(pointer:fine)]:inline"> · puoi anche trascinarli qui</span>
      </p>
      {status && <p className="text-sm font-medium text-slate-700" role="status">{status}</p>}
      {notice && <p className="text-sm text-amber-800" role="alert">{notice}</p>}
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Scatta una foto" onChange={onChange} />
      <input ref={gallery} type="file" accept="image/*" multiple={multiple} className="hidden" aria-label="Scegli dalla galleria" onChange={onChange} />
      <input ref={documents} type="file" accept={documentAccept(allowWord)} multiple={multiple} className="hidden"
        aria-label={allowWord ? "Scegli un PDF o un file Word" : "Scegli un PDF"} onChange={onChange} />
    </div>
  );
}
