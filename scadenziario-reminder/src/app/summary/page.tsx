"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import AuthGuard from "@/components/AuthGuard";
import AppShell from "@/components/AppShell";
import { supabase } from "@/lib/supabase";
import { formatCurrency, formatDateIT } from "@/lib/date";
import { romeToday } from "@/lib/dashboard";
import {
  availableYears, byCategory, comparisonLabel, dueWithin, expectedVsPaid, monthlyForecast, yearStats,
  type SummaryPayment, type UpcomingItem,
} from "@/lib/summary";

// Colore delle barre: un'unica serie, validato per contrasto e leggibilità (blu, slot 1 della palette).
const BAR = "#257de0";
const BAR_MUTED = "#cbd5e1";

type PaymentRow = {
  id: string; deadline_id: string; paid_at: string; amount_paid: number | null;
  deadlines: { title: string; category: string; amount_expected: number | null } | null;
  occurrence: { amount_expected: number | null } | null;
};

async function loadPayments(): Promise<SummaryPayment[]> {
  const out: SummaryPayment[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("payments")
      .select("id, deadline_id, paid_at, amount_paid, deadlines!inner(title, category, amount_expected, deleted_at), occurrence:deadline_occurrences!payments_occurrence_id_fkey(amount_expected)")
      .is("deadlines.deleted_at", null)
      .order("paid_at")
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    for (const p of (data ?? []) as unknown as PaymentRow[]) {
      out.push({
        id: p.id, deadline_id: p.deadline_id, paid_at: p.paid_at, amount_paid: p.amount_paid,
        title: p.deadlines?.title ?? "", category: p.deadlines?.category ?? "", // Il previsto è quello congelato sull'occorrenza pagata; senza occorrenza si usa quello della scadenza.
        amount_expected: p.occurrence ? p.occurrence.amount_expected : p.deadlines?.amount_expected ?? null,
      });
    }
    if (!data || data.length < 1000) return out;
  }
}

function signedPercent(change: number | null) {
  if (change === null) return null;
  const pct = Math.round(change * 100);
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

function StatTile({ label, value, note, children }: { label: string; value: string; note?: string; children?: React.ReactNode }) {
  return (
    <div className="card p-4">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="mt-1 text-sm text-slate-500">{note}</p>}
      {children}
    </div>
  );
}

export default function SummaryPage() {
  const today = romeToday();
  const [payments, setPayments] = useState<SummaryPayment[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingItem[]>([]);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const [p, u] = await Promise.all([loadPayments(), supabase.rpc("my_upcoming_deadlines", { p_days: 400 })]);
        if (u.error) throw u.error;
        setPayments(p);
        setUpcoming((u.data ?? []) as UpcomingItem[]);
      } catch {
        setError("Impossibile caricare il riepilogo. Riprova.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const years = useMemo(() => availableYears(payments, today), [payments, today]);
  const stats = useMemo(() => yearStats(payments, year, today), [payments, year, today]);
  const categories = useMemo(() => byCategory(payments, year, today), [payments, year, today]);
  const comparison = useMemo(() => expectedVsPaid(payments, year), [payments, year]);
  const forecast = useMemo(() => monthlyForecast(upcoming, today, 12), [upcoming, today]);
  const next30 = useMemo(() => dueWithin(upcoming, today, 30), [upcoming, today]);
  const vs = comparisonLabel(year, today);
  const maxCategory = Math.max(1, ...categories.map((c) => Math.max(c.total, c.prevTotal)));
  const maxMonth = Math.max(1, ...forecast.buckets.map((b) => b.total));
  const peak = forecast.buckets.reduce<typeof forecast.buckets[number] | null>((m, b) => (b.total > (m?.total ?? 0) ? b : m), null);
  const selected = forecast.buckets.find((b) => b.key === selectedMonth) ?? null;
  const forecastTotal = forecast.buckets.reduce((n, b) => n + b.total, 0);
  const forecastMissing = forecast.buckets.reduce((n, b) => n + b.missing, 0);

  return (
    <AuthGuard>
      <AppShell>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold">Riepilogo</h1>
            <p className="mt-2 text-slate-500">Quanto hai pagato e quanto ti aspetta. Le scadenze nel cestino non sono incluse.</p>
          </div>
          <label className="text-sm font-medium">
            Anno
            <select className="input mt-1 w-auto" value={year} onChange={(e) => setYear(Number(e.target.value))} disabled={loading}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        </div>

        {loading && <p role="status" className="mt-6">Caricamento…</p>}
        {error && <p role="alert" className="mt-6 text-red-700">{error}</p>}

        {!loading && !error && (
          <>
            {/* Numeri principali */}
            <div className="mt-5 grid gap-4 sm:grid-cols-3">
              <StatTile
                label={`Pagato nel ${year}`}
                value={formatCurrency(stats.total)}
                note={
                  stats.prevTotal > 0
                    ? `${signedPercent(stats.change)} rispetto al ${vs} (${formatCurrency(stats.prevTotal)})`
                    : `Nessun pagamento nel ${vs}`
                }
              />
              <StatTile
                label="Pagamenti registrati"
                value={String(stats.count)}
                note={stats.missing ? `${stats.missing} senza importo, esclusi dai totali` : "Tutti con importo"}
              />
              <StatTile
                label="Da pagare nei prossimi 30 giorni"
                value={formatCurrency(next30.total)}
                note={`${next30.count} scadenze${next30.missing ? `, ${next30.missing} senza importo` : ""}`}
              >
                {forecast.overdue.count > 0 && (
                  <p className="mt-2 flex items-center gap-1 text-sm font-medium text-amber-800">
                    <AlertTriangle size={16} aria-hidden /> Già scadute da pagare: {forecast.overdue.count}
                    {forecast.overdue.total > 0 ? ` (${formatCurrency(forecast.overdue.total)})` : ""}
                  </p>
                )}
              </StatTile>
            </div>

            {/* Per categoria */}
            <section className="card mt-5 p-5" aria-labelledby="cat-title">
              <h2 id="cat-title" className="text-lg font-semibold">Pagato per categoria nel {year}</h2>
              <p className="mt-1 text-sm text-slate-500">
                Barra blu: {year}. Linea grigia: {vs}.
              </p>
              {categories.length === 0 ? (
                <p className="mt-4 text-slate-500">Nessun pagamento in questo periodo.</p>
              ) : (
                <ul className="mt-4 space-y-4">
                  {categories.map((c) => {
                    const delta = c.prevTotal > 0 ? signedPercent((c.total - c.prevTotal) / c.prevTotal) : null;
                    return (
                      <li key={c.category} title={`${c.category}: ${formatCurrency(c.total)} nel ${year}, ${formatCurrency(c.prevTotal)} nel ${vs}`}>
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="font-medium">{c.category}</span>
                          <span className="tabular-nums font-semibold">{formatCurrency(c.total)}</span>
                        </div>
                        <div style={{ position: "relative", height: 16, marginTop: 4 }}>
                          <div
                            style={{
                              width: `${(c.total / maxCategory) * 100}%`, minWidth: c.total > 0 ? 4 : 0, height: 16,
                              background: BAR, borderRadius: "0 4px 4px 0",
                            }}
                          />
                          {c.prevTotal > 0 && (
                            <div
                              aria-hidden
                              style={{
                                position: "absolute", top: -3, bottom: -3, left: `calc(${(c.prevTotal / maxCategory) * 100}% - 1px)`,
                                width: 2, background: "#64748b", borderRadius: 1, boxShadow: "0 0 0 2px #fff",
                              }}
                            />
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-500 tabular-nums">
                          {c.count} pagamenti · {vs}: {formatCurrency(c.prevTotal)}{delta ? ` (${delta})` : ""}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Prossimi 12 mesi */}
            <section className="card mt-5 p-5" aria-labelledby="fc-title">
              <h2 id="fc-title" className="text-lg font-semibold">Prossimi 12 mesi</h2>
              <p className="mt-1 text-sm text-slate-500">
                Previsto {formatCurrency(forecastTotal)} da scadenze aperte e ricorrenze, con gli importi previsti attuali
                {forecastMissing ? `; ${forecastMissing} scadenze senza importo non sono conteggiate` : ""}. Tocca un mese per i dettagli.
              </p>
              <div className="mt-6 flex items-end justify-between gap-1" style={{ height: 170 }} role="group" aria-label="Previsto per mese">
                {forecast.buckets.map((b) => {
                  const h = b.total > 0 ? Math.max(4, (b.total / maxMonth) * 130) : 0;
                  const isSelected = b.key === selectedMonth;
                  const showValue = isSelected || (peak !== null && b.key === peak.key);
                  return (
                    <button
                      key={b.key}
                      type="button"
                      onClick={() => setSelectedMonth(isSelected ? null : b.key)}
                      aria-pressed={isSelected}
                      aria-label={`${b.label} ${b.year}: ${formatCurrency(b.total)}${b.missing ? `, ${b.missing} senza importo` : ""}`}
                      title={`${b.label} ${b.year}: ${formatCurrency(b.total)}${b.missing ? ` + ${b.missing} senza importo` : ""}`}
                      className={`flex h-full min-w-0 flex-1 flex-col items-center justify-end rounded-lg pb-0 ${isSelected ? "bg-slate-100" : "hover:bg-slate-50"}`}
                    >
                      {showValue && (
                        <span className="mb-1 whitespace-nowrap text-[11px] font-semibold tabular-nums text-slate-700">
                          {Math.round(b.total).toLocaleString("it-IT")} €
                        </span>
                      )}
                      {b.missing > 0 && h === 0 && <span className="mb-1 text-[11px] text-slate-500" aria-hidden>?</span>}
                      <span
                        aria-hidden
                        style={{
                          display: "block", width: "100%", maxWidth: 24, height: h,
                          background: isSelected || !selectedMonth ? BAR : BAR_MUTED, borderRadius: "4px 4px 0 0",
                        }}
                      />
                      <span className="mt-1 text-[11px] text-slate-600">{b.label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="border-t border-slate-200" aria-hidden />

              {selected && (
                <div className="mt-4">
                  <h3 className="font-semibold">
                    {selected.label} {selected.year}: {formatCurrency(selected.total)}
                    {selected.missing ? ` + ${selected.missing} senza importo` : ""}
                  </h3>
                  {selected.items.length === 0 ? (
                    <p className="mt-1 text-sm text-slate-500">Nessuna scadenza in questo mese.</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-slate-100 text-sm">
                      {selected.items.map((it) => (
                        <li key={`${it.deadline_id}-${it.event_date}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                          <span>
                            <span className="tabular-nums text-slate-500">{formatDateIT(it.event_date)}</span>{" "}
                            <Link href={`/deadlines/${it.deadline_id}`} className="font-medium hover:underline">{it.title}</Link>{" "}
                            <span className="text-slate-500">· {it.category}{it.state === "planned" ? " · prevista" : ""}</span>
                          </span>
                          <span className="tabular-nums">{it.amount === null ? "importo non indicato" : formatCurrency(Number(it.amount))}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <details className="mt-4 text-sm">
                <summary className="cursor-pointer font-medium">Tabella dei 12 mesi</summary>
                <table className="mt-2 w-full text-left tabular-nums">
                  <thead className="text-slate-500">
                    <tr><th className="py-1 font-medium">Mese</th><th className="py-1 text-right font-medium">Previsto</th><th className="py-1 text-right font-medium">Scadenze</th><th className="py-1 text-right font-medium">Senza importo</th></tr>
                  </thead>
                  <tbody>
                    {forecast.buckets.map((b) => (
                      <tr key={b.key} className="border-t border-slate-100">
                        <td className="py-1">{b.label} {b.year}</td>
                        <td className="py-1 text-right">{formatCurrency(b.total)}</td>
                        <td className="py-1 text-right">{b.items.length}</td>
                        <td className="py-1 text-right">{b.missing || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </section>

            {/* Previsto contro pagato */}
            <section className="card mt-5 p-5" aria-labelledby="ev-title">
              <h2 id="ev-title" className="text-lg font-semibold">Previsto contro pagato nel {year}</h2>
              <p className="mt-1 text-sm text-slate-500">
                Solo pagamenti con un importo previsto. Il previsto è quello valido per ogni singola scadenza pagata: se cambi l’importo di una scadenza, lo storico resta com’era.
              </p>
              {comparison.length === 0 ? (
                <p className="mt-4 text-slate-500">Nessun pagamento confrontabile in questo periodo.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[480px] text-left text-sm tabular-nums">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="py-2 font-medium">Scadenza</th>
                        <th className="py-2 text-right font-medium">Pagamenti</th>
                        <th className="py-2 text-right font-medium">Previsto</th>
                        <th className="py-2 text-right font-medium">Pagato</th>
                        <th className="py-2 text-right font-medium">Differenza</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.map((r) => (
                        <tr key={r.deadline_id} className="border-t border-slate-100">
                          <td className="py-2">
                            <Link href={`/deadlines/${r.deadline_id}`} className="font-medium hover:underline">{r.title}</Link>
                            <span className="text-slate-500"> · {r.category}</span>
                          </td>
                          <td className="py-2 text-right">{r.count}</td>
                          <td className="py-2 text-right">{formatCurrency(r.expected)}</td>
                          <td className="py-2 text-right">{formatCurrency(r.paid)}</td>
                          <td className="py-2 text-right font-medium">
                            {r.diff === 0 ? "—" : `${r.diff > 0 ? "+" : "−"}${formatCurrency(Math.abs(r.diff))}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </AppShell>
    </AuthGuard>
  );
}
