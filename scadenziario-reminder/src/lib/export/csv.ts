// CSV pensato per Excel in italiano: separatore ";", virgola decimale, date gg/mm/aaaa,
// UTF-8 con BOM (così Excel riconosce gli accenti) e righe terminate da CRLF.

export type Cell = string | number | boolean | null | undefined;

function quote(value: string) {
  return /[";\r\n]/.test(value) || /^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// Excel esegue come formula una cella che inizia con = + - @: si antepone un apostrofo
// ai testi che iniziano così (non ai numeri, che restano numeri).
function safeText(value: string) {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function cell(value: Cell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Sì" : "No";
  if (typeof value === "number") return Number.isFinite(value) ? String(value).replace(".", ",") : "";
  return quote(safeText(value));
}

export function toCsv(headers: string[], rows: Cell[][]): string {
  const lines = [headers.map((h) => cell(h)).join(";"), ...rows.map((r) => r.map(cell).join(";"))];
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

/** "2026-12-28" → "28/12/2026"; timestamp → "28/12/2026 10:05" (ora italiana). */
export function itDate(value: string | null | undefined): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-");
    return `${d}/${m}/${y}`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date).replace(",", "");
}

/** Importo come numero (o vuoto): Excel lo riconosce grazie alla virgola decimale. */
export function amount(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}
