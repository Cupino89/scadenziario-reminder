// Persona o bene proposti dall'AI: prima di proporre "Aggiungi", si cerca se esistono già con un nome simile.
// Funzioni pure, testate in tests/entity-match.test.cjs.

export type EntityLite = { id: string; name: string; entity_type: string; description: string | null };
export type OwnerSuggestion = { name: string };
export type AssetSuggestion = { kind: "property" | "vehicle"; name: string; detail: string | null };
export type Suggestions = { owner: OwnerSuggestion | null; asset: AssetSuggestion | null };
export type Match = { entity: EntityLite; reason: string };

/** Parole che non distinguono un nome o un indirizzo. */
const FILLER = new Set([
  "di", "de", "del", "della", "dei", "da", "la", "lo", "il", "e",
  "via", "viale", "piazza", "corso", "vicolo", "strada", "loc", "localita", "fraz", "frazione", "casa", "appartamento", "n", "nr",
  "auto", "moto", "sig", "sigra", "signor", "signora", "dott", "io",
]);

/** Parole significative, in minuscolo e senza accenti. */
export function tokens(s: string | null | undefined): string[] {
  return (s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !FILLER.has(w));
}

function sameSet(a: string[], b: string[]) {
  return a.length > 0 && a.length === b.length && a.every((w) => b.includes(w));
}
function contained(small: string[], big: string[]) {
  return small.length > 0 && small.every((w) => big.includes(w));
}

/**
 * Persone già presenti che potrebbero essere l'intestatario: stesso nome anche con nome e cognome invertiti,
 * oppure uno contenuto nell'altro ("Iacopo" e "Iacopo Fognani"). Prima le più sicure, al massimo 3.
 */
export function similarPeople(name: string, entities: readonly EntityLite[]): Match[] {
  const want = tokens(name);
  const out: (Match & { score: number })[] = [];
  for (const e of entities) {
    if (e.entity_type !== "person") continue;
    const have = tokens(e.name);
    if (sameSet(want, have)) out.push({ entity: e, reason: "stesso nome", score: 3 });
    else if (contained(have, want) || contained(want, have)) {
      // "Io" (la persona creata dalla guida per l'utente stesso) vale un po' di più a parità di somiglianza.
      out.push({ entity: e, reason: "nome simile", score: e.description === "Io" ? 2.5 : 2 });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3).map(({ score: _s, ...m }) => m);
}

/** Lettere e cifre in maiuscolo: "ab 123 cd" → "AB123CD". */
function plate(s: string | null | undefined) {
  return (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Beni già presenti che potrebbero essere quello proposto: stessa targa; oppure nome o indirizzo
 * con almeno due parole significative in comune (es. via e numero civico), o uno contenuto nell'altro.
 */
export function similarAssets(asset: AssetSuggestion, entities: readonly EntityLite[]): Match[] {
  const want = [...new Set([...tokens(asset.name), ...tokens(asset.detail)])];
  const wantPlate = asset.kind === "vehicle" ? plate(asset.detail) : "";
  const out: (Match & { score: number })[] = [];
  for (const e of entities) {
    if (e.entity_type === "person") continue;
    if (wantPlate.length >= 5 && (plate(e.description).includes(wantPlate) || plate(e.name).includes(wantPlate))) {
      out.push({ entity: e, reason: "stessa targa", score: 3 });
      continue;
    }
    const have = [...new Set([...tokens(e.name), ...tokens(e.description)])];
    const common = want.filter((w) => have.includes(w)).length;
    if (sameSet(tokens(asset.name), tokens(e.name))) out.push({ entity: e, reason: "stesso nome", score: 2.5 });
    else if (common >= 2) out.push({ entity: e, reason: "indirizzo o nome simile", score: 2 });
    else if (contained(tokens(e.name), want) && e.entity_type === asset.kind) out.push({ entity: e, reason: "nome simile", score: 1 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3).map(({ score: _s, ...m }) => m);
}

export const ASSET_KIND_LABELS: Record<AssetSuggestion["kind"], string> = { property: "Casa o immobile", vehicle: "Auto o moto" };
