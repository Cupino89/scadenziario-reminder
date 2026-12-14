// Guida al primo accesso: quando mostrarla e come trasformare i dati inseriti in persone e beni.
// Funzioni pure, testate in tests/onboarding.test.cjs.

export type FamilyRole = "partner" | "child" | "parent" | "other";
export type AssetKind = "property" | "vehicle";

export const FAMILY_ROLES: { role: FamilyRole; label: string; placeholder: string }[] = [
  { role: "partner", label: "Partner", placeholder: "Nome del partner" },
  { role: "child", label: "Figlio o figlia", placeholder: "Nome" },
  { role: "parent", label: "Genitore", placeholder: "Nome" },
  { role: "other", label: "Altro familiare", placeholder: "Nome" },
];

export const ASSET_KINDS: { kind: AssetKind; label: string; placeholder: string; detail: string }[] = [
  { kind: "property", label: "Casa o immobile", placeholder: "Es. Casa Bibbiena", detail: "Indirizzo (facoltativo)" },
  { kind: "vehicle", label: "Auto o moto", placeholder: "Es. Fiat Panda", detail: "Targa (facoltativa)" },
];

export type FamilyMember = { role: FamilyRole; name: string };
export type Asset = { kind: AssetKind; name: string; detail: string };
export type NewEntity = { name: string; entity_type: "person" | AssetKind; description: string | null };

export const MAX_ENTITIES = 30;

/** La guida compare solo a chi non l'ha mai completata o saltata e non ha ancora inserito nulla. */
export function needsOnboarding(s: { hasRecord: boolean; entityCount: number; deadlineCount: number }): boolean {
  return !s.hasRecord && s.entityCount === 0 && s.deadlineCount === 0;
}

function clean(s: string, max: number) {
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Persone e beni da inserire: nomi puliti, vuoti scartati, niente doppioni dello stesso tipo, massimo 30. */
export function buildEntities(input: { self: string; family: FamilyMember[]; assets: Asset[] }): NewEntity[] {
  const roleLabel = new Map(FAMILY_ROLES.map((r) => [r.role, r.label]));
  const out: NewEntity[] = [];
  const seen = new Set<string>();
  const add = (e: NewEntity) => {
    if (!e.name) return;
    const key = `${e.entity_type}|${e.name.toLowerCase()}`;
    if (seen.has(key) || out.length >= MAX_ENTITIES) return;
    seen.add(key);
    out.push(e);
  };
  add({ name: clean(input.self, 120), entity_type: "person", description: "Io" });
  for (const m of input.family) add({ name: clean(m.name, 120), entity_type: "person", description: roleLabel.get(m.role) ?? null });
  for (const a of input.assets) {
    const detail = clean(a.detail, 500);
    add({ name: clean(a.name, 120), entity_type: a.kind, description: detail || null });
  }
  return out;
}

/** Toglie ciò che esiste già (stesso tipo e stesso nome, senza badare alle maiuscole): serve quando si riapre la guida. */
export function withoutExisting(entities: readonly NewEntity[], existing: readonly { name: string; entity_type: string }[]): NewEntity[] {
  const have = new Set(existing.map((e) => `${e.entity_type}|${e.name.trim().toLowerCase()}`));
  return entities.filter((e) => !have.has(`${e.entity_type}|${e.name.toLowerCase()}`));
}

/** Frase di riepilogo dell'ultimo passo. */
export function summaryText(entities: readonly NewEntity[]): string {
  const people = entities.filter((e) => e.entity_type === "person").length;
  const things = entities.length - people;
  if (!entities.length) return "Non hai aggiunto persone o beni: potrai farlo quando vuoi da Persone e beni.";
  const p = people === 1 ? "1 persona" : `${people} persone`;
  const b = things === 1 ? "1 bene" : `${things} beni`;
  if (!things) return `Hai aggiunto ${p}.`;
  if (!people) return `Hai aggiunto ${b}.`;
  return `Hai aggiunto ${p} e ${b}.`;
}
