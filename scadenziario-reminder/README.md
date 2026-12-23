# Scadenziario Reminder

Web app personale per:

- gestire scadenze fiscali, assicurative e amministrative;
- ricevere i promemoria come notifiche push sul telefono e nel calendario;
- registrare pagamenti;
- caricare e consultare ricevute PDF o immagini;
- usare l'app da PC e smartphone.

## Tecnologie

- Next.js
- TypeScript
- Tailwind CSS
- Supabase Auth, Database e Storage
- Vercel

## Configurazione variabili ambiente

Su Vercel aggiungere:

```env
NEXT_PUBLIC_SUPABASE_URL=https://mamrrklbqpjtsqbrfgei.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=LA_TUA_CHIAVE_ANON
```

Non inserire mai nel repository:

- password Supabase;
- service role key;
- chiavi dei fornitori AI.

## Policy Storage

Il bucket `receipts` deve essere privato.

Nel SQL Editor Supabase eseguire il file:

`supabase/storage_policies.sql`

Questo permette all'utente autenticato di gestire solo file il cui percorso inizia dal proprio `user_id`.

## Deploy su Vercel

1. Caricare questi file nel repository GitHub.
2. Su Vercel scegliere **Add New → Project**.
3. Importare il repository.
4. Aggiungere le due variabili ambiente.
5. Avviare il deploy.
6. In Supabase Auth impostare il dominio Vercel come Site URL.

## Funzioni incluse

- login Supabase;
- dashboard con scadute, 7/30/90 giorni, ricerca e filtri;
- creazione, modifica ed eliminazione scadenze;
- importi previsti;
- reminder configurabili;
- registrazione pagamenti;
- upload ricevute;
- signed URL temporanei;
- storico pagamenti;
- riepilogo di spese e previsioni;
- manifest PWA installabile.

## Guida al primo accesso

Chi entra per la prima volta (nessuna scadenza, nessuna persona o bene, guida mai vista) viene portato dalla dashboard a **/benvenuto**: cinque passi per inserire il proprio nome e i familiari, la casa e i veicoli (indirizzo e targa facoltativi), attivare le notifiche push e creare la prima scadenza con l'AI. Si può saltare in qualsiasi momento. Completata o saltata, viene registrata nella tabella `user_onboarding` (migrazione `20261214203742`) e non ricompare; si può riaprire da *Persone e beni* senza creare doppioni. Logica in `src/lib/onboarding.ts`, test: `tests/onboarding.test.cjs` e `tests/onboarding.sql`.

## Creazione con l'AI

Nella pagina **Nuova scadenza** (o con **✨ Crea con AI** nella dashboard) si descrive la scadenza a parole, anche dettandola con il microfono della tastiera. L'AI **propone** i campi del modulo; l'utente li controlla e salva come sempre. L'AI non scrive mai nel database delle scadenze.

- **Edge Function `ai-draft`** (`verify_jwt = false`, controlla da sé il token dell'utente): quote → fornitore AI → validazione di ogni campo → registro dei costi. La risposta contiene la proposta e gli avvisi da controllare.
- **Fornitore intercambiabile** (`supabase/functions/_shared/ai/providers.ts`), scelto dai segreti della funzione:
  - `AI_PROVIDER` = `anthropic` (predefinito) oppure `openai`;
  - `ANTHROPIC_API_KEY` oppure `OPENAI_API_KEY`;
  - `AI_MODEL` facoltativo (predefiniti `claude-haiku-5-5` e `gpt-6-luna`).
  Cambiare fornitore non richiede modifiche all'app né al database.
- **Validazione** (`supabase/functions/_shared/ai/draft.ts`): categoria, data, ricorrenza, importo, promemoria, persona e bene vengono controllati; i dati non validi vengono scartati con un avviso. Persone e beni possono essere solo quelli dell'utente.
- **Quote e tetto di spesa** (tabelle `ai_settings` e `ai_requests`, migrazione `20261214144222`): per utente 5 richieste al minuto e 30 al giorno, 300 al giorno in totale, budget mensile 3 $, testo massimo 600 caratteri. Si cambiano modificando la riga di `ai_settings` dal pannello Supabase; `per_user_per_day = 0` disattiva la funzione. Il registro conserva token, costo stimato ed esito, mai il testo scritto dall'utente.
- **Doppioni**: prima di salvare l'app segnala scadenze esistenti con titolo simile, stessa categoria e collegamento, oppure stesso importo, a pochi giorni di distanza (`src/lib/aiDraft.ts`).
- **Da foto o PDF** (Fase B1, migrazione `20261214152208`): tre pulsanti: Fotocamera, Galleria e Documento (solo PDF: l'AI non legge Word). La foto viene ridotta a 1600 pixel e compressa in JPG sul telefono (`src/lib/documentPrep.ts`); i PDF fino a 3 MB e 5 pagine. La funzione controlla il tipo reale dai primi byte del file (`supabase/functions/_shared/ai/document.ts`), usa uno schema esteso con tipo di documento, ente e codice di pagamento (mai IBAN) e le stesse validazioni del testo. La prima volta serve il consenso (tabella `ai_consents`), perché il documento viene inviato al fornitore AI. Quota separata: `per_user_documents_per_day` (10). Il documento non viene conservato finché non si preme Salva: allora diventa un allegato della scadenza (originale se PDF/JPG/PNG fino a 10 MB, altrimenti la copia compressa). Più rate nello stesso documento: vedi **Rate** qui sotto.
- **Persone e beni mancanti**: se l'intestatario o il bene (indirizzo di fornitura, targa) non sono tra quelli dell'utente, l'AI li restituisce in `new_owner_name` e `new_asset` (solo nome; per il bene nome, tipo casa/auto e indirizzo o targa). Il server sistema le maiuscole e scarta codici fiscali, IBAN, e-mail e numeri lunghi (`validateSuggestions`). Nella proposta compare un riquadro "Aggiungi e collega" con il nome modificabile, oppure "Sì, è …" se esiste già una persona o un bene simile (nome e cognome invertiti, la persona "Io", stessa targa o stesso indirizzo: `src/lib/entityMatch.ts`, test `tests/entity-match.test.cjs`), oppure "Lascia vuoto". Niente viene salvato finché non si preme "Aggiungi".
- **Rate** (Fase B2): l'AI elenca tutte le rate (`installments`, fino a 12, anche quelle già scadute) e l'eventuale pagamento in unica soluzione offerto in alternativa (`single_payment`). Il server scarta date inesistenti, doppie o fuori intervallo e importi non plausibili; con meno di 2 rate valide non c'è piano (`validatePlan` in `supabase/functions/_shared/ai/draft.ts`). Nell'app si sceglie "A rate" (con una casella per rata; quelle già scadute partono non selezionate) oppure "Unica soluzione", che torna al modulo normale. Ogni rata diventa una scadenza una tantum "Titolo – rata n di N" con categoria, persona, bene, promemoria e note in comune; tutte le rate si salvano con un solo inserimento, quindi o tutte o nessuna (`src/lib/installments.ts`, test `tests/installments.test.cjs` e `tests/installments.sql`). Il documento viene allegato a ogni rata come file separato, così eliminarlo da una rata non lo toglie alle altre. Il controllo doppioni guarda ogni rata (`findPlanDuplicates`).
- **Test**: `tests/ai-draft.test.mjs` (validazione, adattatori Anthropic e OpenAI con risposte simulate, funzione completa), `tests/ai-document.test.mjs` (foto e PDF), `tests/ai-quota.sql`, `tests/ai-documents.sql`, `tests/ai-duplicates.test.cjs`, `tests/document-prep.test.cjs`.

## Promemoria

Nel modulo della scadenza gli anticipi si scelgono con pulsanti: 90, 60, 30, 14, 7, 3, 1 giorni e il giorno stesso, più un valore personalizzato da 0 a 365 giorni. Al massimo 10 anticipi; nessuna selezione significa nessun promemoria. Le stesse regole sono controllate dal database (vincolo `deadlines_reminder_days_check`, migrazione `20261214135942`). Logica in `src/lib/reminderDays.ts`, test: `tests/reminder-days.test.cjs`.

## Ricorrenze

Quando si registra il pagamento di una scadenza ricorrente, la funzione `register_payment_atomic` segna come pagata l'occorrenza corrente e crea la successiva (mensile, trimestrale, semestrale, annuale o personalizzata). L'ultimo pagamento si può annullare e la scadenza torna alla data precedente.

La data successiva usa il **giorno di riferimento** della scadenza (`deadlines.anchor_day`): una scadenza del 31 va al 28 (o 29) febbraio e torna al 31 marzo, il 30 aprile, il 31 maggio; il 29 febbraio torna nei soli anni bisestili. Il giorno di riferimento è il giorno della data iniziale e si aggiorna quando si modifica la data a mano, tranne quando la data è l'ultimo giorno di un mese più corto (es. 28/2 per una scadenza del 31). Test: `tests/recurrence.sql` (transazione annullata, utente sintetico).

## PWA e service worker

### Caricamento degli allegati

Ovunque si allegano file (documenti del pagamento, modulo "Registra pagamento", creazione con AI) ci sono tre pulsanti distinti, così Android non mostra il menu "Fotocamera / File" (`src/components/FilePickButtons.tsx`):

- **Fotocamera**: scatta subito (`capture="environment"`); sul computer è nascosto.
- **Galleria**: solo immagini (`accept="image/*"`). Le foto HEIC/WEBP vengono convertite in JPG a 2.400 pixel nel telefono; se il browser non sa aprirle compare un avviso.
- **Documento**: PDF e Word (.doc, .docx); nella creazione con AI solo PDF. È l'unico pulsante che apre l'archivio dei file.

Nei documenti del pagamento si sceglie prima il tipo con i pulsanti a pastiglia, poi il caricamento parte subito. Formati ammessi nell'archivio: PDF, JPG, PNG e Word fino a 10 MB (bucket `receipts`, migrazione `20261215120000`). Le funzioni sui formati sono in `src/lib/fileFormat.ts` (test: `tests/file-format.test.cjs`).

L'app è installabile su Android come PWA: manifest con icone PNG (192, 512 e maskable) e service worker in `public/sw.js`.

- Le pagine arrivano sempre prima dalla rete; la copia salvata o `offline.html` si usano solo senza connessione.
- I file statici di Next.js (`/_next/static/`) sono salvati e riusati.
- Le richieste a Supabase (dati, login, ricevute) non passano mai dalla cache: sul telefono non resta nessun dato.
- Per forzare la pulizia delle copie salvate dopo un cambio importante, aumentare `VERSION` in `public/sw.js`.
- Il service worker si registra solo in produzione. Test: `python3 tests/service-worker.py` (richiede Playwright e Chrome).

## Esportazione completa

Dalla pagina **Esporta** si scarica un unico file `Scadenziario-esportazione-AAAA-MM-GG.zip`, creato nel browser con i dati dell'utente collegato:

- `LEGGIMI.txt` con data, conteggi ed eventuali file non scaricati;
- `scadenze.csv`, `occorrenze.csv`, `pagamenti.csv`, `documenti.csv`, `persone-e-beni.csv` per Excel in italiano (punto e virgola, virgola decimale, date gg/mm/aaaa, UTF-8 con BOM; i testi che inizierebbero con `= + - @` sono protetti con un apostrofo);
- `riepilogo.csv` con il totale pagato per anno e categoria;
- `dati-completi.json` con le tabelle complete, per un eventuale ripristino;
- `documenti/<scadenza>_<id>/` con ricevute e documenti, e `documenti/non-collegati/` per i file presenti nel deposito ma non collegati a niente.

Lo ZIP è scritto senza librerie esterne (`src/lib/export/zip.ts`, file non compressi, nomi UTF-8). Test: `tests/export.test.cjs` (lo ZIP prodotto viene verificato con `zipfile` di Python).

## Riepilogo

La pagina **Riepilogo** mostra, per l'anno scelto:

- quanto è stato pagato e la variazione rispetto allo stesso periodo dell'anno prima (per gli anni passati, rispetto all'intero anno precedente); i pagamenti senza importo sono contati ma esclusi dai totali;
- quanto c'è da pagare nei prossimi 30 giorni e le scadenze già passate e non pagate;
- il pagato per categoria, con il valore dell'anno prima;
- la previsione dei prossimi 12 mesi: occorrenze aperte più ricorrenze future calcolate con la stessa regola del calendario (giorno di riferimento), con l'importo previsto attuale; toccando un mese si vedono le scadenze;
- il confronto previsto contro pagato per ogni scadenza con un importo previsto.

Il previsto è congelato su ogni occorrenza (colonna `deadline_occurrences.amount_expected`, migrazione `20261214134548`): cambiando l'importo previsto di una scadenza si aggiornano solo le occorrenze ancora aperte, mentre pagate e saltate conservano il loro valore, così lo storico non cambia. Test: `tests/occurrence-amount.sql`.

Le scadenze nel cestino sono escluse, come nella pagina Pagamenti. I dati futuri arrivano dalla funzione `my_upcoming_deadlines` (migrazione `20261214110336`), i calcoli sono in `src/lib/summary.ts`. Test: `tests/summary.test.cjs`.

## Calendario in abbonamento

Da **Notifiche → Scadenze nel calendario** si crea un indirizzo segreto `https://<sito>/calendario/<codice>.ics` da aggiungere a Google Calendar (o a qualunque calendario che supporti l'abbonamento iCalendar). Il calendario si aggiorna da solo quando Google lo riscarica (di solito ogni qualche ora).

L'app Android di Google Calendar non aggiunge calendari da indirizzo: va fatto da calendar.google.com (sul telefono con Chrome in modalità *Sito desktop*), poi nell'app **Impostazioni → account → Mostra altro → Scadenziario → Sincronizza**. In alternativa, su Android, l'app ICSx⁵ si abbona direttamente all'indirizzo. La pagina dell'app riporta questi passi.

- **Contenuto:** solo titolo e categoria ("IMU · Tasse"), niente importi né note. Da pagare, pagate (✓), scadute (⚠) e ricorrenze future previste; dai 12 mesi passati ai 12 mesi futuri. Eventi di tutto il giorno con link alla scadenza nell'app.
- **Percorso:** il sito inoltra `/calendario/*` alla Edge Function `calendar-feed` (rewrite in `next.config.ts`), che legge gli eventi con `calendar_feed(token)` (solo service_role) e produce il file con `supabase/functions/calendar-feed/ics.ts`. L'indirizzo resta lo stesso anche se il database si sposta.
- **Sicurezza:** il codice è di 48 cifre esadecimali (192 bit), creato dal database; "Genera nuovo indirizzo" invalida subito il precedente, "Disattiva" lo cancella. La pagina mostra quando un calendario ha scaricato l'indirizzo l'ultima volta.
- **Test:** `node tests/calendar-feed.test.mjs` (formato iCalendar verificato anche da un controllo indipendente in Python).

## Notifiche push

I promemoria arrivano anche a telefono bloccato (Web Push). Si attivano da **Notifiche → Notifiche sul telefono**, una volta per ogni dispositivo; il pulsante "Invia notifica di prova" verifica il collegamento.

- **Cosa arriva:** gli stessi promemoria della pagina Notifiche (preavvisi impostati in ogni scadenza), solo quelli di oggi o di ieri, mai due volte allo stesso dispositivo. Toccando la notifica si apre la scadenza.
- **Quando:** all'orario scelto dall'utente nella sezione *Notifiche sul telefono* (predefinito 10:05, ora italiana: niente salti con l'ora legale). Il job `push-reminders-daily` gira ogni ora alle :05 e invia i promemoria di oggi a chi ha l'orario già arrivato, più quelli di ieri non consegnati. Un dispositivo che fallisce 5 volte per lo stesso promemoria non viene più riprovato. (Telegram è stato dismesso il 14/12/2026: i promemoria arrivano solo come notifiche push.)
- **Come funziona:** la Edge Function `push-reminders` crea i promemoria maturati (`generate_due_reminders`), legge quelli da inviare (`pending_push_deliveries`), cifra e firma ogni messaggio (`supabase/functions/_shared/webpush.ts`, RFC 8291 e RFC 8292, senza librerie esterne) e registra l'esito (`record_push_result`). Un invio fallito viene ritentato il giorno dopo; un dispositivo revocato (HTTP 404/410) viene rimosso.
- **Segreti:** nessuno da configurare. Il segreto del job è generato dal database e le chiavi VAPID dalla funzione al primo avvio; stanno entrambi nel Vault di Supabase (`push_cron_secret`, `push_vapid_keys`) e li legge solo il server.
- **Test:** `node tests/webpush.test.mjs` (cifratura confrontata con l'esempio ufficiale RFC 8291), `node tests/push-reminders.test.mjs` (funzione con Supabase e servizi push simulati), `python3 tests/service-worker.py` (notifica mostrata dal service worker in Chrome).

Se un giorno servisse sostituire le chiavi VAPID, tutti i dispositivi andrebbero riattivati: per questo `store_push_vapid_keys` non sovrascrive mai chiavi esistenti.

## Struttura del backend

```
supabase/
  schema.sql            istantanea completa del database (tabelle, RLS, funzioni, trigger, permessi, storage, job)
  migrations/           modifiche successive al blocco 4, in ordine
  functions/
    _shared/webpush.ts  cifratura e firma VAPID dei messaggi push
    push-reminders/     notifiche push giornaliere e di prova (verify_jwt = false)
    calendar-feed/      calendario in abbonamento .ics (verify_jwt = false)
  storage_policies.sql  solo le policy del bucket receipts (già incluse in schema.sql)
```

Ogni modifica al database va fatta con una nuova migrazione **e** riportata in `schema.sql`, così l'istantanea resta allineata.

## Come ricreare il progetto

Serve solo se il progetto Supabase va ricostruito da zero (nuovo progetto, progetto perso o cancellato).

1. **Nuovo progetto Supabase** nella regione `eu-central-1`. In *Database → Extensions* attivare `pg_cron` e `pg_net`.
2. **Schema.** Aprire `supabase/schema.sql`, sostituire nell'ultima sezione `<PROJECT_REF>` con il riferimento del nuovo progetto (*Project Settings → API*), poi eseguirlo nel SQL Editor. Crea tabelle, regole RLS, funzioni, trigger, permessi, bucket `receipts` e job orario delle notifiche push.
3. **Segreti delle Edge Functions.** In *Edge Functions → Secrets* aggiungere `ANTHROPIC_API_KEY` per la creazione con l'AI (oppure `AI_PROVIDER=openai` e `OPENAI_API_KEY`). `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` sono già disponibili in automatico.
4. **Edge Functions.** Con la Supabase CLI:
   ```bash
   supabase login
   supabase link --project-ref <PROJECT_REF>
   supabase functions deploy push-reminders --no-verify-jwt
   supabase functions deploy calendar-feed --no-verify-jwt
   supabase functions deploy ai-draft --no-verify-jwt
   ```
   In alternativa si possono creare dal pannello, caricando anche i file di `supabase/functions/_shared/`.
5. **Auth.** In *Authentication → URL Configuration* impostare il dominio Vercel come Site URL e aggiungere `https://<dominio>/reset-password` tra i Redirect URL. Creare il proprio utente.
6. **Vercel.** Aggiornare `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY` con i valori del nuovo progetto e rifare il deploy.

I dati (scadenze, pagamenti, file nel bucket) non sono nel repository: per conservarli servono un backup del database e una copia del bucket `receipts`.
