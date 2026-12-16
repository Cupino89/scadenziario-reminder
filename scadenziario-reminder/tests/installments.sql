-- Test della creazione delle rate (Fase B2): l'app inserisce tutte le rate con UN solo INSERT di più righe.
-- Verifica: ogni rata ha la sua occorrenza con il suo importo, e se una riga è sbagliata non si salva nessuna rata.
-- Si esegue in una transazione annullata con un utente sintetico: non lascia dati.
-- Uso: psql -v ON_ERROR_STOP=1 -f tests/installments.sql   (oppure nel SQL Editor di Supabase)
begin;

create temp table esiti(caso text, atteso text, ottenuto text) on commit drop;
grant all on esiti to authenticated;

insert into auth.users(id) values ('0000d0d0-0000-4000-8000-00000000d0d0');
set local role authenticated;
set local request.jwt.claim.sub = '0000d0d0-0000-4000-8000-00000000d0d0';

-- Come buildInstallmentRows: 3 rate una tantum, importi diversi.
insert into public.deadlines(user_id, title, category, due_date, recurrence, amount_expected, reminder_days, is_active)
values
  (auth.uid(), 'Tassa di prova – rata 2 di 4', 'Tasse', '2027-06-30', 'none', 100, '{14,3,1}', true),
  (auth.uid(), 'Tassa di prova – rata 3 di 4', 'Tasse', '2027-09-30', 'none', 100, '{14,3,1}', true),
  (auth.uid(), 'Tassa di prova – rata 4 di 4', 'Tasse', '2027-12-31', 'none', 100.50, '{14,3,1}', true);

insert into esiti values ('3 scadenze create', '3', (select count(*)::text from public.deadlines where title like 'Tassa di prova%'));
insert into esiti values ('una occorrenza aperta per rata', '3',
  (select count(*)::text from public.deadline_occurrences o join public.deadlines d on d.id = o.deadline_id
   where d.title like 'Tassa di prova%' and o.status = 'open'));
insert into esiti values ('importo della rata 4 sulla sua occorrenza', '100.50',
  (select o.amount_expected::text from public.deadline_occurrences o join public.deadlines d on d.id = o.deadline_id
   where d.title = 'Tassa di prova – rata 4 di 4'));
insert into esiti values ('data della rata 3 sulla sua occorrenza', '2027-09-30',
  (select o.due_date::text from public.deadline_occurrences o join public.deadlines d on d.id = o.deadline_id
   where d.title = 'Tassa di prova – rata 3 di 4'));

-- Tutto o niente: la seconda riga viola il vincolo dei promemoria (400 giorni), quindi nessuna delle due si salva.
do $$
begin
  begin
    insert into public.deadlines(user_id, title, category, due_date, recurrence, amount_expected, reminder_days, is_active)
    values
      (auth.uid(), 'Piano rotto – rata 1 di 2', 'Tasse', '2027-03-31', 'none', 50, '{14}', true),
      (auth.uid(), 'Piano rotto – rata 2 di 2', 'Tasse', '2027-06-30', 'none', 50, '{400}', true);
  exception when others then
    insert into esiti values ('riga sbagliata: errore', 'errore', 'errore');
  end;
end $$;
insert into esiti values ('riga sbagliata: nessuna rata salvata', '0', (select count(*)::text from public.deadlines where title like 'Piano rotto%'));

reset role;
select caso, atteso, ottenuto, case when atteso is not distinct from ottenuto then 'OK' else 'ERRORE' end as esito from esiti;
do $$ begin
  if exists (select 1 from esiti where atteso is distinct from ottenuto) then raise exception 'Test rate: almeno un caso non torna'; end if;
end $$;
rollback;
