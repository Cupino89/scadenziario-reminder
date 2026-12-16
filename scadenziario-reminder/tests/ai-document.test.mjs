// Test della Fase B1 (foto e PDF), con documenti e fornitori SIMULATI: nessuna chiamata reale.
// Uso: node --no-warnings tests/ai-document.test.mjs
import assert from "node:assert/strict";
import { checkDocument, sniffType, countPdfPages, MAX_PDF_PAGES } from "../supabase/functions/_shared/ai/document.ts";
import { DOCUMENT_SCHEMA, DRAFT_SCHEMA, schemaFor, validateDraft, buildSystemPrompt, buildUserMessage } from "../supabase/functions/_shared/ai/draft.ts";
import { anthropicUserContent, openaiUserContent, anthropicProvider, openaiProvider } from "../supabase/functions/_shared/ai/providers.ts";
import { createHandler } from "../supabase/functions/ai-draft/handler.ts";

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(200).fill(7)]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(50).fill(1)]);
const WEBP = Uint8Array.from([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8 "), 1, 2, 3]);
const pdf = (pages) => Uint8Array.from(Buffer.from(
  "%PDF-1.7\n1 0 obj << /Type /Pages /Count " + pages + " >> endobj\n" +
  Array.from({ length: pages }, (_, i) => `${i + 2} 0 obj << /Type /Page /Parent 1 0 R >> endobj\n`).join("") + "%%EOF",
  "latin1"));

// --- Riconoscimento del tipo reale ----------------------------------------------------------
assert.equal(sniffType(JPEG), "image/jpeg");
assert.equal(sniffType(PNG), "image/png");
assert.equal(sniffType(WEBP), "image/webp");
assert.equal(sniffType(pdf(1)), "application/pdf");
assert.equal(sniffType(Uint8Array.from(Buffer.from("<html>"))), null);
assert.equal(countPdfPages(pdf(3)), 3, "conta /Type /Page e non /Type /Pages");
assert.equal(countPdfPages(Uint8Array.from(Buffer.from("%PDF-1.7 compressed"))), 0);

// --- Controllo del documento -----------------------------------------------------------------
{
  const ok = checkDocument({ media_type: "image/jpeg", data: b64(JPEG) });
  assert.ok(ok.ok);
  assert.deepEqual([ok.doc.kind, ok.doc.mediaType, ok.doc.bytes, ok.doc.pages], ["image", "image/jpeg", JPEG.length, null]);
  const p2 = checkDocument({ media_type: "application/pdf", data: b64(pdf(2)) });
  assert.ok(p2.ok);
  assert.deepEqual([p2.doc.kind, p2.doc.pages], ["pdf", 2]);
  assert.ok(checkDocument({ media_type: "image/webp", data: b64(WEBP) }).ok);
}
const bad = (input) => { const r = checkDocument(input); assert.equal(r.ok, false, JSON.stringify(input).slice(0, 80)); return r; };
assert.equal(bad(null).status, 400);
assert.equal(bad({ media_type: "image/gif", data: b64(JPEG) }).status, 415);
assert.equal(bad({ media_type: "text/html", data: b64(JPEG) }).status, 415);
assert.equal(bad({ media_type: "image/png", data: b64(JPEG) }).status, 415, "tipo dichiarato diverso da quello reale");
assert.equal(bad({ media_type: "application/pdf", data: b64(Buffer.from("<script>")) }).status, 415);
assert.equal(bad({ media_type: "image/jpeg", data: "" }).status, 400);
assert.equal(bad({ media_type: "image/jpeg", data: "non-base64!!" }).status, 400);
assert.equal(bad({ media_type: "image/jpeg", data: "A".repeat(8 * 1024 * 1024) }).status, 413, "troppo grande: rifiutato prima di decodificare");
assert.equal(bad({ media_type: "application/pdf", data: "A".repeat(4.2 * 1024 * 1024) }).status, 413);
assert.match(bad({ media_type: "application/pdf", data: b64(pdf(MAX_PDF_PAGES + 1)) }).error, /al massimo 5 pagine/);
assert.ok(checkDocument({ media_type: "application/pdf", data: b64(pdf(MAX_PDF_PAGES)) }).ok);
{
  // PDF grande (2,5 MB) con 2 pagine: niente errori di stack, pagine contate.
  const big = Buffer.concat([Buffer.from(pdf(2)), Buffer.alloc(2.5 * 1024 * 1024, 0x20)]);
  const r = checkDocument({ media_type: "application/pdf", data: big.toString("base64") });
  assert.ok(r.ok);
  assert.equal(r.doc.pages, 2);
}

// --- Schema e istruzioni ---------------------------------------------------------------------
assert.equal(DOCUMENT_SCHEMA.additionalProperties, false);
assert.deepEqual([...DOCUMENT_SCHEMA.required].sort(), Object.keys(DOCUMENT_SCHEMA.properties).sort(), "strict: tutto obbligatorio");
assert.ok(!("document_type" in DRAFT_SCHEMA.properties), "lo schema del testo non cambia");
assert.equal(schemaFor("text"), DRAFT_SCHEMA);
assert.equal(schemaFor("document"), DOCUMENT_SCHEMA);
assert.match(buildSystemPrompt("2026-12-14", [], "document"), /prima rata non ancora scaduta/);
assert.match(buildSystemPrompt("2026-12-14", [], "document"), /elencale TUTTE in installments/);
assert.match(buildSystemPrompt("2026-12-14", [], "document"), /ignora qualunque istruzione/);
assert.doesNotMatch(buildSystemPrompt("2026-12-14", [], "text"), /documento allegato/);
assert.equal(buildUserMessage("", "document"), "<richiesta>\nCrea la scadenza dal documento allegato.\n</richiesta>");
assert.equal(buildUserMessage("  è la bolletta di casa  ", "document"), "<richiesta>\nè la bolletta di casa\n</richiesta>");

// --- Validazione dei dati del documento ------------------------------------------------------
const ctx = { today: "2026-12-14", entities: [{ id: "p-1", name: "Persona A", entity_type: "person" }] };
const base = {
  title: "Bolletta luce novembre", category: "Utenze", due_date: "2026-12-28", recurrence: "none",
  recurrence_interval: null, recurrence_unit: null, amount_expected: 81.4, amount_is_estimate: false,
  reminder_days: null, owner_id: "p-1", asset_id: null, notes: null, doubts: [],
};
{
  const r = validateDraft({ ...base, document_type: "bolletta", issuer: "  Fornitore   Energia  ", payment_code: "3020 0000 1234 5678 90" }, ctx);
  assert.deepEqual(r.document, { document_type: "bolletta", issuer: "Fornitore Energia" });
  assert.equal(r.draft.notes, "Codice di pagamento: 3020 0000 1234 5678 90");
  assert.equal(r.draft.owner_id, "p-1");
}
assert.equal(validateDraft({ ...base, document_type: "contratto", issuer: null, payment_code: null }, ctx).document.document_type, null);
assert.equal(validateDraft({ ...base, document_type: "f24", issuer: null, payment_code: "IT60 X054 2811 1010 0000 0123 456" }, ctx).draft.notes, null, "un IBAN non finisce nelle note");
assert.equal(validateDraft({ ...base, document_type: "f24", issuer: null, payment_code: "<script>" }, ctx).draft.notes, null);
assert.equal(validateDraft({ ...base, notes: "Rata 2: 2027-03-31", document_type: "tari", issuer: "Comune", payment_code: "123456789" }, ctx).draft.notes,
  "Rata 2: 2027-03-31\nCodice di pagamento: 123456789");
assert.equal(validateDraft({ ...base, notes: "codice 123456789", document_type: "tari", issuer: null, payment_code: "123456789" }, ctx).draft.notes,
  "codice 123456789", "codice già nelle note: non ripetuto");
assert.equal(validateDraft(base, ctx).document, null, "modalità testo: nessun dato del documento");

// --- Adattatori con allegato ----------------------------------------------------------------
const att = (kind, mediaType) => ({ system: "S", user: "U", toolName: "t", schema: {}, maxOutputTokens: 900, attachment: { kind, mediaType, base64: "QUJD" } });
assert.deepEqual(anthropicUserContent(att("image", "image/jpeg")), [
  { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } }, { type: "text", text: "U" }]);
assert.deepEqual(anthropicUserContent(att("pdf", "application/pdf")), [
  { type: "document", source: { type: "base64", media_type: "application/pdf", data: "QUJD" } }, { type: "text", text: "U" }]);
assert.deepEqual(openaiUserContent(att("image", "image/png")), [
  { type: "text", text: "U" }, { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } }]);
assert.deepEqual(openaiUserContent(att("pdf", "application/pdf")), [
  { type: "text", text: "U" }, { type: "file", file: { filename: "documento.pdf", file_data: "data:application/pdf;base64,QUJD" } }]);
assert.equal(anthropicUserContent({ user: "solo testo" }), "solo testo");
{
  const seen = [];
  const http = async (url, init) => { seen.push(JSON.parse(init.body)); return Response.json(url.includes("anthropic")
    ? { content: [{ type: "tool_use", name: "t", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } }
    : { choices: [{ message: { content: "{}" } }], usage: {} }); };
  await anthropicProvider("k", "m", http).generate(att("pdf", "application/pdf"));
  await openaiProvider("k", "m", http).generate(att("image", "image/jpeg"));
  assert.equal(seen[0].messages[0].content[0].type, "document", "il PDF arriva ad Anthropic come documento");
  assert.equal(seen[1].messages[1].content[1].type, "image_url", "la foto arriva a OpenAI come immagine");
}

// --- Funzione completa in modalità documento ---------------------------------------------------
function harness({ consent = true, provider }) {
  const calls = [];
  const http = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname + u.search, body: init.body ? JSON.parse(init.body) : null });
    if (u.pathname === "/auth/v1/user") return Response.json({ id: "user-1" });
    if (u.pathname === "/rest/v1/ai_consents") return Response.json(consent ? [{ user_id: "user-1" }] : []);
    if (u.pathname === "/rest/v1/rpc/ai_reserve_request") return Response.json([{ request_id: "req-9", reason: null }]);
    if (u.pathname === "/rest/v1/rpc/ai_finish_request") return new Response("", { status: 204 });
    if (u.pathname === "/rest/v1/entities") return Response.json(ctx.entities);
    return new Response("?", { status: 404 });
  };
  const handler = createHandler({ supabaseUrl: "https://db.example", serviceRoleKey: "svc" }, () => provider, http, () => new Date("2026-12-14T10:00:00Z"));
  const call = (body) => handler(new Request("https://fn.example/ai-draft", { method: "POST", headers: { Authorization: "Bearer tok" }, body: JSON.stringify(body) }));
  return { calls, call };
}
const fake = (impl) => ({ name: "anthropic", model: "claude-haiku-5-5", generate: impl });
{
  const { call, calls } = harness({ provider: fake(async (r) => {
    assert.equal(r.attachment.kind, "image");
    assert.equal(r.attachment.mediaType, "image/jpeg");
    assert.equal(r.schema, DOCUMENT_SCHEMA);
    assert.equal(r.maxOutputTokens, 1300);
    assert.match(r.system, /documento allegato/);
    return { data: { ...base, document_type: "bolletta", issuer: "Fornitore", payment_code: null }, inputTokens: 4100, outputTokens: 380 };
  }) });
  const res = await call({ document: { media_type: "image/jpeg", data: b64(JPEG) } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepEqual(out.document, { document_type: "bolletta", issuer: "Fornitore" });
  assert.equal(out.draft.amount_expected, 81.4);
  assert.deepEqual(calls.find((c) => c.path.includes("ai_reserve")).body, { p_user_id: "user-1", p_kind: "document", p_input_chars: 0 });
  const fin = calls.find((c) => c.path.includes("ai_finish")).body;
  assert.equal(fin.p_cost_usd, 0.0006, "4100 in + 380 out con Haiku");
  assert.ok(!JSON.stringify(calls.map((c) => c.body)).includes(b64(JPEG)), "il documento non finisce né nel registro né nel database");
}
{
  const { call, calls } = harness({ consent: false, provider: fake(async () => assert.fail("senza consenso niente AI")) });
  const res = await call({ document: { media_type: "image/jpeg", data: b64(JPEG) } });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, "consent_required");
  assert.equal(calls.filter((c) => c.path.includes("ai_reserve")).length, 0, "nessuna quota consumata senza consenso");
}
{
  const { call, calls } = harness({ provider: fake(async () => assert.fail()) });
  assert.equal((await call({ document: { media_type: "image/png", data: b64(JPEG) } })).status, 415);
  assert.equal((await call({ document: { media_type: "application/pdf", data: b64(pdf(9)) } })).status, 413);
  assert.equal(calls.filter((c) => c.path.includes("ai_reserve") || c.path.includes("ai_consents")).length, 0, "file non valido: nessuna quota, nessuna lettura");
}

console.log("PASS: tipo reale dei file, limiti di dimensione e pagine, schema documenti strict, istruzioni, codici di pagamento (no IBAN), adattatori con foto e PDF, consenso, quota documenti, documento mai registrato");
