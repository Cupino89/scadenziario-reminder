"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Car, Home, Plus, Sparkles, X } from "lucide-react";
import AuthGuard from "@/components/AuthGuard";
import AppShell from "@/components/AppShell";
import PushSettings from "@/components/PushSettings";
import { supabase } from "@/lib/supabase";
import {
  ASSET_KINDS, FAMILY_ROLES, buildEntities, summaryText, withoutExisting,
  type Asset, type AssetKind, type FamilyMember, type FamilyRole, type NewEntity,
} from "@/lib/onboarding";

const STEPS = ["Benvenuto", "Persone", "Beni", "Notifiche", "Fatto"];

async function markOnboarding(skipped: boolean) {
  const { data } = await supabase.auth.getUser();
  if (!data.user) return;
  await supabase
    .from("user_onboarding")
    .upsert({ user_id: data.user.id, skipped, completed_at: new Date().toISOString() }, { onConflict: "user_id" });
}

export default function WelcomePage() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [self, setSelf] = useState("");
  const [family, setFamily] = useState<FamilyMember[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [saved, setSaved] = useState<NewEntity[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function skip() {
    setBusy(true);
    await markOnboarding(true);
    router.replace("/dashboard");
  }

  async function saveEntities() {
    setBusy(true);
    setError("");
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) throw new Error("Sessione scaduta: accedi di nuovo.");
      const { data: existing, error: readError } = await supabase.from("entities").select("name, entity_type");
      if (readError) throw new Error("Impossibile leggere persone e beni. Riprova.");
      const rows = withoutExisting(buildEntities({ self, family, assets }), existing ?? []);
      if (rows.length) {
        const { error: insertError } = await supabase.from("entities").insert(rows.map((r) => ({ ...r, user_id: auth.user!.id })));
        if (insertError) throw new Error("Salvataggio non riuscito. Riprova.");
      }
      setSaved(rows);
      setStep(3);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    await markOnboarding(false);
    setBusy(false);
    setStep(4);
  }

  const updateFamily = (i: number, name: string) => setFamily((xs) => xs.map((x, j) => (j === i ? { ...x, name } : x)));
  const updateAsset = (i: number, patch: Partial<Asset>) => setAssets((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <AuthGuard>
      <AppShell>
        <ol className="flex flex-wrap gap-2 text-xs" aria-label="Passi della guida">
          {STEPS.map((s, i) => (
            <li key={s} aria-current={i === step ? "step" : undefined}
              className={`rounded-full px-3 py-1 ${i === step ? "bg-slate-900 text-white" : i < step ? "bg-slate-200 text-slate-700" : "bg-slate-100 text-slate-500"}`}>
              {i + 1}. {s}
            </li>
          ))}
        </ol>

        <section className="card mt-5 p-5">
          {step === 0 && (
            <>
              <h1 className="text-2xl font-bold">Benvenuto nello Scadenziario</h1>
              <p className="mt-2 text-slate-600">
                In due minuti prepariamo l’app per te: chi sei, le persone di cui gestisci le scadenze e i tuoi beni (casa, auto).
                Così l’AI potrà collegare da sola bollette, assicurazioni e tasse alla persona o al bene giusto.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <button type="button" className="button-primary min-h-11" onClick={() => setStep(1)}>Iniziamo</button>
                <button type="button" className="button-secondary min-h-11" onClick={() => void skip()} disabled={busy}>Salta, lo farò dopo</button>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <h1 className="text-2xl font-bold">Le persone</h1>
              <label className="mt-4 block text-sm font-medium" htmlFor="self">Il tuo nome</label>
              <input id="self" className="input mt-1" value={self} maxLength={120} placeholder="Nome e cognome" onChange={(e) => setSelf(e.target.value)} />
              <p className="mt-5 text-sm font-medium">Gestisci scadenze anche per altre persone?</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {FAMILY_ROLES.map((r) => (
                  <button key={r.role} type="button" className="button-secondary min-h-11"
                    onClick={() => setFamily((xs) => [...xs, { role: r.role as FamilyRole, name: "" }])}>
                    <Plus size={16} aria-hidden /> {r.label}
                  </button>
                ))}
              </div>
              {family.length > 0 && (
                <ul className="mt-4 space-y-2">
                  {family.map((m, i) => {
                    const role = FAMILY_ROLES.find((r) => r.role === m.role)!;
                    return (
                      <li key={i} className="flex items-center gap-2">
                        <span className="w-32 shrink-0 text-sm text-slate-600">{role.label}</span>
                        <input className="input" value={m.name} maxLength={120} placeholder={role.placeholder}
                          aria-label={`${role.label}: nome`} onChange={(e) => updateFamily(i, e.target.value)} />
                        <button type="button" className="button-secondary min-h-11 px-3" aria-label={`Togli ${role.label}`}
                          onClick={() => setFamily((xs) => xs.filter((_, j) => j !== i))}><X size={16} aria-hidden /></button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-6 flex flex-wrap gap-2">
                <button type="button" className="button-secondary min-h-11" onClick={() => setStep(0)}>Indietro</button>
                <button type="button" className="button-primary min-h-11" onClick={() => setStep(2)}>Avanti</button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h1 className="text-2xl font-bold">I tuoi beni</h1>
              <p className="mt-2 text-slate-600">Basta un nome riconoscibile. Indirizzo e targa sono facoltativi.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {ASSET_KINDS.map((k) => (
                  <button key={k.kind} type="button" className="button-secondary min-h-11"
                    onClick={() => setAssets((xs) => [...xs, { kind: k.kind as AssetKind, name: "", detail: "" }])}>
                    {k.kind === "property" ? <Home size={16} aria-hidden /> : <Car size={16} aria-hidden />} {k.label}
                  </button>
                ))}
              </div>
              {assets.length > 0 && (
                <ul className="mt-4 space-y-3">
                  {assets.map((a, i) => {
                    const kind = ASSET_KINDS.find((k) => k.kind === a.kind)!;
                    return (
                      <li key={i} className="grid gap-2 rounded-xl border border-slate-200 p-3 md:grid-cols-[1fr_1fr_auto]">
                        <input className="input" value={a.name} maxLength={120} placeholder={kind.placeholder}
                          aria-label={`${kind.label}: nome`} onChange={(e) => updateAsset(i, { name: e.target.value })} />
                        <input className="input" value={a.detail} maxLength={500} placeholder={kind.detail}
                          aria-label={`${kind.label}: ${kind.detail}`} onChange={(e) => updateAsset(i, { detail: e.target.value })} />
                        <button type="button" className="button-secondary min-h-11" aria-label={`Togli ${kind.label}`}
                          onClick={() => setAssets((xs) => xs.filter((_, j) => j !== i))}><X size={16} aria-hidden /> Togli</button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
              <div className="mt-6 flex flex-wrap gap-2">
                <button type="button" className="button-secondary min-h-11" onClick={() => setStep(1)} disabled={busy}>Indietro</button>
                <button type="button" className="button-primary min-h-11" onClick={() => void saveEntities()} disabled={busy}>
                  {busy ? "Salvataggio…" : "Salva e continua"}
                </button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h1 className="text-2xl font-bold">Promemoria sul telefono</h1>
              <p className="mt-2 text-slate-600">
                Attiva le notifiche per ricevere un avviso prima di ogni scadenza, anche ad app chiusa, all’ora che preferisci.
              </p>
              <div className="mt-4"><PushSettings /></div>
              <div className="mt-6 flex flex-wrap gap-2">
                <button type="button" className="button-primary min-h-11" onClick={() => void finish()} disabled={busy}>Avanti</button>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <h1 className="text-2xl font-bold">Tutto pronto</h1>
              <p className="mt-2 text-slate-600">{summaryText(saved)} Puoi modificarli quando vuoi da Persone e beni.</p>
              <div className="mt-5 flex flex-wrap gap-2">
                <Link href="/deadlines/new?ai=1" className="button-primary min-h-11"><Sparkles size={16} aria-hidden /> Crea la prima scadenza con l’AI</Link>
                <Link href="/dashboard" className="button-secondary min-h-11">Vai alla dashboard</Link>
              </div>
            </>
          )}
        </section>
      </AppShell>
    </AuthGuard>
  );
}
