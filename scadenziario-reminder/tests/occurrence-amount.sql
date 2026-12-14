-- Test dell'importo previsto congelato sull'occorrenza (migrazione 20261214134548).
-- Scenario: una scadenza annuale prevista a 600 €, poi 650 €, poi 700 €. Lo storico non deve cambiare.
-- Si esegue in una transazione annullata con un utente sintetico: non lascia dati.
-- Uso: psql -v ON_ERROR_STOP=1 -f tests/occurrence-amount.sql   (oppure nel SQL Editor di Supabase)
begin;

create temp table esiti(caso text, atteso text, ottenuto text) on commit drop;
grant all on esiti to authenticated;

insert into auth.users(id) values ('0000b0b0-0000-4000-8000-00000000b0b0'), ('0000c0c0-0000-4000-8000-00000000c0c0');
set local role authenticated;
set local request.jwt.claim.sub = '0000b0b0-0000-4000-8000-00000000b0b0';

insert into public.deadlines(user_id, title, category, due_date, recurrence, amount_expected)
values (auth.uid(), 'Test assicurazione', 'Assicurazioni', '2025-03-01', 'yearly', 600);

create temp view occ as
  select o.due_date, o.status, o.amount_expected
  from public.deadline_occurrences o join public.deadlines d on d.id = o.deadline_id
  where d.title = 'Test assicurazione';
grant select on occ to authenticated;

insert into esiti values ('prima occorrenza prende 600', '600', (select amount_expected::text from occ where due_date = '2025-03-01'));

-- 2025: pagata 600. La successiva (2026) nasce a 600.
select public.register_payment_atomic((select id from public.deadlines where title = 'Test assicurazione'), '2025-02-28', 600);
insert into esiti values ('2026 nasce a 600', '600', (select amount_expected::text from occ where due_date = '2026-03-01'));

-- Aumento a 650: cambia la 2026 aperta, non la 2025 pagata.
update public.deadlines set amount_expected = 650 where title = 'Test assicurazione';
insert into esiti values
  ('2025 pagata resta 600', '600', (select amount_expected::text from occ where due_date = '2025-03-01')),
  ('2026 aperta passa a 650', '650', (select amount_expected::text from occ where due_date = '2026-03-01'));

-- 2026: pagata 650, poi aumento a 700 per il 2027.
select public.register_payment_atomic((select id from public.deadlines where title = 'Test assicurazione'), '2026-02-27', 650);
update public.deadlines set amount_expected = 700 where title = 'Test assicurazione';
insert into esiti values
  ('2025 resta 600', '600', (select amount_expected::text from occ where due_date = '2025-03-01')),
  ('2026 resta 650', '650', (select amount_expected::text from occ where due_date = '2026-03-01')),
  ('2027 aperta a 700', '700', (select amount_expected::text from occ where due_date = '2027-03-01'));

-- Previsto contro pagato per occorrenza: scostamento zero negli anni già pagati.
insert into esiti values ('scostamento storico', '0 0', (
  select string_agg((p.amount_paid - o.amount_expected)::int::text, ' ' order by o.due_date)
  from public.payments p join public.deadline_occurrences o on o.id = p.occurrence_id
  join public.deadlines d on d.id = p.deadline_id where d.title = 'Test assicurazione'));

-- Una saltata conserva il suo importo anche se poi l'importo cambia.
select public.skip_current_occurrence((select id from public.deadlines where title = 'Test assicurazione'));
update public.deadlines set amount_expected = 720 where title = 'Test assicurazione';
insert into esiti values
  ('2027 saltata resta 700', '700', (select amount_expected::text from occ where due_date = '2027-03-01')),
  ('2028 aperta a 720', '720', (select amount_expected::text from occ where due_date = '2028-03-01'));

-- Importo tolto dalla scadenza: le aperte restano senza importo, lo storico no.
update public.deadlines set amount_expected = null where title = 'Test assicurazione';
insert into esiti values
  ('2028 aperta senza importo', null, (select amount_expected::text from occ where due_date = '2028-03-01')),
  ('2026 resta 650 dopo la rimozione', '650', (select amount_expected::text from occ where due_date = '2026-03-01'));
update public.deadlines set amount_expected = 720 where title = 'Test assicurazione';

-- Riepilogo: occorrenza aperta e ricorrenze previste con l'importo giusto.
insert into esiti values ('riepilogo 2028 e 2029', '2028-03-01 open 720 | 2029-03-01 planned 720', (
  select string_agg(event_date || ' ' || state || ' ' || amount::int, ' | ' order by event_date)
  from public.my_upcoming_deadlines('2028-01-01', 500) where title = 'Test assicurazione'));

-- Un altro utente non vede niente.
set local request.jwt.claim.sub = '0000c0c0-0000-4000-8000-00000000c0c0';
insert into esiti values ('altro utente', '0', (select count(*)::text from occ));

reset role;

select caso, atteso, ottenuto, case when atteso is not distinct from ottenuto then 'OK' else 'ERRORE' end as esito from esiti;
do $$
declare v_errori int;
begin
  select count(*) into v_errori from esiti where atteso is distinct from ottenuto;
  if v_errori > 0 then raise exception '% casi non tornano', v_errori; end if;
  raise notice 'PASS: % casi', (select count(*) from esiti);
end $$;

rollback;
