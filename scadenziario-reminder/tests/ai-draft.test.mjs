// Test della creazione con l'AI (Fase A), con risposte dei fornitori SIMULATE: nessuna chiamata reale.
// Uso: node --no-warnings tests/ai-draft.test.mjs
import assert from "node:assert/strict";
import { DRAFT_SCHEMA, validateDraft, buildSystemPrompt, normalizeReminderDays, TOOL_NAME } from "../supabase/functions/_shared/ai/draft.ts";
import { anthropicProvider, openaiProvider, providerFromEnv, estimateCostUsd, ProviderError } from "../supabase/functions/_shared/ai/providers.ts";
import { createHandler, romeToday } from "../supabase/functions/ai-draft/handler.ts";
import * as appReminders from "../src/lib/reminderDays.ts";

const today = "2026-12-14";
const entities = [
  { id: "p-1", name: "Persona A", entity_type: "person" },
  { id: "v-1", name: "Auto di famiglia", entity_type: "vehicle" },
];
const good = {
  title: "Assicurazione auto", category: "Assicurazioni", due_date: "2027-09-15", recurrence: "yearly",
  recurrence_interval: null, recurrence_unit: null, amount_expected: 650, amount_is_estimate: true,
  reminder_days: [3, 30], owner_id: null, asset_id: "v-1", notes: null, doubts: [],
};

// --- Validazione -------------------------------------------------------------------------------
{
  const r = validateDraft(good, { today, entities });
  assert.ok(r.ok);
  assert.deepEqual(r.draft, {
    title: "Assicurazione auto", category: "Assicurazioni", due_date: "2027-09-15", recurrence: "yearly",
    recurrence_interval: null, recurrence_unit: null, amount_expected: 650, reminder_days: [30, 3],
    owner_id: null, asset_id: "v-1", notes: null,
  });
  assert.deepEqual(r.warnings, ["Importo indicato come stima: aggiornalo quando conosci la cifra esatta."]);
}
const v = (patch) => validateDraft({ ...good, amount_is_estimate: false, ...patch }, { today, entities });
assert.equal(v({ title: "  " }).ok, false, "titolo vuoto: nessuna proposta");
assert.equal(validateDraft(null, { today, entities }).ok, false);
assert.equal(validateDraft([], { today, entities }).ok, false);
assert.equal(v({ category: "Viaggi" }).draft.category, "Altro");
assert.match(v({ due_date: "2026-12-01" }).warnings.join(), /già passata/);
assert.match(v({ due_date: "2035-01-01" }).warnings.join(), /oltre 5 anni/);
for (const bad of ["2027-02-30", "15/09/2027", "domani", null, 20270915]) {
  const r = v({ due_date: bad });
  assert.equal(r.draft.due_date, null, String(bad));
  assert.match(r.warnings.join(), /Data non riconosciuta/);
}
assert.equal(v({ due_date: today }).warnings.length, 0, "oggi è valido");
assert.deepEqual([v({ recurrence: "custom", recurrence_interval: 2, recurrence_unit: "months" }).draft.recurrence_interval,
  v({ recurrence: "custom", recurrence_interval: 2, recurrence_unit: "months" }).draft.recurrence_unit], [2, "months"]);
for (const p of [{ recurrence_interval: 0, recurrence_unit: "months" }, { recurrence_interval: 2, recurrence_unit: "secoli" }, { recurrence_interval: 1.5, recurrence_unit: "days" }]) {
  const r = v({ recurrence: "custom", ...p });
  assert.equal(r.draft.recurrence, "none", JSON.stringify(p));
  assert.equal(r.draft.recurrence_interval, null);
}
assert.equal(v({ recurrence: "settimanale" }).draft.recurrence, "none");
assert.match(v({ recurrence: "settimanale" }).warnings.join(), /Ricorrenza non riconosciuta/);
assert.equal(v({ recurrence: "yearly", recurrence_interval: 5, recurrence_unit: "days" }).draft.recurrence_interval, null, "intervallo ignorato se non custom");
assert.equal(v({ amount_expected: 12.345 }).draft.amount_expected, 12.35);
assert.equal(v({ amount_expected: -5 }).draft.amount_expected, null);
assert.equal(v({ amount_expected: "650" }).draft.amount_expected, null, "una stringa non è un importo");
assert.equal(v({ amount_expected: Infinity }).draft.amount_expected, null);
assert.deepEqual(v({ reminder_days: null }).draft.reminder_days, [14, 3, 1], "non indicati: predefiniti");
assert.deepEqual(v({ reminder_days: [] }).draft.reminder_days, [14, 3, 1]);
assert.deepEqual(v({ reminder_days: [0, 7, 7, -1, 400, 2.5] }).draft.reminder_days, [7, 0]);
assert.match(v({ reminder_days: [0, 7, -1] }).warnings.join(), /scartati/);
assert.equal(v({ owner_id: "p-1" }).draft.owner_id, "p-1");
assert.equal(v({ owner_id: "v-1" }).draft.owner_id, null, "un bene non può essere il proprietario");
assert.equal(v({ asset_id: "p-1" }).draft.asset_id, null, "una persona non è un bene");
assert.equal(v({ asset_id: "inventato" }).draft.asset_id, null, "id inventato scartato");
assert.match(v({ asset_id: "inventato" }).warnings.join(), /non è tra i tuoi/);
assert.equal(v({ title: "x".repeat(200) }).draft.title.length, 80);
assert.equal(v({ notes: "  " }).draft.notes, null);
assert.deepEqual(v({ doubts: ["Anno non chiaro", "", 5, "a", "b", "c", "d", "e"] }).warnings, ["Anno non chiaro", "a", "b", "c", "d"], "massimo 5 dubbi, solo testi");

// Stessa regola dei promemoria nell'app e nella funzione.
for (const input of [[14, 3, 1], [0], [], [1, 1, 90, 400, -2, 3.5], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]]) {
  assert.deepEqual(normalizeReminderDays(input), appReminders.normalizeReminderDays(input), JSON.stringify(input));
}

// Schema compatibile con la modalità strict di OpenAI: tutto obbligatorio, niente campi extra.
assert.equal(DRAFT_SCHEMA.additionalProperties, false);
assert.deepEqual([...DRAFT_SCHEMA.required].sort(), Object.keys(DRAFT_SCHEMA.properties).sort());

// Istruzioni: data di oggi, elenchi con id, nessun a capo dai nomi.
{
  const s = buildSystemPrompt(today, [...entities, { id: "x", name: "Nome\ncon a capo", entity_type: "property" }]);
  assert.match(s, /Oggi è 2026-12-14/);
  assert.match(s, /id p-1: Persona A \(person\)/);
  assert.match(s, /id v-1: Auto di famiglia \(vehicle\)/);
  assert.match(s, /Nome con a capo/);
  assert.match(buildSystemPrompt(today, []), /\(nessuno\)/);
}

// --- Adattatori (HTTP simulato) ---------------------------------------------------------------
const req = { system: "S", user: "U", toolName: TOOL_NAME, schema: DRAFT_SCHEMA, maxOutputTokens: 700 };
function fakeHttp(status, body, seen) {
  return async (url, init) => {
    seen.push({ url, init, body: JSON.parse(init.body) });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
}
{
  const seen = [];
  const p = anthropicProvider("chiave-a", "claude-haiku-5-5", fakeHttp(200, {
    stop_reason: "tool_use",
    content: [{ type: "text", text: "ecco" }, { type: "tool_use", name: TOOL_NAME, input: good }],
    usage: { input_tokens: 812, output_tokens: 140 },
  }, seen));
  const out = await p.generate(req);
  assert.deepEqual(out, { data: good, inputTokens: 812, outputTokens: 140 });
  assert.equal(seen[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen[0].init.headers["x-api-key"], "chiave-a");
  assert.equal(seen[0].init.headers["anthropic-version"], "2023-06-01");
  assert.equal(seen[0].body.model, "claude-haiku-5-5");
  assert.deepEqual(seen[0].body.tool_choice, { type: "tool", name: TOOL_NAME });
  assert.deepEqual(seen[0].body.tools[0].input_schema.required, [...DRAFT_SCHEMA.required]);
  assert.equal(seen[0].body.system, "S");
  assert.deepEqual(seen[0].body.messages, [{ role: "user", content: "U" }]);
}
await assert.rejects(anthropicProvider("k", "m", fakeHttp(200, { stop_reason: "max_tokens", content: [], usage: { input_tokens: 5, output_tokens: 700 } }, [])).generate(req),
  (e) => e instanceof ProviderError && e.usage.outputTokens === 700);
await assert.rejects(anthropicProvider("k", "m", fakeHttp(200, { content: [{ type: "text", text: "no" }], usage: {} }, [])).generate(req), /Nessuna proposta/);
await assert.rejects(anthropicProvider("k", "m", fakeHttp(529, "overloaded", [])).generate(req), (e) => e instanceof ProviderError && e.retryable && /HTTP 529/.test(e.message));
await assert.rejects(anthropicProvider("k", "m", fakeHttp(401, "invalid x-api-key", [])).generate(req), (e) => !e.retryable);
await assert.rejects(anthropicProvider("k", "m", fakeHttp(200, "<html>", [])).generate(req), /non in formato JSON/);
await assert.rejects(anthropicProvider("k", "m", async () => { throw new TypeError("fetch failed"); }).generate(req), (e) => e.retryable && /Rete/.test(e.message));
{
  const seen = [];
  const p = openaiProvider("chiave-o", "gpt-6-luna", fakeHttp(200, {
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(good), refusal: null } }],
    usage: { prompt_tokens: 790, completion_tokens: 130 },
  }, seen));
  const out = await p.generate(req);
  assert.deepEqual(out, { data: good, inputTokens: 790, outputTokens: 130 });
  assert.equal(seen[0].url, "https://api.openai.com/v1/chat/completions");
  assert.equal(seen[0].init.headers.Authorization, "Bearer chiave-o");
  assert.deepEqual(seen[0].body.response_format.type, "json_schema");
  assert.equal(seen[0].body.response_format.json_schema.strict, true);
  assert.equal(seen[0].body.response_format.json_schema.name, TOOL_NAME);
  assert.deepEqual(seen[0].body.messages, [{ role: "system", content: "S" }, { role: "user", content: "U" }]);
  assert.equal(seen[0].body.max_completion_tokens, 700);
}
await assert.rejects(openaiProvider("k", "m", fakeHttp(200, { choices: [{ finish_reason: "length", message: { content: "{" } }], usage: {} }, [])).generate(req), /troncata/);
await assert.rejects(openaiProvider("k", "m", fakeHttp(200, { choices: [{ message: { content: null, refusal: "no" } }], usage: {} }, [])).generate(req), /rifiutata/);
await assert.rejects(openaiProvider("k", "m", fakeHttp(200, { choices: [{ message: { content: "non json" } }], usage: {} }, [])).generate(req), /non in formato JSON/);

// Scelta del fornitore: intercambiabile con le sole variabili.
const env = (o) => (k) => o[k];
assert.equal(providerFromEnv(env({ ANTHROPIC_API_KEY: "a" })).name, "anthropic");
assert.equal(providerFromEnv(env({ ANTHROPIC_API_KEY: "a" })).model, "claude-haiku-5-5");
assert.equal(providerFromEnv(env({ AI_PROVIDER: "openai", OPENAI_API_KEY: "o" })).name, "openai");
assert.equal(providerFromEnv(env({ AI_PROVIDER: " OpenAI ", OPENAI_API_KEY: "o" })).model, "gpt-6-luna");
assert.equal(providerFromEnv(env({ AI_PROVIDER: "openai", OPENAI_API_KEY: "o", AI_MODEL: "gpt-4o-mini" })).model, "gpt-4o-mini");
assert.equal(providerFromEnv(env({ AI_PROVIDER: "openai", ANTHROPIC_API_KEY: "a" })), null, "chiave del fornitore sbagliato");
assert.equal(providerFromEnv(env({})), null);
assert.equal(providerFromEnv(env({ AI_PROVIDER: "altro", ANTHROPIC_API_KEY: "a" })), null);

// Costi.
assert.equal(estimateCostUsd("claude-haiku-5-5", 1000, 500), 0.00035);
assert.equal(estimateCostUsd("gpt-6-luna", 1_000_000, 0), 0.1);
assert.equal(estimateCostUsd("modello-sconosciuto", 1000, 500), 0.0175, "prezzo prudente se il modello non è in tabella");

// --- Funzione completa (Supabase e fornitore simulati) ----------------------------------------
assert.equal(romeToday(new Date("2026-12-31T23:30:00Z")), "2027-01-01", "giorno di Roma, non UTC");

function harness({ reserve = { request_id: "req-1", reason: null }, provider, user = { id: "user-1" } } = {}) {
  const calls = [];
  const http = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname + u.search, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    if (u.pathname === "/auth/v1/user") return user ? Response.json(user) : new Response("no", { status: 401 });
    if (u.pathname === "/rest/v1/rpc/ai_reserve_request") return Response.json([reserve]);
    if (u.pathname === "/rest/v1/rpc/ai_finish_request") return new Response("", { status: 204 });
    if (u.pathname === "/rest/v1/entities") return Response.json(entities);
    return new Response("?", { status: 404 });
  };
  const handler = createHandler({ supabaseUrl: "https://db.example", serviceRoleKey: "svc" }, () => provider, http, () => new Date("2026-12-14T10:00:00Z"));
  const call = (body, token = "tok") => handler(new Request("https://fn.example/ai-draft", {
    method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body),
  }));
  return { calls, call };
}
const fakeProvider = (impl) => ({ name: "anthropic", model: "claude-haiku-5-5", generate: impl });
const TEXT = "Ricordami l'assicurazione dell'auto il 15 settembre di ogni anno, circa 650 euro";

{
  const { call, calls } = harness({ provider: fakeProvider(async (r) => {
    assert.match(r.system, /Oggi è 2026-12-14/);
    assert.match(r.system, /Auto di famiglia/);
    assert.equal(r.user, `<richiesta>\n${TEXT}\n</richiesta>`);
    return { data: good, inputTokens: 900, outputTokens: 150 };
  }) });
  const res = await call({ text: TEXT });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.draft.asset_id, "v-1");
  assert.deepEqual(out.draft.reminder_days, [30, 3]);
  assert.equal(out.provider, "anthropic");
  const reserve = calls.find((c) => c.path === "/rest/v1/rpc/ai_reserve_request");
  assert.deepEqual(reserve.body, { p_user_id: "user-1", p_kind: "text", p_input_chars: TEXT.length });
  assert.equal(reserve.headers.Authorization, "Bearer svc", "le quote si prenotano con la chiave di servizio");
  assert.ok(calls.some((c) => c.path.startsWith("/rest/v1/entities?") && c.path.includes("user_id=eq.user-1")), "solo i beni dell'utente");
  const fin = calls.find((c) => c.path === "/rest/v1/rpc/ai_finish_request").body;
  assert.deepEqual(fin, { p_request_id: "req-1", p_status: "ok", p_provider: "anthropic", p_model: "claude-haiku-5-5",
    p_input_tokens: 900, p_output_tokens: 150, p_cost_usd: 0.000165, p_error: null });
}
{
  const { call, calls } = harness({ provider: fakeProvider(async () => assert.fail("non deve chiamare l'AI")) });
  assert.equal((await call({ text: TEXT }, null)).status, 401);
  assert.equal((await call({ text: " a " })).status, 400);
  assert.equal(calls.filter((c) => c.path.includes("ai_reserve")).length, 0, "nessuna quota consumata per richieste non valide");
}
{
  const { call } = harness({ user: null, provider: fakeProvider(async () => assert.fail()) });
  assert.equal((await call({ text: TEXT })).status, 401, "token non valido");
}
{
  const { call, calls } = harness({ provider: null });
  const res = await call({ text: TEXT });
  assert.equal(res.status, 503);
  assert.equal(calls.filter((c) => c.path.includes("ai_reserve")).length, 0, "senza chiave non si consuma quota");
}
for (const reason of ["per_minute", "per_day", "global_day", "budget", "too_long", "disabled"]) {
  const { call, calls } = harness({ reserve: { request_id: null, reason }, provider: fakeProvider(async () => assert.fail("quota superata: niente AI")) });
  const res = await call({ text: TEXT });
  assert.equal(res.status, 429, reason);
  assert.equal((await res.json()).reason, reason);
  assert.equal(calls.filter((c) => c.path.includes("ai_finish")).length, 0);
}
{
  const { call, calls } = harness({ provider: fakeProvider(async () => { throw Object.assign(new ProviderError("HTTP 529: overloaded"), { usage: { inputTokens: 0, outputTokens: 0 } }); }) });
  const res = await call({ text: TEXT });
  assert.equal(res.status, 502);
  const fin = calls.find((c) => c.path.includes("ai_finish")).body;
  assert.equal(fin.p_status, "error");
  assert.equal(fin.p_error, "HTTP 529: overloaded");
  assert.ok(!JSON.stringify(fin).includes("assicurazione"), "il testo dell'utente non finisce nel registro");
}
{
  const { call, calls } = harness({ provider: fakeProvider(async () => ({ data: { ...good, title: "" }, inputTokens: 800, outputTokens: 20 })) });
  const res = await call({ text: TEXT });
  assert.equal(res.status, 422);
  const fin = calls.find((c) => c.path.includes("ai_finish")).body;
  assert.equal(fin.p_status, "error");
  assert.equal(fin.p_input_tokens, 800, "anche una proposta scartata viene contata nei costi");
}

console.log("PASS: validazione, regole dei promemoria, schema strict, adattatori Anthropic e OpenAI, scelta del fornitore, costi, funzione completa con quote ed errori");
