"use client";

import { useState } from "react";
import { Car, Check, Home, User } from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  ASSET_KIND_LABELS, similarAssets, similarPeople,
  type AssetSuggestion, type EntityLite, type Suggestions,
} from "@/lib/entityMatch";

type Props = {
  suggestions: Suggestions;
  /** Persone e beni già presenti, per proporre quello esistente invece di creare un doppione. */
  entities: readonly EntityLite[];
  onLink: (role: "owner" | "asset", entity: EntityLite) => void;
};

/**
 * Intestatario o bene letti dall'AI ma non presenti in elenco: si propone di aggiungerli (nome modificabile)
 * e collegarli alla scadenza, oppure di collegare quello simile già presente, oppure di lasciare vuoto.
 */
export default function EntitySuggestions({ suggestions, entities, onLink }: Props) {
  if (!suggestions.owner && !suggestions.asset) return null;
  return (
    <div className="mt-3 space-y-2">
      {suggestions.owner && <OwnerCard suggestion={suggestions.owner.name} entities={entities} onLink={(e) => onLink("owner", e)} />}
      {suggestions.asset && <AssetCard suggestion={suggestions.asset} entities={entities} onLink={(e) => onLink("asset", e)} />}
    </div>
  );
}

async function createEntity(name: string, entity_type: string, description: string | null): Promise<EntityLite> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Sessione scaduta.");
  const { data, error } = await supabase
    .from("entities")
    .insert({ user_id: auth.user.id, name, entity_type, description })
    .select("id, name, entity_type, description")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Salvataggio non riuscito.");
  return data as EntityLite;
}

function Done({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" role="status">
      <Check size={18} aria-hidden /> {text}
    </p>
  );
}

function OwnerCard({ suggestion, entities, onLink }: { suggestion: string; entities: readonly EntityLite[]; onLink: (e: EntityLite) => void }) {
  const [name, setName] = useState(suggestion);
  const [state, setState] = useState<"open" | "busy" | "dismissed">("open");
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const matches = similarPeople(suggestion, entities);

  function link(e: EntityLite, created: boolean) {
    onLink(e);
    setDone(`${e.name} ${created ? "aggiunto alle tue persone e " : ""}collegato come proprietario.`);
  }
  async function add() {
    const clean = name.replace(/\s+/g, " ").trim();
    if (!clean) { setError("Scrivi il nome."); return; }
    // Se nel frattempo il nome coincide con una persona già presente, si collega quella.
    const same = similarPeople(clean, entities).find((m) => m.reason === "stesso nome");
    if (same) { link(same.entity, false); return; }
    setState("busy"); setError("");
    try { link(await createEntity(clean.slice(0, 120), "person", null), true); }
    catch (e) { setError((e as Error).message); setState("open"); }
  }

  if (done) return <Done text={done} />;
  if (state === "dismissed") return null;
  return (
    <div className="rounded-xl border border-amber-200 bg-white p-3 text-sm text-slate-800">
      <p className="flex items-center gap-2 font-semibold"><User size={18} aria-hidden /> Intestatario: non è tra le tue persone</p>
      {matches.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-slate-600">Forse è già tra le tue persone:</span>
          {matches.map((m) => (
            <button key={m.entity.id} type="button" className="button-secondary min-h-10" onClick={() => link(m.entity, false)}>
              Sì, è {m.entity.name}
            </button>
          ))}
        </div>
      )}
      <label className="mt-2 block">
        <span className="text-xs text-slate-600">Nome da aggiungere</span>
        <input className="input mt-1" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="button-primary min-h-10" disabled={state === "busy"} onClick={() => void add()}>
          {state === "busy" ? "Aggiungo…" : "Aggiungi e collega"}
        </button>
        <button type="button" className="button-secondary min-h-10" disabled={state === "busy"} onClick={() => setState("dismissed")}>Lascia vuoto</button>
      </div>
      {error && <p className="mt-2 text-red-700" role="alert">{error}</p>}
    </div>
  );
}

function AssetCard({ suggestion, entities, onLink }: { suggestion: AssetSuggestion; entities: readonly EntityLite[]; onLink: (e: EntityLite) => void }) {
  const [kind, setKind] = useState<AssetSuggestion["kind"]>(suggestion.kind);
  const [name, setName] = useState(suggestion.name);
  const [detail, setDetail] = useState(suggestion.detail ?? "");
  const [state, setState] = useState<"open" | "busy" | "dismissed">("open");
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const matches = similarAssets(suggestion, entities);
  const Icon = kind === "vehicle" ? Car : Home;

  function link(e: EntityLite, created: boolean) {
    onLink(e);
    setDone(`${e.name} ${created ? "aggiunto ai tuoi beni e " : ""}collegato alla scadenza.`);
  }
  async function add() {
    const clean = name.replace(/\s+/g, " ").trim();
    if (!clean) { setError("Scrivi il nome del bene."); return; }
    const candidate = { kind, name: clean, detail: detail.trim() || null };
    const same = similarAssets(candidate, entities).find((m) => m.reason === "stesso nome" || m.reason === "stessa targa");
    if (same) { link(same.entity, false); return; }
    setState("busy"); setError("");
    try { link(await createEntity(clean.slice(0, 120), kind, candidate.detail?.slice(0, 500) ?? null), true); }
    catch (e) { setError((e as Error).message); setState("open"); }
  }

  if (done) return <Done text={done} />;
  if (state === "dismissed") return null;
  return (
    <div className="rounded-xl border border-amber-200 bg-white p-3 text-sm text-slate-800">
      <p className="flex items-center gap-2 font-semibold"><Icon size={18} aria-hidden /> Bene: non è tra i tuoi beni</p>
      {matches.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-slate-600">Forse è già tra i tuoi beni:</span>
          {matches.map((m) => (
            <button key={m.entity.id} type="button" className="button-secondary min-h-10" onClick={() => link(m.entity, false)}>
              Sì, è {m.entity.name}
            </button>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Tipo di bene">
        {(Object.keys(ASSET_KIND_LABELS) as AssetSuggestion["kind"][]).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
            className={`min-h-10 rounded-full border px-3 text-sm font-medium transition ${kind === k ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"}`}>
            {ASSET_KIND_LABELS[k]}
          </button>
        ))}
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs text-slate-600">Nome</span>
          <input className="input mt-1" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className="text-xs text-slate-600">{kind === "vehicle" ? "Targa (facoltativa)" : "Indirizzo (facoltativo)"}</span>
          <input className="input mt-1" value={detail} maxLength={200} onChange={(e) => setDetail(e.target.value)} />
        </label>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="button-primary min-h-10" disabled={state === "busy"} onClick={() => void add()}>
          {state === "busy" ? "Aggiungo…" : "Aggiungi e collega"}
        </button>
        <button type="button" className="button-secondary min-h-10" disabled={state === "busy"} onClick={() => setState("dismissed")}>Lascia vuoto</button>
      </div>
      {error && <p className="mt-2 text-red-700" role="alert">{error}</p>}
    </div>
  );
}
