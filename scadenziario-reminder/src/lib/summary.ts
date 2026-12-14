// Calcoli della pagina Riepilogo. Funzioni pure (nessun accesso al database) per poterle testare.

export type SummaryPayment = {
  id: string;
  deadline_id: string;
  paid_at: string; // AAAA-MM-GG
  amount_paid: number | null;
  title: string;
  category: string;
  amount_expected: number | null;
};

export type UpcomingItem = {
  deadline_id: string;
  title: string;
  category: string;
  event_date: string; // AAAA-MM-GG
  amount: number | null;
  state: "overdue" | "open" | "planned";
};

const MONTHS = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

const round = (n: number) => Math.round(n * 100) / 100;
const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));

/** Confronto con l'anno prima: per l'anno in corso "stesso periodo" (fino a oggi), altrimenti l'anno intero. */
function inPrevPeriod(p: SummaryPayment, year: number, today: string) {
  const prev = String(year - 1);
  if (!p.paid_at.startsWith(prev)) return false;
  return year === Number(today.slice(0, 4)) ? p.paid_at.slice(5) <= today.slice(5) : true;
}

export function comparisonLabel(year: number, today: string) {
  return year === Number(today.slice(0, 4)) ? `stesso periodo del ${year - 1}` : String(year - 1);
}

export function availableYears(payments: SummaryPayment[], today: string) {
  const years = new Set(payments.map((p) => Number(p.paid_at.slice(0, 4))));
  years.add(Number(today.slice(0, 4)));
  return [...years].sort((a, b) => b - a);
}

export function yearStats(payments: SummaryPayment[], year: number, today: string) {
  let total = 0, count = 0, missing = 0, prevTotal = 0, prevCount = 0;
  for (const p of payments) {
    const amount = num(p.amount_paid);
    if (p.paid_at.startsWith(String(year))) {
      count++;
      if (amount === null) missing++;
      else total += amount;
    } else if (inPrevPeriod(p, year, today)) {
      prevCount++;
      if (amount !== null) prevTotal += amount;
    }
  }
  const change = prevTotal > 0 ? (total - prevTotal) / prevTotal : null;
  return { total: round(total), count, missing, prevTotal: round(prevTotal), prevCount, change };
}

export function byCategory(payments: SummaryPayment[], year: number, today: string) {
  const rows = new Map<string, { category: string; total: number; count: number; prevTotal: number }>();
  const row = (c: string) => {
    const key = c || "Senza categoria";
    if (!rows.has(key)) rows.set(key, { category: key, total: 0, count: 0, prevTotal: 0 });
    return rows.get(key)!;
  };
  for (const p of payments) {
    const amount = num(p.amount_paid) ?? 0;
    if (p.paid_at.startsWith(String(year))) {
      const r = row(p.category);
      r.total += amount;
      r.count++;
    } else if (inPrevPeriod(p, year, today)) {
      row(p.category).prevTotal += amount;
    }
  }
  return [...rows.values()]
    .map((r) => ({ ...r, total: round(r.total), prevTotal: round(r.prevTotal) }))
    .sort((a, b) => b.total - a.total || b.prevTotal - a.prevTotal || a.category.localeCompare(b.category, "it"));
}

/** Previsto contro pagato per scadenza: solo le scadenze con un importo previsto e pagamenti con importo. */
export function expectedVsPaid(payments: SummaryPayment[], year: number) {
  const rows = new Map<string, { deadline_id: string; title: string; category: string; count: number; paid: number; expected: number }>();
  for (const p of payments) {
    const expected = num(p.amount_expected);
    const paid = num(p.amount_paid);
    if (!p.paid_at.startsWith(String(year)) || expected === null || paid === null) continue;
    const r = rows.get(p.deadline_id) ?? { deadline_id: p.deadline_id, title: p.title, category: p.category, count: 0, paid: 0, expected: 0 };
    r.count++;
    r.paid += paid;
    r.expected += expected;
    rows.set(p.deadline_id, r);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, paid: round(r.paid), expected: round(r.expected), diff: round(r.paid - r.expected) }))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.title.localeCompare(b.title, "it"));
}

export type MonthBucket = { key: string; label: string; year: number; total: number; missing: number; items: UpcomingItem[] };

/** Previsione per mese, dal mese corrente per `months` mesi; le scadute non pagate a parte. */
export function monthlyForecast(items: UpcomingItem[], today: string, months = 12) {
  const [y, m] = today.split("-").map(Number);
  const buckets: MonthBucket[] = [];
  for (let i = 0; i < months; i++) {
    const year = y + Math.floor((m - 1 + i) / 12);
    const month = ((m - 1 + i) % 12) + 1;
    buckets.push({ key: `${year}-${String(month).padStart(2, "0")}`, label: MONTHS[month - 1], year, total: 0, missing: 0, items: [] });
  }
  const byKey = new Map(buckets.map((b) => [b.key, b]));
  const overdue = { total: 0, count: 0, missing: 0, items: [] as UpcomingItem[] };
  for (const it of [...items].sort((a, b) => a.event_date.localeCompare(b.event_date) || a.title.localeCompare(b.title, "it"))) {
    const amount = num(it.amount);
    if (it.state === "overdue" || it.event_date < today) {
      overdue.count++;
      overdue.items.push(it);
      if (amount === null) overdue.missing++;
      else overdue.total += amount;
      continue;
    }
    const b = byKey.get(it.event_date.slice(0, 7));
    if (!b) continue;
    b.items.push(it);
    if (amount === null) b.missing++;
    else b.total += amount;
  }
  for (const b of buckets) b.total = round(b.total);
  overdue.total = round(overdue.total);
  return { buckets, overdue };
}

/** Da pagare da oggi a `days` giorni (escluse le già scadute, conteggiate a parte). */
export function dueWithin(items: UpcomingItem[], today: string, days = 30) {
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + days);
  const limit = end.toISOString().slice(0, 10);
  let total = 0, count = 0, missing = 0;
  for (const it of items) {
    if (it.state === "overdue" || it.event_date < today || it.event_date > limit) continue;
    count++;
    const amount = num(it.amount);
    if (amount === null) missing++;
    else total += amount;
  }
  return { total: round(total), count, missing };
}
