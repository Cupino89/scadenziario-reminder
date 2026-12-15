"use client";

import { useState } from "react";
import { FileText, Image as ImageIcon, X } from "lucide-react";
import FilePickButtons from "@/components/FilePickButtons";
import { fileKind, formatSize } from "@/lib/fileFormat";

type Props = {
  files: File[];
  onChange: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
};

/** Selezione di file da caricare dopo (es. ricevute del pagamento, sostituzione di un documento). */
export default function DocumentPicker({ files, onChange, multiple = false, disabled = false }: Props) {
  const [notice, setNotice] = useState("");
  return (
    <div className="space-y-2">
      <FilePickButtons
        multiple={multiple}
        disabled={disabled}
        label={multiple ? "Aggiungi documenti" : "Scegli il file"}
        onFiles={(selected) => { setNotice(""); onChange(multiple ? [...files, ...selected] : selected); }}
        onRejected={(n) => setNotice(n === 1 ? "Un file non è stato aggiunto: sono ammessi solo PDF, JPG e PNG." : `${n} file non aggiunti: sono ammessi solo PDF, JPG e PNG.`)}
      />
      {notice && <p className="text-sm text-amber-800">{notice}</p>}
      {files.length > 0 && (
        <ul className="space-y-1">
          {files.map((file, index) => {
            const kind = fileKind(file.type, file.name);
            return (
              <li key={index} className="flex items-center gap-3 rounded-lg bg-white px-3 py-2 text-sm">
                {kind === "pdf" ? <FileText size={18} aria-hidden className="shrink-0 text-red-700" /> : <ImageIcon size={18} aria-hidden className="shrink-0 text-blue-700" />}
                <span className="min-w-0 flex-1 truncate">{file.name}</span>
                <span className="shrink-0 text-xs text-slate-500">{formatSize(file.size)}</span>
                <button type="button" className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900" disabled={disabled}
                  aria-label={`Togli ${file.name} dalla selezione`} onClick={() => onChange(files.filter((_, i) => i !== index))}>
                  <X size={16} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
