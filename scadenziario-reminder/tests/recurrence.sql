-- Test delle date ricorrenti con il "giorno di riferimento" (migrazione 20261214103825).
-- Si esegue in una transazione annullata con un utente sintetico: non lascia dati.
-- Uso: psql -v ON_ERROR_STOP=1 -f tests/recurrence.sql   (oppure nel SQL Editor di Supabase)
begin;

create temp table esiti(caso text, atteso text, ottenuto text) on commit drop;
grant all on esiti to authenticated;

-- Funzione pura: sequenze di date dal giorno di riferimento.
create temp table seq as
with recursive
  m(n, d) as (select 0, date '2027-01-31' union all select n + 1, public.next_deadline_date(d, 'monthly', null, null, 31) from m where n < 5),
  y(n, d) as (select 0, date '2028-02-29' union all select n + 1, public.next_deadline_date(d, 'yearly', null, null, 29) from y where n < 4),
  s(n, d) as (select 0, date '2027-05-31' union all select n + 1, public.next_deadline_date(d, 'semiannual', null, null, 31) from s where n < 2),
  q(n, d) as (select 0, date '2026-11-30' union all select n + 1, public.next_deadline_date(d, 'quarterly', null, null, 30) from q where n < 4),
  c(n, d) as (select 0, date '2026-12-31' union all select n + 1, public.next_deadline_date(d, 'custom', 2, 'months', 31) from c where n < 4)
select 'mensile 31' as caso, (select string_agg(d::text, ' ' order by n) from m) as date
union all select 'annuale 29/2', (select string_agg(d::text, ' ' order by n) from y)
union all select 'semestrale 31/5', (select string_agg(d::text, ' ' order by n) from s)
union all select 'trimestrale 30/11', (select string_agg(d::text, ' ' order by n) from q)
union all select 'ogni 2 mesi 31/12', (select string_agg(d::text, ' ' order by n) from c);

insert into esiti select caso, atteso, (select date from seq where seq.caso = v.caso) from (values
  ('mensile 31', '2027-01-31 2027-02-28 2027-03-31 2027-04-30 2027-05-31 2027-06-30'),
  ('annuale 29/2', '2028-02-29 2029-02-28 2030-02-28 2031-02-28 2032-02-29'),
  ('semestrale 31/5', '2027-05-31 2027-11-30 2028-05-31'),
  ('trimestrale 30/11', '2026-11-30 2027-02-28 2027-05-30 2027-08-30 2027-11-30'),
  ('ogni 2 mesi 31/12', '2026-12-31 2027-02-28 2027-04-30 2027-06-30 2027-08-31')
) v(caso, atteso);

insert into esiti values
  ('giorno 15 invariato', '2027-01-15', public.next_deadline_date('2026-12-15', 'monthly', null, null, 15)::text),
  ('10 giorni', '2027-01-10', public.next_deadline_date('2026-12-31', 'custom', 10, 'days', 31)::text),
  ('2 settimane', '2027-01-14', public.next_deadline_date('2026-12-31', 'custom', 2, 'weeks', 31)::text),
  ('senza riferimento: come prima', '2027-02-28', public.next_deadline_date('2027-01-31', 'monthly', null, null)::text),
  ('una tantum', null, public.next_deadline_date('2026-12-31', 'none', null, null, 31)::text);

-- Percorso reale con un utente sintetico.
insert into auth.users(id) values ('0000a0a0-0000-4000-8000-00000000a0a0');
set local role authenticated;
set local request.jwt.claim.sub = '0000a0a0-0000-4000-8000-00000000a0a0';

insert into public.deadlines(user_id, title, category, due_date, recurrence)
values (auth.uid(), 'Test affitto 31', 'Casa', '2027-01-31', 'monthly');
insert into esiti values ('riferimento iniziale', '31', (select anchor_day::text from public.deadlines where title = 'Test affitto 31'));

insert into esiti select 'pagamento 1', '2027-02-28', next_due_date::text
  from public.register_payment_atomic((select id from public.deadlines where title = 'Test affitto 31'), '2027-01-30', 500);
insert into esiti select 'pagamento 2 (dopo febbraio)', '2027-03-31', next_due_date::text
  from public.register_payment_atomic((select id from public.deadlines where title = 'Test affitto 31'), '2027-02-27', 500);
insert into esiti select 'pagamento 3', '2027-04-30', next_due_date::text
  from public.register_payment_atomic((select id from public.deadlines where title = 'Test affitto 31'), '2027-03-30', 500);
insert into esiti values ('riferimento conservato al 30/4', '31', (select anchor_day::text from public.deadlines where title = 'Test affitto 31'));

insert into esiti select 'salta', '2027-05-31', next_due_date::text
  from public.skip_current_occurrence((select id from public.deadlines where title = 'Test affitto 31'));
insert into esiti select 'ripristina', '2027-04-30', restored_due_date::text
  from public.restore_skipped_occurrence((select o.id from public.deadline_occurrences o join public.deadlines d on d.id = o.deadline_id
                                          where d.title = 'Test affitto 31' and o.status = 'skipped'));
-- In una sola transazione now() è uguale per tutti i pagamenti: si danno orari distinti in ordine di
-- pagamento, come avviene nell'uso reale (una richiesta per pagamento).
update public.payments p set created_at = now() + (p.paid_at - date '2027-01-01') * interval '1 second'
where p.deadline_id = (select id from public.deadlines where title = 'Test affitto 31');
insert into esiti select 'annulla ultimo pagamento', '2027-03-31', restored_due_date::text
  from public.delete_latest_payment_and_restore((select p.id from public.payments p join public.deadlines d on d.id = p.deadline_id
                                                 where d.title = 'Test affitto 31' order by p.created_at desc, p.id desc limit 1));
insert into esiti values ('riferimento dopo annullamento', '31', (select anchor_day::text from public.deadlines where title = 'Test affitto 31'));

update public.deadlines set due_date = '2027-03-15' where title = 'Test affitto 31';
insert into esiti values ('modifica manuale al 15', '15', (select anchor_day::text from public.deadlines where title = 'Test affitto 31'));
insert into esiti select 'pagamento dopo la modifica', '2027-04-15', next_due_date::text
  from public.register_payment_atomic((select id from public.deadlines where title = 'Test affitto 31'), '2027-03-14', 500);
update public.deadlines set due_date = '2027-05-31' where title = 'Test affitto 31';
insert into esiti values ('modifica manuale al 31', '31', (select anchor_day::text from public.deadlines where title = 'Test affitto 31'));

reset role;

-- Riepilogo: si ferma con un errore se un caso non torna.
select caso, atteso, ottenuto, case when atteso is not distinct from ottenuto then 'OK' else 'ERRORE' end as esito from esiti;
do $$
declare v_errori int;
begin
  select count(*) into v_errori from esiti where atteso is distinct from ottenuto;
  if v_errori > 0 then raise exception '% casi non tornano', v_errori; end if;
  raise notice 'PASS: % casi', (select count(*) from esiti);
end $$;

rollback;
