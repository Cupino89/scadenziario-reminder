-- Test della quota documenti e del consenso (migrazione ai_documents).
-- Transazione annullata con utenti sintetici: non lascia dati.
-- Uso: psql -v ON_ERROR_STOP=1 -f tests/ai-documents.sql   (oppure nel SQL Editor di Supabase)
begin;

create temp table esiti(caso text, atteso text, ottenuto text) on commit drop;
grant all on esiti to authenticated, service_role, anon;

insert into auth.users(id) values ('0000a1a1-0000-4000-8000-00000000a1a1'), ('0000b2b2-0000-4000-8000-00000000b2b2');
update public.ai_settings set per_user_per_minute = 100, per_user_per_day = 4, per_user_documents_per_day = 2,
  global_per_day = 100, monthly_budget_usd = 10, max_input_chars = 600;

set local role service_role;
insert into esiti select 'documento 1', null, reason from public.ai_reserve_request('0000a1a1-0000-4000-8000-00000000a1a1', 'document', 0);
insert into esiti select 'documento 2', null, reason from public.ai_reserve_request('0000a1a1-0000-4000-8000-00000000a1a1', 'document', 0);
insert into esiti select 'documento 3 oltre la quota documenti', 'documents_per_day', reason from public.ai_reserve_request('0000a1a1-0000-4000-8000-00000000a1a1', 'document', 0);
insert into esiti select 'testo ancora consentito', null, reason from public.ai_reserve_request('0000a1a1-0000-4000-8000-00000000a1a1', 'text', 40);
insert into esiti select 'testo 2 consentito', null, reason from public.ai_reserve_request('0000a1a1-0000-4000-8000-00000000a1a1', 'text', 40);
insert into esiti select 'i documenti contano nel totale giornaliero', 'per_day', reason from public.ai_reserve_request('0000a1a1-0000-4000-8000-00000000a1a1', 'text', 40);
insert into esiti values ('tipo registrato', 'document,document,text,text', (select string_agg(kind, ',' order by kind) from public.ai_requests where user_id = '0000a1a1-0000-4000-8000-00000000a1a1'));
reset role;
update public.ai_settings set per_user_documents_per_day = 0;
set local role service_role;
insert into esiti select 'documenti disattivati', 'disabled', reason from public.ai_reserve_request('0000b2b2-0000-4000-8000-00000000b2b2', 'document', 0);
insert into esiti select 'testo resta attivo', null, reason from public.ai_reserve_request('0000b2b2-0000-4000-8000-00000000b2b2', 'text', 40);
reset role;

do $$ begin
  insert into public.ai_requests(user_id, kind, input_chars) values ('0000b2b2-0000-4000-8000-00000000b2b2', 'audio', 0);
  insert into esiti values ('tipo sconosciuto rifiutato', 'rifiutato', 'accettato');
exception when check_violation then
  insert into esiti values ('tipo sconosciuto rifiutato', 'rifiutato', 'rifiutato');
end $$;

-- Consenso: ognuno scrive e legge solo il proprio.
set local role authenticated;
set local request.jwt.claim.sub = '0000a1a1-0000-4000-8000-00000000a1a1';
insert into public.ai_consents(user_id) values ('0000a1a1-0000-4000-8000-00000000a1a1');
insert into esiti values ('consenso proprio salvato', '1', (select count(*)::text from public.ai_consents));
do $$ begin
  insert into public.ai_consents(user_id) values ('0000b2b2-0000-4000-8000-00000000b2b2');
  insert into esiti values ('consenso per un altro utente', 'rifiutato', 'accettato');
exception when insufficient_privilege then
  insert into esiti values ('consenso per un altro utente', 'rifiutato', 'rifiutato');
end $$;
set local request.jwt.claim.sub = '0000b2b2-0000-4000-8000-00000000b2b2';
insert into esiti values ('consenso altrui invisibile', '0', (select count(*)::text from public.ai_consents));
reset role;
set local role anon;
do $$ begin
  perform 1 from public.ai_consents;
  insert into esiti values ('anonimo non legge i consensi', 'rifiutato', 'eseguito');
exception when insufficient_privilege then
  insert into esiti values ('anonimo non legge i consensi', 'rifiutato', 'rifiutato');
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
