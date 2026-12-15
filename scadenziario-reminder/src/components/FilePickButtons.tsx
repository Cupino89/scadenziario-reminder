"use client";

import { useRef, useState } from "react";
import { Camera, Upload } from "lucide-react";
import { acceptedFiles } from "@/lib/fileFormat";

type Props = {
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  label?: string;
  busyLabel?: string;
  busy?: boolean;
  onRejected?: (count: number) => void;
};

/** Zona "Aggiungi documento" (tocco o trascinamento) e pulsante "Fotografa". PDF, JPG e PNG fino a 10 MB. */
export default function FilePickButtons({ onFiles, multiple = false, disabled = false, label = "Aggiungi documento", busyLabel, busy = false, onRejected }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function take(list: FileList | null) {
    const { ok, rejected } = acceptedFiles(Array.from(list ?? []));
    if (rejected) onRejected?.(rejected);
    const chosen = multiple ? ok : ok.slice(0, 1);
    if (chosen.length) onFiles(chosen);
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <button
        type="button"
        disabled={disabled}
        onClick={() => fileInput.current?.click()}
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) take(e.dataTransfer.files); }}
        className={`flex min-h-16 flex-1 items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-3 text-left transition disabled:opacity-50 ${
          over ? "border-blue-500 bg-blue-50" : "border-slate-300 bg-white hover:border-slate-500"
        }`}
      >
        <Upload size={22} aria-hidden className="shrink-0 text-slate-600" />
        <span>
          <span className="block font-semibold">{busy && busyLabel ? busyLabel : label}</span>
          <span className="block text-xs text-slate-500">PDF, JPG o PNG · fino a 10 MB{multiple ? " · anche più file" : ""}</span>
        </span>
      </button>
      <button type="button" className="button-secondary min-h-16 justify-center sm:w-36" disabled={disabled} onClick={() => cameraInput.current?.click()}>
        <Camera size={18} aria-hidden /> Fotografa
      </button>
      <input ref={fileInput} type="file" accept="application/pdf,image/jpeg,image/png" multiple={multiple} disabled={disabled} className="hidden"
        aria-label="Scegli PDF o foto" onChange={(e) => { take(e.currentTarget.files); e.currentTarget.value = ""; }} />
      <input ref={cameraInput} type="file" accept="image/jpeg,image/png" capture="environment" disabled={disabled} className="hidden"
        aria-label="Scatta una foto" onChange={(e) => { take(e.currentTarget.files); e.currentTarget.value = ""; }} />
    </div>
  );
}
