-- Test: eliminare una persona o un bene collegati a scadenze (anche eliminate) deve riuscire
-- e lasciare le scadenze al loro proprietario, solo senza collegamento.
-- Transazione annullata con un utente sintetico: non lascia dati.
-- Uso: psql -v ON_ERROR_STOP=1 -f tests/entity-delete.sql   (oppure nel SQL Editor di Supabase)
begin;
create temp table esiti(caso text, atteso text, ottenuto text) on commit drop;
grant all on esiti to authenticated;

insert into auth.users(id) values ('0000e1e1-0000-4000-8000-00000000e1e1');
set local role authenticated;
set local request.jwt.claim.sub = '0000e1e1-0000-4000-8000-00000000e1e1';

insert into public.entities(id, user_id, name, entity_type) values
  ('0000e1e1-0000-4000-8000-0000000000a1', auth.uid(), 'Persona di prova', 'person'),
  ('0000e1e1-0000-4000-8000-0000000000b1', auth.uid(), 'Casa di prova', 'property');
insert into public.deadlines(user_id, title, category, due_date, recurrence, reminder_days, is_active, owner_id, asset_id, entity_id)
values (auth.uid(), 'Scadenza collegata', 'Tasse', '2027-03-31', 'none', '{14}', true,
        '0000e1e1-0000-4000-8000-0000000000a1', '0000e1e1-0000-4000-8000-0000000000b1', '0000e1e1-0000-4000-8000-0000000000b1');

delete from public.entities where id = '0000e1e1-0000-4000-8000-0000000000a1';
delete from public.entities where id = '0000e1e1-0000-4000-8000-0000000000b1';

insert into esiti values ('persona e bene eliminati', '0',
  (select count(*)::text from public.entities where name in ('Persona di prova', 'Casa di prova')));
insert into esiti values ('la scadenza resta', '1', (select count(*)::text from public.deadlines where title = 'Scadenza collegata'));
insert into esiti values ('resta dello stesso utente', 'true',
  (select (user_id = auth.uid())::text from public.deadlines where title = 'Scadenza collegata'));
insert into esiti values ('collegamenti svuotati', 'null|null|null',
  (select coalesce(owner_id::text, 'null') || '|' || coalesce(asset_id::text, 'null') || '|' || coalesce(entity_id::text, 'null')
   from public.deadlines where title = 'Scadenza collegata'));

reset role;
select caso, atteso, ottenuto, case when atteso is not distinct from ottenuto then 'OK' else 'ERRORE' end as esito from esiti;
do $$ begin
  if exists (select 1 from esiti where atteso is distinct from ottenuto) then raise exception 'Test eliminazione: almeno un caso non torna'; end if;
end $$;
rollback;
