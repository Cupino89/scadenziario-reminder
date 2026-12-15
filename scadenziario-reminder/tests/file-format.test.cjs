// Test delle funzioni sui file allegati (src/lib/fileFormat.ts).
// Uso:
//   tsc --ignoreConfig src/lib/fileFormat.ts --outDir /tmp/ffbuild --module commonjs --target es2017 --lib es2017 --skipLibCheck
//   node tests/file-format.test.cjs /tmp/ffbuild/fileFormat.js
const assert = require("node:assert/strict");
const f = require(process.argv[2]);
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

assert.equal(f.formatSize(820), "820 B");
assert.equal(f.formatSize(250_000), "244 KB");
assert.equal(f.formatSize(1_258_291), "1,2 MB");
assert.equal(f.formatSize(6_237_000), "5,9 MB");
for (const bad of [null, undefined, -1, NaN]) assert.equal(f.formatSize(bad), "");

// tipo ricavato dall'estensione quando il telefono non lo dichiara o lo dichiara generico
assert.equal(f.mimeOf({ type: "", name: "Contratto.DOCX" }), DOCX);
assert.equal(f.mimeOf({ type: "application/octet-stream", name: "vecchio.doc" }), "application/msword");
assert.equal(f.mimeOf({ type: "image/png", name: "x.jpg" }), "image/png", "conta il tipo dichiarato");
assert.equal(f.mimeOf({ type: "", name: "senza-estensione" }), "");

assert.equal(f.fileKind("application/pdf"), "pdf");
assert.equal(f.fileKind(DOCX), "word");
assert.equal(f.fileKind("", "lettera.doc"), "word");
assert.equal(f.fileKind("image/jpeg"), "image");
assert.equal(f.fileKind("", "Bolletta.PDF"), "pdf");
assert.equal(f.fileKind(null, "foto.jpg"), "image");
assert.equal(f.fileKind("text/plain", "x.pdf"), "other");

// classificazione: archivio (Word ammesso) e AI (solo foto e PDF)
const c = (type, name, w) => f.classifyFile({ type, name }, w);
assert.equal(c("application/pdf", "a.pdf"), "ok");
assert.equal(c("image/jpeg", "a.jpg"), "ok");
assert.equal(c("image/png", "a.png"), "ok");
assert.equal(c(DOCX, "a.docx", true), "ok");
assert.equal(c("", "a.doc", true), "ok");
assert.equal(c(DOCX, "a.docx", false), "reject", "l'AI non legge Word");
assert.equal(c("image/heic", "IMG_1.heic"), "convert");
assert.equal(c("", "IMG_2.HEIF"), "convert");
assert.equal(c("image/webp", "s.webp"), "convert");
assert.equal(c("image/svg+xml", "logo.svg"), "reject");
assert.equal(c("text/plain", "note.txt"), "reject");
assert.equal(c("", "senza-estensione"), "reject");
// i tipi ammessi "ok" coincidono con quelli dell'archivio
for (const m of f.ARCHIVE_MIMES) assert.equal(c(m, "x", true), "ok", m);

assert.match(f.documentAccept(true), /\.docx/);
assert.doesNotMatch(f.documentAccept(false), /msword|\.doc/);
assert.equal(f.documentAccept(false), "application/pdf,.pdf");

assert.equal(f.rejectedMessage([]), "");
assert.equal(f.rejectedMessage(["note.txt"]), '"note.txt" non è stato aggiunto: sono ammessi foto, PDF e Word.');
assert.equal(f.rejectedMessage(["a.txt", "b.zip"], false), "2 file non aggiunti (a.txt, b.zip): sono ammessi foto e PDF.");

console.log("PASS: dimensioni, tipo dall'estensione, icone, foto da convertire, Word solo in archivio, messaggi");
