-- Test delle quote e del registro AI (migrazione ai_requests).
-- Transazione annullata con utenti sintetici: non lascia dati.
-- Uso: psql -v ON_ERROR_STOP=1 -f tests/ai-quota.sql   (oppure nel SQL Editor di Supabase)
begin;

create temp table esiti(caso text, atteso text, ottenuto text) on commit drop;
grant all on esiti to authenticated, service_role, anon;

insert into auth.users(id) values ('0000e0e0-0000-4000-8000-00000000e0e0'), ('0000f0f0-0000-4000-8000-00000000f0f0');
update public.ai_settings set per_user_per_minute = 2, per_user_per_day = 3, global_per_day = 4,
  monthly_budget_usd = 1.00, max_input_chars = 100;

set local role service_role;
-- Utente A: due richieste nel minuto, la terza viene fermata.
insert into esiti select 'A1 consentita', null, reason from public.ai_reserve_request('0000e0e0-0000-4000-8000-00000000e0e0', 'text', 50);
insert into esiti select 'A2 consentita', null, reason from public.ai_reserve_request('0000e0e0-0000-4000-8000-00000000e0e0', 'text', 50);
insert into esiti select 'A3 oltre il minuto', 'per_minute', reason from public.ai_reserve_request('0000e0e0-0000-4000-8000-00000000e0e0', 'text', 50);
insert into esiti select 'testo troppo lungo', 'too_long', reason from public.ai_reserve_request('0000e0e0-0000-4000-8000-00000000e0e0', 'text', 101);
reset role;
update public.ai_settings set per_user_per_minute = 100;
set local role service_role;
insert into esiti select 'A3 consentita', null, reason from public.ai_reserve_request('0000e0e0-0000-4000-8000-00000000e0e0', 'text', 50);
insert into esiti select 'A4 oltre il giorno', 'per_day', reason from public.ai_reserve_request('0000e0e0-0000-4000-8000-00000000e0e0', 'text', 50);
-- Utente B: la quarta richiesta del giorno in tutto il sistema passa, la quinta no.
insert into esiti select 'B1 consentita', null, reason from public.ai_reserve_request('0000f0f0-0000-4000-8000-00000000f0f0', 'text', 50);
insert into esiti select 'B2 oltre il totale giornaliero', 'global_day', reason from public.ai_reserve_request('0000f0f0-0000-4000-8000-00000000f0f0', 'text', 50);

-- Esito registrato una sola volta.
select public.ai_finish_request(r.id, 'ok', 'anthropic', 'claude-haiku-5-5', 300, 120, 0.00009, null)
from public.ai_requests r where r.user_id = '0000f0f0-0000-4000-8000-00000000f0f0';
select public.ai_finish_request(r.id, 'error', 'x', 'y', 1, 1, 9, 'secondo esito')
from public.ai_requests r where r.user_id = '0000f0f0-0000-4000-8000-00000000f0f0';
insert into esiti select 'esito non sovrascritto', 'ok anthropic 0.000090', (select status || ' ' || provider || ' ' || cost_usd::text
  from public.ai_requests where user_id = '0000f0f0-0000-4000-8000-00000000f0f0');
reset role;

-- Tetto di spesa mensile.
update public.ai_settings set per_user_per_day = 100, global_per_day = 100;
update public.ai_requests set cost_usd = 1.00, status = 'ok' where user_id = '0000e0e0-0000-4000-8000-00000000e0e0'
  and id = (select id from public.ai_requests where user_id = '0000e0e0-0000-4000-8000-00000000e0e0' limit 1);
set local role service_role;
insert into esiti select 'tetto di spesa raggiunto', 'budget', reason from public.ai_reserve_request('0000f0f0-0000-4000-8000-00000000f0f0', 'text', 50);
reset role;
update public.ai_settings set per_user_per_day = 0;
set local role service_role;
insert into esiti select 'AI disattivata', 'disabled', reason from public.ai_reserve_request('0000f0f0-0000-4000-8000-00000000f0f0', 'text', 50);
reset role;

-- Permessi: l'utente vede solo le sue righe e non può prenotare né scrivere.
set local role authenticated;
set local request.jwt.claim.sub = '0000e0e0-0000-4000-8000-00000000e0e0';
insert into esiti values ('righe visibili ad A', '3', (select count(*)::text from public.ai_requests));
do $$ begin
  perform public.ai_reserve_request('0000e0e0-0000-4000-8000-00000000e0e0', 'text', 1);
  insert into esiti values ('utente non può prenotare', 'rifiutato', 'eseguito');
exception when insufficient_privilege then
  insert into esiti values ('utente non può prenotare', 'rifiutato', 'rifiutato');
end $$;
do $$ begin
  update public.ai_requests set cost_usd = 0;
  insert into esiti values ('utente non può modificare', 'rifiutato', 'eseguito');
exception when insufficient_privilege then
  insert into esiti values ('utente non può modificare', 'rifiutato', 'rifiutato');
end $$;
do $$ begin
  perform 1 from public.ai_settings;
  insert into esiti values ('utente non legge i limiti', 'rifiutato', 'eseguito');
exception when insufficient_privilege then
  insert into esiti values ('utente non legge i limiti', 'rifiutato', 'rifiutato');
end $$;
reset role;
set local role anon;
do $$ begin
  perform 1 from public.ai_requests;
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
