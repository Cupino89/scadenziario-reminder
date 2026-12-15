"use client";

import DocumentPicker from "@/components/DocumentPicker";
import FilePickButtons from "@/components/FilePickButtons";
import { useEffect, useState } from "react";
import Image from "next/image";
import { Paperclip, Download, Eye, FileText, Image as ImageIcon, Pencil, Trash2, X } from "lucide-react";
import { fileKind, formatSize } from "@/lib/fileFormat";
import { supabase } from "@/lib/supabase";
import type { Attachment } from "@/lib/types";
import { DOCUMENT_TYPES, addDocument, documentError, documentUrl, uploadDocument, validateDocument } from "@/lib/attachments";

export default function AttachmentPanel({ deadlineId, occurrenceId, paymentId = null, title = "Documenti", disabled = false }: {
  deadlineId: string; occurrenceId: string; paymentId?: string | null; title?: string; disabled?: boolean;
}) {
  const [items, setItems] = useState<Attachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState(paymentId ? "receipt" : "notice");
  const [progress, setProgress] = useState("");
  const [editing, setEditing] = useState<Attachment | null>(null);
  const [replacement, setReplacement] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ url: string; item: Attachment } | null>(null);
  const [openLink, setOpenLink] = useState<{ url: string; name: string; download: boolean } | null>(null);
  const locked = busy || disabled;

  async function load() {
    let query = supabase.from("attachments").select("*").eq("occurrence_id", occurrenceId);
    query = paymentId ? query.eq("payment_id", paymentId) : query.is("payment_id", null);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) setMessage(`Impossibile caricare i documenti: ${error.message}`);
    else setItems((data ?? []) as Attachment[]);
    setLoading(false);
  }
  useEffect(() => { void load(); }, [occurrenceId, paymentId]);
  useEffect(() => {
    if (!openLink && !preview) return;
    const timer = setTimeout(() => { setOpenLink(null); setPreview(null); }, 240000);
    return () => clearTimeout(timer);
  }, [openLink, preview]);

  // Il caricamento parte appena si scelgono i file: niente pulsante "Carica".
  async function upload(files: File[]) {
    if (locked || !files.length) return;
    setBusy(true); setMessage("");
    let count = 0;
    try {
      files.forEach(validateDocument);
      for (const file of files) {
        setProgress(files.length > 1 ? `Caricamento ${count + 1} di ${files.length}…` : "Caricamento…");
        await addDocument(file, deadlineId, occurrenceId, paymentId, kind);
        count++;
      }
      setMessage(count === 1 ? "Documento caricato." : `${count} documenti caricati.`);
    } catch (error) {
      const left = files.slice(count).map((f) => f.name).join(", ");
      setMessage(`${count ? `${count} caricati. ` : ""}${documentError(error)}${left ? ` Non caricati: ${left}.` : ""}`);
    } finally {
      setProgress("");
      await load(); setBusy(false);
    }
  }

  async function remove(item: Attachment) {
    if (locked || !window.confirm(`Eliminare il documento “${item.display_name}”?`)) return;
    setBusy(true); setMessage(""); setOpenLink(null); setPreview(null);
    try {
      // Remove metadata first: if it fails, the document remains usable.
      const { error } = await supabase.from("attachments").delete().eq("id", item.id).select("id").single();
      if (error) throw error;
      const { error: fileError } = await supabase.storage.from("receipts").remove([item.storage_path]);
      setMessage(fileError ? "Documento rimosso dall’elenco. La pulizia del file archiviato non è riuscita." : "Documento eliminato.");
      if (editing?.id === item.id) setEditing(null);
    } catch (error) { setMessage(documentError(error)); }
    finally { await load(); setBusy(false); }
  }

  async function saveEdit() {
    if (!editing || locked || !editing.display_name.trim()) return;
    setBusy(true); setMessage(""); setPreview(null); setOpenLink(null);
    let uploaded: Awaited<ReturnType<typeof uploadDocument>> | null = null;
    let committed = false;
    try {
      if (replacement) uploaded = await uploadDocument(replacement, deadlineId);
      const { error } = await supabase.from("attachments").update({
        display_name: editing.display_name.trim(), description: editing.description?.trim() || null,
        document_type: editing.document_type,
        ...(uploaded ? { storage_path: uploaded.storage_path, mime_type: uploaded.mime_type, size_bytes: uploaded.size_bytes } : {}),
      }).eq("id", editing.id).select("id").single();
      if (error) throw error;
      committed = true;
      const cleanup = uploaded ? await supabase.storage.from("receipts").remove([editing.storage_path]) : null;
      setEditing(null); setReplacement(null);
      setMessage(cleanup?.error ? "Documento aggiornato. La pulizia della vecchia copia non è riuscita." : "Documento aggiornato.");
    } catch (error) {
      if (uploaded && !committed) {
        const check = await supabase.from("attachments").select("storage_path").eq("id", editing.id).single();
        if (!check.error && check.data.storage_path !== uploaded.storage_path) await supabase.storage.from("receipts").remove([uploaded.storage_path]);
      }
      setMessage(documentError(error));
    } finally { await load(); setBusy(false); }
  }

  async function open(item: Attachment, download = false) {
    setBusy(true); setMessage(""); setOpenLink(null);
    try {
      const url = await documentUrl(item, download);
      if (!download && item.mime_type?.startsWith("image/")) setPreview({ url, item });
      else setOpenLink({ url, name: item.display_name, download });
    } catch (error) { setMessage(documentError(error)); }
    finally { setBusy(false); }
  }

  return <section className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4" aria-label={title}>
    <h3 className="flex items-center gap-2 font-semibold"><Paperclip size={17} />{title} <span className="text-sm font-normal text-slate-500">({items.length})</span></h3>
    {loading && <p className="mt-2 text-sm">Caricamento documenti…</p>}
    {!loading && !items.length && <p className="mt-2 text-sm text-slate-500">Nessun documento allegato.</p>}
    <ul className="mt-3 space-y-2">{items.map(item => {
      const isPdf = fileKind(item.mime_type, item.display_name) === "pdf";
      const iconButton = "rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40";
      return <li key={item.id} className="flex items-center gap-3 rounded-xl bg-white p-3 shadow-sm">
        <button type="button" disabled={locked} onClick={() => open(item)} aria-label={`Apri ${item.display_name}`}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${isPdf ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-700"}`}>
          {isPdf ? <FileText size={22} aria-hidden /> : <ImageIcon size={22} aria-hidden />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium" title={item.display_name}>{item.display_name}</p>
          <p className="text-xs text-slate-500">{DOCUMENT_TYPES[item.document_type as keyof typeof DOCUMENT_TYPES] ?? item.document_type} · {new Date(item.created_at).toLocaleDateString("it-IT")}{item.size_bytes != null ? ` · ${formatSize(item.size_bytes)}` : ""}</p>
          {item.description && <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-xs text-slate-600">{item.description}</p>}
        </div>
        <div className="flex shrink-0 items-center">
          <button type="button" className={iconButton} disabled={locked} onClick={() => open(item)} aria-label={`Apri ${item.display_name}`} title="Apri"><Eye size={18} aria-hidden /></button>
          <button type="button" className={iconButton} disabled={locked} onClick={() => open(item, true)} aria-label={`Scarica ${item.display_name}`} title="Scarica"><Download size={18} aria-hidden /></button>
          <button type="button" className={iconButton} disabled={locked} onClick={() => { setEditing({ ...item }); setReplacement(null); }} aria-label={`Modifica ${item.display_name}`} title="Modifica"><Pencil size={18} aria-hidden /></button>
          <button type="button" className={`${iconButton} text-red-600 hover:text-red-700`} disabled={locked} onClick={() => remove(item)} aria-label={`Elimina ${item.display_name}`} title="Elimina"><Trash2 size={18} aria-hidden /></button>
        </div>
      </li>;
    })}</ul>
    {editing && <div className="mt-3 space-y-3 rounded-lg border bg-white p-3">
      <label className="block text-sm">Nome documento<input className="input mt-1" maxLength={255} value={editing.display_name} onChange={e => setEditing({ ...editing, display_name: e.target.value })} disabled={locked} /></label>
      <label className="block text-sm">Tipo<select className="input mt-1" value={editing.document_type} onChange={e => setEditing({ ...editing, document_type: e.target.value })} disabled={locked}>{Object.entries(DOCUMENT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="block text-sm">Descrizione<textarea className="input mt-1" maxLength={2000} value={editing.description ?? ""} onChange={e => setEditing({ ...editing, description: e.target.value })} disabled={locked} /></label>
      <p className="text-sm font-medium">Sostituisci file (facoltativo)</p>
      <DocumentPicker files={replacement ? [replacement] : []} onChange={selected => setReplacement(selected[0] ?? null)} disabled={locked} />
      <div className="flex gap-2"><button type="button" className="button-primary" disabled={locked || !editing.display_name.trim()} onClick={saveEdit}>Salva documento</button><button type="button" className="button-secondary" disabled={locked} onClick={() => setEditing(null)}>Annulla</button></div>
    </div>}
    <div className="mt-4 space-y-3">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Tipo del documento da aggiungere</legend>
        <div className="flex flex-wrap gap-2">
          {Object.entries(DOCUMENT_TYPES).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={kind === value} disabled={locked} onClick={() => setKind(value)}
              className={`min-h-10 rounded-full border px-3 text-sm font-medium transition ${kind === value ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"} disabled:opacity-50`}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <FilePickButtons multiple disabled={locked} busy={busy && !!progress} busyLabel={progress}
        label={`Aggiungi ${(DOCUMENT_TYPES[kind as keyof typeof DOCUMENT_TYPES] ?? "documento").toLowerCase()}`}
        onFiles={(selected) => void upload(selected)}
        onRejected={(n) => setMessage(n === 1 ? "Un file non è stato aggiunto: sono ammessi solo PDF, JPG e PNG." : `${n} file non aggiunti: sono ammessi solo PDF, JPG e PNG.`)} />
      <p className="text-xs text-slate-500">Il caricamento parte subito. Nome e descrizione si cambiano poi con la matita.</p>
    </div>
    {message && <p role="status" className="mt-3 text-sm text-slate-700">{message}</p>}
    {openLink && <p className="mt-3 text-sm"><a className="font-semibold text-blue-700 underline" href={openLink.url} target="_blank" rel="noopener noreferrer">{openLink.download ? "Scarica" : "Apri PDF"}: {openLink.name}</a><span className="block text-xs text-slate-500">Link temporaneo pronto.</span></p>}
    {preview && <div className="mt-4 rounded-lg bg-white p-3"><button type="button" className="button-secondary mb-2" onClick={() => setPreview(null)}><X size={15} />Chiudi anteprima</button><Image src={preview.url} alt={preview.item.display_name} width={1000} height={1000} unoptimized className="h-auto max-h-[70vh] w-full object-contain" /></div>}
  </section>;
}
