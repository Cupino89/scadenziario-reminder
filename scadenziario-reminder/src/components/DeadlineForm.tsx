"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import type { Deadline, Entity } from "@/lib/types";
import {
  DEFAULT_REMINDER_DAYS, MAX_REMINDERS, REMINDER_PRESETS, normalizeReminderDays, parseCustomReminderDay,
  reminderDayLabel, reminderSummary, toggleReminderDay,
} from "@/lib/reminderDays";
import { buildInstallmentRows, type Plan } from "@/lib/installments";
import { formatCurrency, formatDateIT } from "@/lib/date";

const categories = ["Tasse", "Auto", "Casa", "Assicurazioni", "Documenti", "Utenze", "Altro"];

/** Valori iniziali per una scadenza NUOVA (es. proposta dell'AI). Per modificare si usa `initial`. */
export type DeadlinePrefill = Partial<{
  title: string; category: string; due_date: string | null; recurrence: string;
  recurrence_interval: number | null; recurrence_unit: string | null; amount_expected: number | null;
  notes: string | null; reminder_days: number[]; owner_id: string | null; asset_id: string | null;
}>;

/** Il minimo per mostrare una persona o un bene negli elenchi del modulo. */
type EntityChoice = { id: string; name: string; entity_type: string };

export default function DeadlineForm({ initial, prefill, afterCreate, installments, extraEntities, forceLink }: {
  initial?: Deadline;
  prefill?: DeadlinePrefill;
  /** Solo per una scadenza nuova: lavoro da fare dopo il salvataggio (es. allegare il documento letto dall'AI). */
  afterCreate?: (deadlineId: string) => Promise<void>;
  /** Piano a rate: si crea una scadenza una tantum per ogni rata scelta, con i campi comuni del modulo. */
  installments?: { plan: Plan; selected: number[] };
  /** Persone o beni appena creati fuori dal modulo (es. dalla proposta dell'AI), da mostrare negli elenchi. */
  extraEntities?: EntityChoice[];
  /** Collegamento da impostare dall'esterno; cambia oggetto per applicarlo di nuovo. */
  forceLink?: { owner_id?: string; asset_id?: string };
}) {
  const rates = !initial && installments ? installments : undefined;
  const chosen = rates ? rates.plan.installments.filter((x) => rates.selected.includes(x.number)) : [];
  const p = initial ? undefined : prefill;
  const router = useRouter();
  const [form, setForm] = useState({
    title: initial?.title ?? p?.title ?? "",
    category: initial?.category ?? (p?.category && categories.includes(p.category) ? p.category : "Tasse"),
    due_date: initial?.due_date ?? p?.due_date ?? "",
    recurrence: initial?.recurrence ?? p?.recurrence ?? "none",
    recurrence_interval: initial?.recurrence_interval?.toString() ?? p?.recurrence_interval?.toString() ?? "1",
    recurrence_unit: initial?.recurrence_unit ?? p?.recurrence_unit ?? "months",
    amount_expected: initial?.amount_expected?.toString() ?? p?.amount_expected?.toString().replace(".", ",") ?? "",
    notes: initial?.notes ?? p?.notes ?? "",
    is_active: initial?.is_active ?? true,
    entity_id: initial?.entity_id ?? "",
    owner_id: (initial as Deadline & { owner_id?: string | null })?.owner_id ?? p?.owner_id ?? "",
    asset_id: (initial as Deadline & { asset_id?: string | null })?.asset_id ?? p?.asset_id ?? "",
  });
  const [reminderDays, setReminderDays] = useState<number[]>(
    initial ? normalizeReminderDays(initial.reminder_days ?? [])
      : p?.reminder_days ? normalizeReminderDays(p.reminder_days) : DEFAULT_REMINDER_DAYS,
  );
  const [customDay, setCustomDay] = useState("");
  const [customError, setCustomError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [entities, setEntities] = useState<Entity[]>([]);
  useEffect(() => { supabase.from("entities").select("*").order("name").then(({data}) => setEntities((data ?? []) as Entity[])); }, []);
  const choices: EntityChoice[] = [
    ...entities,
    ...(extraEntities ?? []).filter((x) => !entities.some((e) => e.id === x.id)),
  ];
  useEffect(() => {
    if (!forceLink) return;
    setForm((prev) => ({
      ...prev,
      ...(forceLink.owner_id ? { owner_id: forceLink.owner_id } : {}),
      ...(forceLink.asset_id ? { asset_id: forceLink.asset_id } : {}),
    }));
  }, [forceLink]);

  function update(name: string, value: string | boolean) {
    setForm((prev) => ({ ...prev, [name]: value }));
  }

  function addCustomDay() {
    const parsed = parseCustomReminderDay(customDay);
    if ("error" in parsed) {
      setCustomError(parsed.error);
      return;
    }
    if (reminderDays.includes(parsed.day)) {
      setCustomError("Questo anticipo è già selezionato.");
      return;
    }
    if (reminderDays.length >= MAX_REMINDERS) {
      setCustomError(`Al massimo ${MAX_REMINDERS} promemoria per scadenza.`);
      return;
    }
    setReminderDays(toggleReminderDay(reminderDays, parsed.day));
    setCustomDay("");
    setCustomError("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");

    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      setMessage("Sessione scaduta.");
      setSaving(false);
      return;
    }

    if (rates) {
      await saveInstallments(auth.user.id);
      return;
    }

    if (form.recurrence === "custom" && (!Number(form.recurrence_interval) || Number(form.recurrence_interval) <= 0)) {
      setMessage("Inserisci un intervallo personalizzato valido.");
      setSaving(false);
      return;
    }

    const payload = {
      user_id: auth.user.id,
      title: form.title.trim(),
      category: form.category,
      due_date: form.due_date,
      recurrence: form.recurrence,
      recurrence_interval: form.recurrence === "custom" ? Number(form.recurrence_interval) : null,
      recurrence_unit: form.recurrence === "custom" ? form.recurrence_unit : null,
      amount_expected: form.amount_expected ? Number(form.amount_expected.replace(",", ".")) : null,
      notes: form.notes.trim() || null,
      reminder_days: normalizeReminderDays(reminderDays),
      is_active: form.is_active,
      entity_id: form.asset_id || form.owner_id || null,
      owner_id: form.owner_id || null,
      asset_id: form.asset_id || null,
    };

    const result = initial
      ? await supabase.from("deadlines").update(payload).eq("id", initial.id).is("deleted_at", null).select("id").single()
      : await supabase.from("deadlines").insert(payload).select("id").single();

    setSaving(false);
    if (result.error) {
      setMessage(`Errore: ${result.error.message}`);
      return;
    }

    const id = initial?.id ?? (result.data as { id: string }).id;
    if (!initial && afterCreate) {
      setSaving(true);
      try {
        await afterCreate(id);
      } catch {
        // La scadenza è salvata: non va ripetuto il salvataggio. Si avvisa e si prosegue.
        window.alert("Scadenza salvata, ma il documento non è stato allegato. Puoi aggiungerlo dalla pagina della scadenza.");
      } finally {
        setSaving(false);
      }
    }
    router.push(`/deadlines/${id}`);
    router.refresh();
  }

  /** Tutte le rate scelte con un solo inserimento: o si salvano tutte o nessuna. */
  async function saveInstallments(userId: string) {
    if (!rates || !chosen.length) {
      setMessage("Scegli almeno una rata da creare.");
      setSaving(false);
      return;
    }
    const rows = buildInstallmentRows({
      user_id: userId,
      title: form.title.trim(),
      category: form.category,
      notes: form.notes.trim() || null,
      reminder_days: normalizeReminderDays(reminderDays),
      is_active: form.is_active,
      owner_id: form.owner_id || null,
      asset_id: form.asset_id || null,
    }, rates.plan, rates.selected);
    const result = await supabase.from("deadlines").insert(rows).select("id");
    if (result.error) {
      setSaving(false);
      setMessage(`Errore: nessuna rata salvata. ${result.error.message}`);
      return;
    }
    const ids = (result.data ?? []).map((r) => (r as { id: string }).id);
    if (afterCreate) {
      let failed = 0;
      for (const id of ids) {
        try { await afterCreate(id); } catch { failed++; }
      }
      if (failed) {
        window.alert(`Rate salvate, ma il documento non è stato allegato a ${failed === 1 ? "una rata" : `${failed} rate`}. Puoi aggiungerlo dalla pagina della scadenza.`);
      }
    }
    setSaving(false);
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="card mt-6 space-y-5 p-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Titolo">
          <input className="input" value={form.title} onChange={(e) => update("title", e.target.value)} required />
        </Field>

        <Field label="Categoria">
          <select className="input" value={form.category} onChange={(e) => update("category", e.target.value)}>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>

        <Field label="Proprietario (facoltativo)">
          <select className="input" value={form.owner_id} onChange={(e) => update("owner_id", e.target.value)}>
            <option value="">Nessun proprietario</option>
            {choices.filter((e) => e.entity_type === "person").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </Field>

        <Field label="Bene collegato (facoltativo)">
          <select className="input" value={form.asset_id} onChange={(e) => update("asset_id", e.target.value)}>
            <option value="">Nessun bene</option>
            {choices.filter((e) => e.entity_type !== "person").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          {choices.length === 0 && <span className="mt-1 block text-xs text-slate-500">Puoi aggiungere persone e beni dalla sezione Persone e beni.</span>}
        </Field>

        {rates ? (
          <div className="rounded-xl bg-slate-50 p-3 text-sm md:col-span-2">
            <p className="font-medium">Date e importi: dalle rate scelte sopra</p>
            {chosen.length ? (
              <ul className="mt-1 text-slate-600">
                {chosen.map((x) => (
                  <li key={x.number}>Rata {x.number} di {rates.plan.installments.length}: {formatDateIT(x.due_date)} · {formatCurrency(x.amount)}</li>
                ))}
              </ul>
            ) : <p className="mt-1 text-amber-800">Nessuna rata scelta.</p>}
            <p className="mt-1 text-xs text-slate-500">Ogni rata diventa una scadenza a sé, con il titolo &quot;… – rata n di {rates.plan.installments.length}&quot;. Gli altri campi valgono per tutte.</p>
          </div>
        ) : (
          <>
          <Field label="Data scadenza">
            <input className="input" type="date" value={form.due_date} onChange={(e) => update("due_date", e.target.value)} required />
          </Field>

          <Field label="Ricorrenza">
            <select className="input" value={form.recurrence} onChange={(e) => update("recurrence", e.target.value)}>
              <option value="none">Una tantum</option>
              <option value="monthly">Mensile</option>
              <option value="quarterly">Trimestrale</option>
              <option value="semiannual">Semestrale</option>
              <option value="yearly">Annuale</option>
              <option value="custom">Personalizzata</option>
            </select>
          </Field>

          {form.recurrence === "custom" && (
            <>
              <Field label="Ogni">
                <input
                  className="input"
                  type="number"
                  min="1"
                  value={form.recurrence_interval}
                  onChange={(e) => update("recurrence_interval", e.target.value)}
                  required
                />
              </Field>

              <Field label="Unità">
                <select className="input" value={form.recurrence_unit} onChange={(e) => update("recurrence_unit", e.target.value)}>
                  <option value="days">Giorni</option>
                  <option value="weeks">Settimane</option>
                  <option value="months">Mesi</option>
                  <option value="years">Anni</option>
                </select>
              </Field>
            </>
          )}

          <Field label="Importo previsto">
            <input className="input" inputMode="decimal" value={form.amount_expected} onChange={(e) => update("amount_expected", e.target.value)} placeholder="Es. 250,00" />
          </Field>
          </>
        )}

      </div>

      <fieldset>
        <legend className="mb-2 block text-sm font-medium">Promemoria, quanto prima avvisarti</legend>
        <div className="flex flex-wrap gap-2">
          {[...REMINDER_PRESETS, ...reminderDays.filter((d) => !(REMINDER_PRESETS as readonly number[]).includes(d))]
            .sort((a, b) => b - a)
            .map((day) => {
              const on = reminderDays.includes(day);
              const custom = !(REMINDER_PRESETS as readonly number[]).includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={on}
                  aria-label={custom ? `${reminderDayLabel(day)}, personalizzato: tocca per toglierlo` : undefined}
                  onClick={() => setReminderDays(toggleReminderDay(reminderDays, day))}
                  disabled={!on && reminderDays.length >= MAX_REMINDERS}
                  className={`min-h-11 rounded-full border px-4 text-sm font-medium transition ${
                    on ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
                  } disabled:opacity-40`}
                >
                  {on ? "✓ " : ""}{reminderDayLabel(day)}{custom ? " ×" : ""}
                </button>
              );
            })}
        </div>
        <div className="mt-3 flex flex-wrap items-start gap-2">
          <label className="sr-only" htmlFor="custom-reminder">Anticipo personalizzato in giorni</label>
          <input
            id="custom-reminder"
            className="input w-40"
            type="number"
            inputMode="numeric"
            min={0}
            max={365}
            step={1}
            placeholder="Altro, in giorni"
            value={customDay}
            onChange={(e) => { setCustomDay(e.target.value); setCustomError(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustomDay(); } }}
          />
          <button type="button" className="button-secondary min-h-11" onClick={addCustomDay}>+ Personalizzato</button>
        </div>
        {customError && <p className="mt-1 text-sm text-red-600">{customError}</p>}
        <p className="mt-2 text-sm text-slate-500" aria-live="polite">{reminderSummary(reminderDays)}</p>
      </fieldset>

      <Field label="Note">
        <textarea className="input min-h-28" value={form.notes} onChange={(e) => update("notes", e.target.value)} />
      </Field>

      <label className="flex items-center gap-3">
        <input type="checkbox" checked={form.is_active} onChange={(e) => update("is_active", e.target.checked)} />
        <span className="font-medium">Scadenza attiva</span>
      </label>

      {message && <p className="text-sm text-red-600">{message}</p>}

      <div className="flex gap-3">
        <button className="button-primary" disabled={saving || (!!rates && !chosen.length)}>
          {saving ? "Salvataggio…" : rates ? (chosen.length === 1 ? "Crea 1 scadenza" : `Crea ${chosen.length} scadenze`) : "Salva"}
        </button>
        <button type="button" className="button-secondary" onClick={() => router.back()}>Annulla</button>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}

