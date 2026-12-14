# Scadenziario Reminder

Web app personale per:

- gestire scadenze fiscali, assicurative e amministrative;
- ricevere reminder Telegram tramite il backend Supabase già configurato;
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
- token Telegram.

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
- manifest PWA installabile.

## Ricorrenze

Quando si registra il pagamento di una scadenza ricorrente, la funzione `register_payment_atomic` segna come pagata l'occorrenza corrente e crea la successiva (mensile, trimestrale, semestrale, annuale o personalizzata). L'ultimo pagamento si può annullare e la scadenza torna alla data precedente.

## PWA e service worker

L'app è installabile su Android come PWA: manifest con icone PNG (192, 512 e maskable) e service worker in `public/sw.js`.

- Le pagine arrivano sempre prima dalla rete; la copia salvata o `offline.html` si usano solo senza connessione.
- I file statici di Next.js (`/_next/static/`) sono salvati e riusati.
- Le richieste a Supabase (dati, login, ricevute) non passano mai dalla cache: sul telefono non resta nessun dato.
- Per forzare la pulizia delle copie salvate dopo un cambio importante, aumentare `VERSION` in `public/sw.js`.
- Il service worker si registra solo in produzione. Test: `python3 tests/service-worker.py` (richiede Playwright e Chrome).

## Struttura del backend

```
supabase/
  schema.sql            istantanea completa del database (tabelle, RLS, funzioni, trigger, permessi, storage, job)
  migrations/           modifiche successive al blocco 4, in ordine
  functions/
    telegram-reminders/ promemoria Telegram giornaliero (chiamato dal job pianificato)
    telegram-test/      invia un messaggio di prova per verificare il collegamento
  storage_policies.sql  solo le policy del bucket receipts (già incluse in schema.sql)
```

Ogni modifica al database va fatta con una nuova migrazione **e** riportata in `schema.sql`, così l'istantanea resta allineata.

## Come ricreare il progetto

Serve solo se il progetto Supabase va ricostruito da zero (nuovo progetto, progetto perso o cancellato).

1. **Nuovo progetto Supabase** nella regione `eu-central-1`. In *Database → Extensions* attivare `pg_cron` e `pg_net`.
2. **Schema.** Aprire `supabase/schema.sql`, sostituire nell'ultima sezione `<PROJECT_REF>` e `<ANON_KEY>` con i valori del nuovo progetto (*Project Settings → API*), poi eseguirlo nel SQL Editor. Crea tabelle, regole RLS, funzioni, trigger, permessi, bucket `receipts` e job delle 10.
3. **Segreti delle Edge Functions.** In *Edge Functions → Secrets* aggiungere `TELEGRAM_BOT_TOKEN` (token del bot ottenuto da @BotFather). `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` sono già disponibili in automatico.
4. **Edge Functions.** Con la Supabase CLI:
   ```bash
   supabase login
   supabase link --project-ref <PROJECT_REF>
   supabase functions deploy telegram-reminders
   supabase functions deploy telegram-test
   ```
   In alternativa si possono creare dal pannello incollando i due `index.ts`.
5. **Auth.** In *Authentication → URL Configuration* impostare il dominio Vercel come Site URL e aggiungere `https://<dominio>/reset-password` tra i Redirect URL. Creare il proprio utente.
6. **Telegram.** Inserire una riga in `telegram_settings` con il proprio `user_id` e il `chat_id` Telegram, poi chiamare `telegram-test` per verificare il collegamento.
7. **Vercel.** Aggiornare `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY` con i valori del nuovo progetto e rifare il deploy.

I dati (scadenze, pagamenti, file nel bucket) non sono nel repository: per conservarli servono un backup del database e una copia del bucket `receipts`.
