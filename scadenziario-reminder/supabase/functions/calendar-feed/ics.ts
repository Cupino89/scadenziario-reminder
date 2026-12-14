// Generatore iCalendar (RFC 5545) per il calendario in abbonamento. Nessuna dipendenza.
// Eventi di tutto il giorno, UID stabili (scadenza + data) così i calendari aggiornano
// l'evento invece di duplicarlo; righe piegate a 75 byte e terminate da CRLF.

export type FeedEvent = {
  deadline_id: string;
  title: string;
  category: string;
  date: string; // AAAA-MM-GG
  state: "open" | "paid" | "planned";
};

const enc = new TextEncoder();

export function escapeText(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Piega una riga lunga in più righe da al massimo 75 byte (le successive iniziano con uno spazio). */
export function foldLine(line: string) {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // lo spazio iniziale conta nei 75 byte
    if (bytes + size > limit) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

function ymd(date: string) {
  return date.replace(/-/g, "");
}

function nextDay(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, "");
}

function utcStamp(now: Date) {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export function summary(e: FeedEvent, today: string) {
  const base = `${e.title} · ${e.category}`;
  if (e.state === "paid") return `✓ ${base}`;
  if (e.state === "open" && e.date < today) return `⚠ ${base}`;
  return base;
}

function description(e: FeedEvent, today: string, link: string) {
  const state =
    e.state === "paid" ? "Pagata." :
    e.state === "planned" ? "Prossima ricorrenza prevista." :
    e.date < today ? "Scaduta: da pagare." : "Da pagare.";
  return `${state}\nApri nello Scadenziario: ${link}`;
}

export function buildIcs(events: FeedEvent[], opts: { appUrl: string; today: string; now?: Date }) {
  const now = opts.now ?? new Date();
  const stamp = utcStamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Scadenziario//Calendario scadenze//IT",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Scadenziario",
    "X-WR-CALDESC:Scadenze dello Scadenziario: da pagare\\, pagate (✓) e ricorrenze previste",
    "X-WR-TIMEZONE:Europe/Rome",
    "REFRESH-INTERVAL;VALUE=DURATION:PT4H",
    "X-PUBLISHED-TTL:PT4H",
  ];
  for (const e of events) {
    const link = `${opts.appUrl.replace(/\/$/, "")}/deadlines/${e.deadline_id}`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.deadline_id}-${ymd(e.date)}@scadenziario`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(e.date)}`,
      `DTEND;VALUE=DATE:${nextDay(e.date)}`,
      `SUMMARY:${escapeText(summary(e, opts.today))}`,
      `DESCRIPTION:${escapeText(description(e, opts.today, link))}`,
      `URL:${link}`,
      `CATEGORIES:${escapeText(e.category)}`,
      "STATUS:CONFIRMED",
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
