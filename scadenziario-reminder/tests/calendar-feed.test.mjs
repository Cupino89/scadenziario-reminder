// Test del calendario in abbonamento (supabase/functions/calendar-feed).
// Uso: node tests/calendar-feed.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { buildIcs, escapeText, foldLine, summary } from "../supabase/functions/calendar-feed/ics.ts";
import { createHandler, tokenFrom } from "../supabase/functions/calendar-feed/handler.ts";

const enc = new TextEncoder();

// --- Testo e piegatura delle righe
assert.equal(escapeText("A, B; C\\D\nE"), "A\\, B\\; C\\\\D\\nE");
const long = "SUMMARY:" + "Scadenza è già pagata · ".repeat(8);
const folded = foldLine(long);
for (const l of folded.split("\r\n")) assert.ok(enc.encode(l).length <= 75, `riga di ${enc.encode(l).length} byte`);
assert.equal(folded.replace(/\r\n /g, ""), long, "ricomponendo le righe si ottiene il testo originale");
assert.ok(!/�/.test(folded), "nessun carattere spezzato a metà");

// --- Titoli
const ev = (o) => ({ deadline_id: "d1", title: "IMU", category: "Tasse", date: "2026-12-16", state: "open", ...o });
assert.equal(summary(ev({}), "2026-12-14"), "IMU · Tasse");
assert.equal(summary(ev({ state: "paid" }), "2026-12-14"), "✓ IMU · Tasse");
assert.equal(summary(ev({ date: "2026-12-01" }), "2026-12-14"), "⚠ IMU · Tasse");
assert.equal(summary(ev({ state: "planned" }), "2026-12-14"), "IMU · Tasse");

// --- Calendario completo
const events = [
  ev({ deadline_id: "11111111-aaaa", title: "IMU", category: "Tasse", date: "2026-12-16", state: "paid" }),
  ev({ deadline_id: "22222222-bbbb", title: "Bollo, auto; rata", category: "Auto", date: "2026-12-31", state: "open" }),
  ev({ deadline_id: "33333333-cccc", title: "Affitto", category: "Casa", date: "2027-02-28", state: "planned" }),
  ev({ deadline_id: "44444444-dddd", title: "Vecchia", category: "Altro", date: "2026-11-30", state: "open" }),
];
const ics = buildIcs(events, { appUrl: "https://scadenziario-reminder.vercel.app/", today: "2026-12-14", now: new Date("2026-12-14T09:30:00Z") });
assert.ok(ics.endsWith("\r\n") && !/[^\r]\n/.test(ics), "tutte le righe terminano con CRLF");
assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 4);
assert.ok(ics.includes("UID:22222222-bbbb-20261231@scadenziario"), "UID stabile");
assert.ok(ics.includes("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101"), "fine anno");
assert.ok(ics.includes("DTSTART;VALUE=DATE:20270228\r\nDTEND;VALUE=DATE:20270301"), "fine febbraio");
assert.ok(ics.includes("SUMMARY:Bollo\\, auto\\; rata · Auto"));
assert.ok(ics.includes("SUMMARY:⚠ Vecchia · Altro"));
assert.ok(ics.includes("DTSTAMP:20261214T093000Z"));
assert.ok(ics.includes("URL:https://scadenziario-reminder.vercel.app/deadlines/11111111-aaaa"), "niente doppia barra");
assert.ok(!/€|importo/i.test(ics), "nessun importo nel calendario");

// Verifica indipendente in Python: righe ≤ 75 byte, struttura BEGIN/END, proprietà obbligatorie.
const check = `
import sys
raw = sys.stdin.buffer.read()
assert raw.endswith(b"\\r\\n")
lines = raw.split(b"\\r\\n")[:-1]
assert all(len(l) <= 75 for l in lines), max(len(l) for l in lines)
unfolded = []
for l in lines:
    if l.startswith(b" "): unfolded[-1] += l[1:]
    else: unfolded.append(l)
text = [l.decode("utf-8") for l in unfolded]
stack, events, current = [], [], None
for l in text:
    name, _, value = l.partition(":")
    if name == "BEGIN":
        stack.append(value)
        if value == "VEVENT": current = {}
    elif name == "END":
        assert stack.pop() == value
        if value == "VEVENT": events.append(current); current = None
    elif current is not None:
        current[name.split(";")[0]] = value
assert stack == [] and text[0] == "BEGIN:VCALENDAR" and text[-1] == "END:VCALENDAR"
assert "VERSION:2.0" in text and any(t.startswith("PRODID:") for t in text)
for e in events:
    for k in ("UID", "DTSTAMP", "DTSTART", "DTEND", "SUMMARY"):
        assert k in e, (k, e)
assert len({e["UID"] for e in events}) == len(events)
print("iCalendar valido:", len(events), "eventi")
`;
process.stdout.write(execFileSync("python3", ["-I", "-c", check], { input: ics, encoding: "utf8" }));

// --- Indirizzo
const T = "0123456789abcdef0123456789abcdef0123456789abcdef";
assert.equal(tokenFrom(new URL(`https://x/functions/v1/calendar-feed?file=${T}.ics`)), T);
assert.equal(tokenFrom(new URL(`https://x/functions/v1/calendar-feed/${T}.ics`)), T);
assert.equal(tokenFrom(new URL(`https://x/functions/v1/calendar-feed?file=${T.toUpperCase()}.ICS`)), T);
assert.equal(tokenFrom(new URL("https://x/functions/v1/calendar-feed?file=corto.ics")), null);
assert.equal(tokenFrom(new URL(`https://x/functions/v1/calendar-feed?file=${T}'%20or%201=1`)), null);

// --- Funzione con Supabase simulato
const SB = "https://progetto.supabase.co";
let calls = [];
const fakeFetch = async (url, init) => {
  calls.push(JSON.parse(init.body));
  assert.equal(String(url), `${SB}/rest/v1/rpc/calendar_feed`);
  assert.equal(new Headers(init.headers).get("apikey"), "service-key");
  const { p_token } = JSON.parse(init.body);
  if (p_token === T) return new Response(JSON.stringify(events));
  if (p_token === "f".repeat(48)) return new Response("boom", { status: 500 });
  return new Response("null");
};
const handler = createHandler({ supabaseUrl: SB, serviceRoleKey: "service-key", appUrl: "https://app.example" }, fakeFetch, () => new Date("2026-12-14T09:30:00Z"));
const get = (path, method = "GET") => handler(new Request(`${SB}/functions/v1/calendar-feed${path}`, { method }));

let r = await get(`?file=${T}.ics`);
assert.equal(r.status, 200);
assert.equal(r.headers.get("content-type"), "text/calendar; charset=utf-8");
assert.ok((await r.text()).includes("URL:https://app.example/deadlines/11111111-aaaa"));
calls = [];
assert.equal((await get("?file=non-valido.ics")).status, 404);
assert.equal(calls.length, 0, "codice malformato: il database non viene nemmeno interrogato");
assert.equal((await get(`?file=${"a".repeat(48)}.ics`)).status, 404, "codice inesistente o revocato");
assert.equal((await get(`?file=${"f".repeat(48)}.ics`)).status, 503, "errore del database: niente dettagli");
assert.equal((await get(`?file=${T}.ics`, "POST")).status, 405);
r = await get(`?file=${T}.ics`, "HEAD");
assert.equal(r.status, 200);
assert.equal(await r.text(), "");

console.log("PASS: escape, righe da 75 byte con accenti, titoli ✓/⚠, date di fine mese/anno, UID stabili, nessun importo, codice valido/malformato/revocato, errori, HEAD");
