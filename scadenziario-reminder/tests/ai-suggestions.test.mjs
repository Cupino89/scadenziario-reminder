// Test: persona o bene letti dall'AI ma non presenti nell'elenco (proposta di crearli). Risposte SIMULATE.
// Uso: node --no-warnings tests/ai-suggestions.test.mjs
import assert from "node:assert/strict";
import { buildSystemPrompt, DOCUMENT_SCHEMA, DRAFT_SCHEMA, properCase, validateDraft, validateSuggestions } from "../supabase/functions/_shared/ai/draft.ts";

const today = "2026-12-23";
const none = { owner_id: null, asset_id: null };

// --- Maiuscole sistemate --------------------------------------------------------------------------
assert.equal(properCase("ROSSI MARIO"), "Rossi Mario");
assert.equal(properCase("mario de luca"), "Mario De Luca");
assert.equal(properCase("ANNA D'ANGELO-BIANCHI"), "Anna D'Angelo-Bianchi");
assert.equal(properCase("NICOLÒ ÈCCHER"), "Nicolò Èccher");
assert.equal(properCase("Mario McRossi"), "Mario McRossi", "un testo già scritto bene non si tocca");

// --- Persona ----------------------------------------------------------------------------------------
assert.deepEqual(validateSuggestions({ new_owner_name: "MARIO ROSSI" }, none).owner, { name: "Mario Rossi" });
assert.deepEqual(validateSuggestions({ new_owner_name: "  Giulia   Verdi " }, none).owner, { name: "Giulia Verdi" });
assert.equal(validateSuggestions({ new_owner_name: "Mario Rossi" }, { owner_id: "p1", asset_id: null }).owner, null, "già collegata: niente proposta");
assert.equal(validateSuggestions({ new_owner_name: null }, none).owner, null);
assert.equal(validateSuggestions({ new_owner_name: "" }, none).owner, null);
assert.equal(validateSuggestions({ new_owner_name: 42 }, none).owner, null);
assert.equal(validateSuggestions({ new_owner_name: "RSSMRA80A01H501U" }, none).owner, null, "codice fiscale: scartato");
assert.equal(validateSuggestions({ new_owner_name: "Mario Rossi RSSMRA80A01H501U" }, none).owner, null, "nome con codice fiscale: scartato tutto");
assert.equal(validateSuggestions({ new_owner_name: "mario.rossi@example.com" }, none).owner, null);
assert.equal(validateSuggestions({ new_owner_name: "Cliente 1234567" }, none).owner, null, "numeri lunghi: scartato");
assert.equal(validateSuggestions({ new_owner_name: "Mario Rossi 3" }, none).owner, null, "un nome non ha cifre");
assert.equal(validateSuggestions({ new_owner_name: "uno due tre quattro cinque sei" }, none).owner, null, "troppe parole");

// --- Bene -------------------------------------------------------------------------------------------
assert.deepEqual(validateSuggestions({ new_asset: { kind: "property", name: "CASA VIA ROMA 12", detail: "VIA ROMA 12, 50100 FIRENZE" } }, none).asset,
  { kind: "property", name: "Casa Via Roma 12", detail: "Via Roma 12, 50100 Firenze" });
assert.deepEqual(validateSuggestions({ new_asset: { kind: "vehicle", name: "Fiat Panda", detail: "ab 123 cd" } }, none).asset,
  { kind: "vehicle", name: "Fiat Panda", detail: "AB 123 CD" });
assert.deepEqual(validateSuggestions({ new_asset: { kind: "vehicle", name: "Fiat Panda", detail: null } }, none).asset,
  { kind: "vehicle", name: "Fiat Panda", detail: null });
assert.equal(validateSuggestions({ new_asset: { kind: "property", name: "Casa", detail: null } }, { owner_id: null, asset_id: "a1" }).asset, null, "già collegato");
assert.equal(validateSuggestions({ new_asset: { kind: null, name: null, detail: null } }, none).asset, null);
assert.equal(validateSuggestions({ new_asset: { kind: "boat", name: "Barca", detail: null } }, none).asset, null, "tipo non previsto");
assert.equal(validateSuggestions({ new_asset: { kind: "property", name: "", detail: "Via Roma 1" } }, none).asset, null, "senza nome");
assert.equal(validateSuggestions({ new_asset: "casa" }, none).asset, null);
assert.equal(validateSuggestions({ new_asset: { kind: "property", name: "Casa", detail: "IT60X0542811101000000123456" } }, none).asset.detail, null, "IBAN nel dettaglio: tolto");
assert.deepEqual(validateSuggestions({}, none), { owner: null, asset: null }, "risposta vecchia senza campi: nessuna proposta");

// --- Attraverso validateDraft: un id inventato non blocca la proposta del nome ---------------------
{
  const base = {
    title: "TARI 2027", category: "Tasse", due_date: "2027-03-31", recurrence: "none", recurrence_interval: null, recurrence_unit: null,
    amount_expected: 100, amount_is_estimate: false, reminder_days: null, notes: null, doubts: [],
    installments: [], single_payment: { due_date: null, amount: null },
    new_owner_name: "ROSSI MARIO", new_asset: { kind: "property", name: "Casa Via Roma 12", detail: "Via Roma 12" },
  };
  const entities = [{ id: "p1", name: "Iacopo", entity_type: "person" }, { id: "a1", name: "Casa Bibbiena", entity_type: "property" }];
  const r1 = validateDraft({ ...base, owner_id: null, asset_id: null }, { today, entities });
  assert.deepEqual(r1.suggestions, { owner: { name: "Rossi Mario" }, asset: { kind: "property", name: "Casa Via Roma 12", detail: "Via Roma 12" } });
  const r2 = validateDraft({ ...base, owner_id: "p1", asset_id: "a1" }, { today, entities });
  assert.deepEqual(r2.suggestions, { owner: null, asset: null }, "collegati a persone e beni esistenti: nessuna proposta");
  const r3 = validateDraft({ ...base, owner_id: "inventato", asset_id: null }, { today, entities });
  assert.equal(r3.draft.owner_id, null);
  assert.deepEqual(r3.suggestions.owner, { name: "Rossi Mario" });
}

// --- Istruzioni e schema ----------------------------------------------------------------------------
assert.match(buildSystemPrompt(today, [], "text"), /new_owner_name e new_asset/);
assert.match(buildSystemPrompt(today, [], "document"), /solo nome e cognome/);
assert.match(buildSystemPrompt(today, [], "document"), /codici fiscali/);
for (const s of [DRAFT_SCHEMA, DOCUMENT_SCHEMA]) {
  assert.ok(s.required.includes("new_owner_name") && s.required.includes("new_asset"));
  assert.deepEqual([...s.properties.new_asset.required].sort(), ["detail", "kind", "name"]);
  assert.equal(s.properties.new_asset.additionalProperties, false);
}

console.log("PASS: maiuscole, persona (no codice fiscale, e-mail, numeri), bene (targa, indirizzo, IBAN tolto), solo se non collegati, schema strict");
