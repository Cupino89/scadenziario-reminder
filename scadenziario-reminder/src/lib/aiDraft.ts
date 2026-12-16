// Proposta di scadenza ricevuta dalla funzione ai-draft e controllo dei possibili doppioni.
// Funzioni pure (nessuna dipendenza): testate in tests/ai-duplicates.test.cjs.

export type AiDraft = {
  title: string;
  category: string;
  due_date: string | null;
  recurrence: string;
  recurrence_interval: number | null;
  recurrence_unit: string | null;
  amount_expected: number | null;
  reminder_days: number[];
  owner_id: string | null;
  asset_id: string | null;
  notes: string | null;
};

export type ExistingDeadline = {
  id: string;
  title: string;
  category: string;
  due_date: string;
  amount_expected?: number | string | null;
  owner_id: string | null;
  asset_id: string | null;
};

export type PossibleDuplicate = { id: string; title: string; due_date: string; reason: string };

export type DocumentMeta = { document_type: string | null; issuer: string | null };

/** Tipo di allegato dell'app corrispondente al tipo di documento letto dall'AI. */
export function attachmentTypeFor(documentType: string | null | undefined): string {
  switch (documentType) {
    case "bolletta": return "invoice";
    case "f24": return "f24";
    case "avviso_pagamento": case "tari": case "multa": return "notice";
    default: return "other";
  }
}

const STOPWORDS = new Set([
  "di", "del", "della", "dello", "dell", "dei", "degli", "delle", "da", "dal", "dalla", "dall", "dai",
  "il", "lo", "la", "gli", "le", "un", "una", "uno", "e", "ed", "per", "su", "sul", "sulla", "sull", "sui",
  "al", "alla", "all", "ai", "in", "nel", "nella", "nell", "nei", "con", "tra", "fra",
]);

/** Parole significative del titolo, in minuscolo e senza accenti. */
export function titleWords(title: string): string[] {
  return title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

function daysBetween(a: string, b: string) {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

/**
 * Scadenze già esistenti che potrebbero essere la stessa della proposta:
 * - titolo con le stesse parole significative (o uno contenuto nell'altro), oppure
 * - stessa categoria e stesso bene o persona, con data entro 7 giorni, oppure
 * - stesso importo con data entro 7 giorni (tipico di una bolletta già inserita).
 * Al massimo 3, prima le più simili.
 */
export function findPossibleDuplicates(draft: AiDraft, existing: readonly ExistingDeadline[]): PossibleDuplicate[] {
  const dw = titleWords(draft.title);
  const out: (PossibleDuplicate & { score: number })[] = [];
  for (const d of existing) {
    const ew = titleWords(d.title);
    const common = dw.filter((w) => ew.includes(w)).length;
    const union = new Set([...dw, ...ew]).size || 1;
    const jaccard = common / union;
    const contained = dw.length > 0 && ew.length > 0 && (dw.every((w) => ew.includes(w)) || ew.every((w) => dw.includes(w)));
    const sameLink = (draft.asset_id && draft.asset_id === d.asset_id) || (draft.owner_id && draft.owner_id === d.owner_id);
    const near = draft.due_date ? daysBetween(draft.due_date, d.due_date) <= 7 : false;

    if (contained || jaccard >= 0.5) {
      out.push({ id: d.id, title: d.title, due_date: d.due_date, reason: "titolo simile", score: 2 + jaccard + (near ? 1 : 0) });
    } else if (d.category === draft.category && sameLink && near) {
      out.push({ id: d.id, title: d.title, due_date: d.due_date, reason: "stessa categoria e collegamento, data vicina", score: 1 });
    } else if (near && draft.amount_expected !== null && d.amount_expected !== null && d.amount_expected !== undefined
      && Math.abs(Number(d.amount_expected) - draft.amount_expected) < 0.005) {
      out.push({ id: d.id, title: d.title, due_date: d.due_date, reason: "stesso importo, data vicina", score: 1.5 });
    }
  }
  return out
    .sort((a, b) => b.score - a.score || a.due_date.localeCompare(b.due_date))
    .slice(0, 3)
    .map(({ score: _score, ...rest }) => rest);
}

/** Doppioni per un piano a rate: il controllo si fa su ogni rata (data e importo propri), senza ripetere la stessa scadenza. */
export function findPlanDuplicates(
  draft: AiDraft,
  installments: readonly { due_date: string; amount: number | null }[],
  existing: readonly ExistingDeadline[],
): PossibleDuplicate[] {
  const seen = new Set<string>();
  const out: PossibleDuplicate[] = [];
  for (const x of installments) {
    for (const d of findPossibleDuplicates({ ...draft, due_date: x.due_date, amount_expected: x.amount }, existing)) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      out.push(d);
    }
  }
  return out.slice(0, 5);
}
