-- Test della tabella della guida al primo accesso (migrazione user_onboarding).
-- Transazione annullata con utenti sintetici: non lascia dati.
-- Uso: psql -v ON_ERROR_STOP=1 -f tests/onboarding.sql   (oppure nel SQL Editor di Supabase)
begin;
create temp table esiti(caso text, atteso text, ottenuto text) on commit drop;
grant all on esiti to authenticated, anon;
insert into auth.users(id) values ('0000c1c1-0000-4000-8000-00000000c1c1'), ('0000d2d2-0000-4000-8000-00000000d2d2');

set local role authenticated;
set local request.jwt.claim.sub = '0000c1c1-0000-4000-8000-00000000c1c1';
insert into public.user_onboarding(user_id, skipped) values ('0000c1c1-0000-4000-8000-00000000c1c1', true);
insert into public.user_onboarding(user_id) values ('0000c1c1-0000-4000-8000-00000000c1c1')
  on conflict (user_id) do update set skipped = excluded.skipped, completed_at = now();
insert into esiti values ('completata dopo averla saltata', 'false', (select skipped::text from public.user_onboarding));
do $$ begin
  insert into public.user_onboarding(user_id) values ('0000d2d2-0000-4000-8000-00000000d2d2');
  insert into esiti values ('riga per un altro utente', 'rifiutato', 'accettato');
exception when insufficient_privilege then
  insert into esiti values ('riga per un altro utente', 'rifiutato', 'rifiutato');
end $$;
do $$ begin
  delete from public.user_onboarding;
  insert into esiti values ('cancellazione non permessa', 'rifiutato', 'eseguito');
exception when insufficient_privilege then
  insert into esiti values ('cancellazione non permessa', 'rifiutato', 'rifiutato');
end $$;
set local request.jwt.claim.sub = '0000d2d2-0000-4000-8000-00000000d2d2';
insert into esiti values ('riga altrui invisibile', '0', (select count(*)::text from public.user_onboarding));
reset role;
set local role anon;
do $$ begin
  perform 1 from public.user_onboarding;
  insert into esiti values ('anonimo non legge', 'rifiutato', 'eseguito');
exception when insufficient_privilege then
  insert into esiti values ('anonimo non legge', 'rifiutato', 'rifiutato');
end $$;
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
