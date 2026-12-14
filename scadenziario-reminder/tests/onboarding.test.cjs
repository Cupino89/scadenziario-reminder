// Test della guida al primo accesso (src/lib/onboarding.ts).
// Uso:
//   npx tsc --ignoreConfig src/lib/onboarding.ts --outDir /tmp/obbuild --module commonjs --target es2017 --lib es2017 --skipLibCheck
//   node tests/onboarding.test.cjs /tmp/obbuild/onboarding.js
const assert = require("node:assert/strict");
const o = require(process.argv[2]);

// Quando mostrarla.
assert.equal(o.needsOnboarding({ hasRecord: false, entityCount: 0, deadlineCount: 0 }), true, "account nuovo");
assert.equal(o.needsOnboarding({ hasRecord: true, entityCount: 0, deadlineCount: 0 }), false, "già completata o saltata");
assert.equal(o.needsOnboarding({ hasRecord: false, entityCount: 2, deadlineCount: 0 }), false, "ha già persone o beni");
assert.equal(o.needsOnboarding({ hasRecord: false, entityCount: 0, deadlineCount: 5 }), false, "chi usa già l'app non la vede");

// Persone e beni.
const out = o.buildEntities({
  self: "  Persona   A ",
  family: [
    { role: "partner", name: "Persona B" },
    { role: "child", name: "" },
    { role: "child", name: "Persona C" },
    { role: "parent", name: "persona c" },
  ],
  assets: [
    { kind: "property", name: "Casa al mare", detail: "  Via Esempio 1 " },
    { kind: "vehicle", name: "Auto di famiglia", detail: "" },
    { kind: "vehicle", name: "AUTO DI FAMIGLIA", detail: "XX000XX" },
    { kind: "property", name: "   ", detail: "senza nome" },
  ],
});
assert.deepEqual(out, [
  { name: "Persona A", entity_type: "person", description: "Io" },
  { name: "Persona B", entity_type: "person", description: "Partner" },
  { name: "Persona C", entity_type: "person", description: "Figlio o figlia" },
  { name: "Casa al mare", entity_type: "property", description: "Via Esempio 1" },
  { name: "Auto di famiglia", entity_type: "vehicle", description: null },
]);
assert.deepEqual(o.buildEntities({ self: "", family: [], assets: [] }), [], "tutto vuoto: niente da inserire");
assert.equal(o.buildEntities({ self: "x".repeat(300), family: [], assets: [] })[0].name.length, 120, "nome al massimo 120 caratteri, come nel database");
assert.equal(o.buildEntities({ self: "", family: Array.from({ length: 50 }, (_, i) => ({ role: "other", name: `P${i}` })), assets: [] }).length, o.MAX_ENTITIES);
assert.deepEqual(o.buildEntities({ self: "Casa", family: [], assets: [{ kind: "property", name: "Casa", detail: "" }] }).map((e) => e.entity_type),
  ["person", "property"], "stesso nome ma tipo diverso: sono due cose diverse");

// Guida riaperta: niente doppioni di ciò che esiste già.
assert.deepEqual(o.withoutExisting(out, [{ name: " persona a ", entity_type: "person" }, { name: "Casa al mare", entity_type: "vehicle" }]).map((e) => e.name),
  ["Persona B", "Persona C", "Casa al mare", "Auto di famiglia"]);

// Riepilogo.
assert.equal(o.summaryText(out), "Hai aggiunto 3 persone e 2 beni.");
assert.equal(o.summaryText(out.slice(0, 1)), "Hai aggiunto 1 persona.");
assert.equal(o.summaryText(out.slice(4)), "Hai aggiunto 1 bene.");
assert.match(o.summaryText([]), /Non hai aggiunto/);

console.log("PASS: quando mostrare la guida, persone e beni puliti senza doppioni, limiti, riepilogo");
