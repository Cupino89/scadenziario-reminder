// Test della Fase B2 (rate): lettura del piano a rate proposto dall'AI. Risposte SIMULATE, nessuna chiamata reale.
// Uso: node --no-warnings tests/ai-plan.test.mjs
import assert from "node:assert/strict";
import { DRAFT_SCHEMA, DOCUMENT_SCHEMA, MAX_INSTALLMENTS, validateDraft, validatePlan } from "../supabase/functions/_shared/ai/draft.ts";

const today = "2026-12-16";
const rata = (due_date, amount) => ({ due_date, amount });

// --- L'esempio di Elios: TARI in 4 rate da 100 € ------------------------------------------------
{
  const { plan, warnings } = validatePlan(
    [rata("2027-03-31", 100), rata("2027-06-30", 100), rata("2027-09-30", 100), rata("2027-12-31", 100)],
    { due_date: "2027-03-31", amount: 400 }, today);
  assert.deepEqual(plan, {
    installments: [
      { number: 1, due_date: "2027-03-31", amount: 100 }, { number: 2, due_date: "2027-06-30", amount: 100 },
      { number: 3, due_date: "2027-09-30", amount: 100 }, { number: 4, due_date: "2027-12-31", amount: 100 },
    ],
    single_payment: { due_date: "2027-03-31", amount: 400 },
    total: 400,
  });
  assert.deepEqual(warnings, []);
}

// --- Ordine, centesimi, rate già scadute tenute (l'app le propone non selezionate) ---------------
{
  const { plan } = validatePlan([rata("2027-02-28", 33.335), rata("2026-11-30", 33.33), rata("2027-05-31", 33.34)], null, today);
  assert.deepEqual(plan.installments.map((x) => [x.number, x.due_date, x.amount]),
    [[1, "2026-11-30", 33.33], [2, "2027-02-28", 33.34], [3, "2027-05-31", 33.34]]);
  assert.equal(plan.total, 100.01);
  assert.equal(plan.single_payment, null);
}

// --- Importo mancante: rata tenuta, totale non calcolato ------------------------------------------
{
  const { plan } = validatePlan([rata("2027-03-16", 120), rata("2027-06-16", null)], null, today);
  assert.equal(plan.installments[1].amount, null);
  assert.equal(plan.total, null, "con un importo mancante il totale non si inventa");
}

// --- Rate illeggibili, doppie o fuori intervallo vengono scartate con un avviso ------------------
{
  const { plan, warnings } = validatePlan([
    rata("2027-03-31", 100), rata("2027-02-30", 100) /* data inesistente */, rata("2027-03-31", 100) /* doppia */,
    rata("2040-01-01", 100) /* oltre 5 anni */, rata("2027-06-30", -5) /* importo negativo */, rata("2027-09-30", 100),
  ], null, today);
  assert.deepEqual(plan.installments.map((x) => x.due_date), ["2027-03-31", "2027-09-30"]);
  assert.deepEqual(warnings, ["4 rate non sono leggibili: controlla l'elenco con il documento."]);
}

// --- Meno di 2 rate valide: nessun piano --------------------------------------------------------
assert.deepEqual(validatePlan([], null, today), { plan: null, warnings: [] });
assert.deepEqual(validatePlan(undefined, undefined, today), { plan: null, warnings: [] });
assert.deepEqual(validatePlan([rata("2027-03-31", 100)], null, today), { plan: null, warnings: [] });
assert.deepEqual(validatePlan([rata("2027-03-31", 100), rata("sbagliata", 1)], null, today).plan, null);
assert.match(validatePlan([rata("2027-03-31", 100), rata("sbagliata", 1)], null, today).warnings[0], /non sono leggibili/);
assert.equal(validatePlan("non un elenco", null, today).plan, null);

// --- Unica soluzione non valida o vuota: ignorata -----------------------------------------------
{
  const two = [rata("2027-03-31", 100), rata("2027-06-30", 100)];
  assert.equal(validatePlan(two, { due_date: null, amount: null }, today).plan.single_payment, null);
  assert.equal(validatePlan(two, { due_date: "2027-13-01", amount: 200 }, today).plan.single_payment, null);
  assert.equal(validatePlan(two, { due_date: "2027-03-31", amount: "200" }, today).plan.single_payment, null);
  assert.deepEqual(validatePlan(two, { due_date: "2027-03-31", amount: null }, today).plan.single_payment, { due_date: "2027-03-31", amount: null });
}

// --- Massimo 12 rate ----------------------------------------------------------------------------
{
  const many = Array.from({ length: 14 }, (_, i) => rata(`2027-${String(i % 12 + 1).padStart(2, "0")}-${i < 12 ? "10" : "20"}`, 10));
  const { plan, warnings } = validatePlan(many, null, today);
  assert.equal(plan.installments.length, MAX_INSTALLMENTS);
  assert.ok(warnings.some((w) => w.includes("più di 12 rate")));
}

// --- Passa attraverso validateDraft --------------------------------------------------------------
{
  const base = {
    title: "TARI 2027", category: "Tasse", due_date: "2027-03-31", recurrence: "none", recurrence_interval: null, recurrence_unit: null,
    amount_expected: 100, amount_is_estimate: false, reminder_days: null, owner_id: null, asset_id: null, notes: null, doubts: [],
    document_type: "tari", issuer: "Comune", payment_code: null,
    installments: [rata("2027-03-31", 100), rata("2027-06-30", 100)], single_payment: { due_date: null, amount: null },
  };
  const r = validateDraft(base, { today, entities: [] });
  assert.ok(r.ok);
  assert.equal(r.plan.installments.length, 2);
  assert.equal(r.plan.total, 200);
  const none = validateDraft({ ...base, installments: [] }, { today, entities: [] });
  assert.equal(none.plan, null);
  const old = { ...base }; delete old.installments; delete old.single_payment;
  assert.equal(validateDraft(old, { today, entities: [] }).plan, null, "risposta senza campi rate: nessun piano, nessun errore");
}

// --- Schema compatibile con la modalità strict di OpenAI anche negli oggetti annidati -----------
function checkStrict(schema, path) {
  if (schema.type === "object" || (Array.isArray(schema.type) && schema.type.includes("object"))) {
    assert.equal(schema.additionalProperties, false, `${path}: additionalProperties`);
    assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort(), `${path}: required`);
    for (const [k, v] of Object.entries(schema.properties)) checkStrict(v, `${path}.${k}`);
  }
  if (schema.items) checkStrict(schema.items, `${path}[]`);
}
checkStrict(DRAFT_SCHEMA, "draft");
checkStrict(DOCUMENT_SCHEMA, "document");
assert.ok(DOCUMENT_SCHEMA.properties.installments && DOCUMENT_SCHEMA.properties.single_payment);

console.log("PASS: rate in ordine, unica soluzione, totale, rate illeggibili/doppie/fuori intervallo scartate, max 12, schema strict annidato");
