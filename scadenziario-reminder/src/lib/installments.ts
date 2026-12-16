// Piani a rate (Fase B2): dalla proposta dell'AI a più scadenze collegate.
// Funzioni pure, testate in tests/installments.test.cjs.

export type Installment = { number: number; due_date: string; amount: number | null };
export type Plan = {
  installments: Installment[];
  single_payment: { due_date: string; amount: number | null } | null;
  total: number | null;
};

/** Rate selezionate all'inizio: tutte quelle da oggi in poi; quelle già scadute restano da scegliere a mano. */
export function defaultSelection(plan: Plan, today: string): number[] {
  return plan.installments.filter((x) => x.due_date >= today).map((x) => x.number);
}

/** Toglie dal titolo un eventuale "rata 1 di 4" già scritto dall'AI, per non ripeterlo. */
export function baseTitle(title: string): string {
  return title.replace(/\s*[-–—,(]?\s*(\b\d+\s*[ªa°]?\s+)?\brata(\s+\d+)?(\s*\/\s*\d+|\s+(?:di|su)\s+\d+)?\)?\s*$/i, "").trim() || title.trim();
}

/** "TARI 2027 – rata 2 di 4". Il numero totale è quello del documento, anche se alcune rate non si creano. */
export function installmentTitle(title: string, number: number, of: number): string {
  const suffix = ` – rata ${number} di ${of}`;
  return `${baseTitle(title).slice(0, 120 - suffix.length)}${suffix}`;
}

/** Somma degli importi delle rate scelte; null se manca qualche importo. */
export function selectedTotal(plan: Plan, selected: readonly number[]): number | null {
  const chosen = plan.installments.filter((x) => selected.includes(x.number));
  if (!chosen.length || chosen.some((x) => x.amount === null)) return null;
  return Math.round(chosen.reduce((s, x) => s + (x.amount ?? 0), 0) * 100) / 100;
}

export type CommonFields = {
  user_id: string;
  title: string;
  category: string;
  notes: string | null;
  reminder_days: number[];
  is_active: boolean;
  owner_id: string | null;
  asset_id: string | null;
};

/**
 * Una riga della tabella deadlines per ogni rata scelta, tutte una tantum.
 * I campi comuni (categoria, persona, bene, promemoria, note) sono quelli del modulo.
 */
export function buildInstallmentRows(common: CommonFields, plan: Plan, selected: readonly number[]) {
  const of = plan.installments.length;
  return plan.installments
    .filter((x) => selected.includes(x.number))
    .map((x) => ({
      user_id: common.user_id,
      title: installmentTitle(common.title, x.number, of),
      category: common.category,
      due_date: x.due_date,
      recurrence: "none",
      recurrence_interval: null,
      recurrence_unit: null,
      amount_expected: x.amount,
      notes: common.notes,
      reminder_days: common.reminder_days,
      is_active: common.is_active,
      entity_id: common.asset_id || common.owner_id || null,
      owner_id: common.owner_id,
      asset_id: common.asset_id,
    }));
}
