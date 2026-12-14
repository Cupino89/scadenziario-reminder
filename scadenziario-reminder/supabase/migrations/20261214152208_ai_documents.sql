-- Creazione con l'AI, Fase B1: proposta da foto o PDF di un documento.
-- Quota separata per i documenti (costano di più del testo) e consenso esplicito dell'utente,
-- perché il documento viene inviato al fornitore dell'AI. Il documento NON viene conservato finché
-- l'utente non preme Salva: allora diventa un normale allegato della scadenza.

alter table public.ai_settings
  add column per_user_documents_per_day integer not null default 10 check (per_user_documents_per_day between 0 and 10000);

alter table public.ai_requests drop constraint ai_requests_kind_check;
alter table public.ai_requests add constraint ai_requests_kind_check check (kind in ('text', 'document'));

-- Consenso all'invio dei documenti al fornitore AI: una riga per utente, scritta dall'utente stesso.
create table public.ai_consents (
  user_id uuid primary key references auth.users(id) on delete cascade,
  documents_accepted_at timestamptz not null default now()
);
alter table public.ai_consents enable row level security;
create policy ai_consents_select_own on public.ai_consents
  for select to authenticated using (user_id = (select auth.uid()));
create policy ai_consents_insert_own on public.ai_consents
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy ai_consents_delete_own on public.ai_consents
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.ai_consents from anon, authenticated;
grant select, insert, delete on public.ai_consents to authenticated;
grant select on public.ai_consents to service_role;

-- Stessa funzione di prima con un controllo in più per i documenti.
create or replace function public.ai_reserve_request(p_user_id uuid, p_kind text, p_input_chars integer)
returns table(request_id uuid, reason text)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  s public.ai_settings;
  v_today date := (now() at time zone 'Europe/Rome')::date;
  v_day_start timestamptz := (v_today::timestamp at time zone 'Europe/Rome');
  v_month_start timestamptz := (date_trunc('month', v_today)::timestamp at time zone 'Europe/Rome');
  v_id uuid;
begin
  select * into s from public.ai_settings where id;
  if s is null or s.per_user_per_day = 0 or s.global_per_day = 0
     or (p_kind = 'document' and s.per_user_documents_per_day = 0) then
    return query select null::uuid, 'disabled'::text; return;
  end if;
  if p_input_chars > s.max_input_chars then
    return query select null::uuid, 'too_long'::text; return;
  end if;
  -- Una richiesta alla volta per utente: due chiamate contemporanee non superano la quota.
  perform pg_advisory_xact_lock(hashtextextended('ai_requests:' || p_user_id::text, 0));
  if (select count(*) from public.ai_requests r
      where r.user_id = p_user_id and r.created_at > now() - interval '1 minute') >= s.per_user_per_minute then
    return query select null::uuid, 'per_minute'::text; return;
  end if;
  if (select count(*) from public.ai_requests r
      where r.user_id = p_user_id and r.created_at >= v_day_start) >= s.per_user_per_day then
    return query select null::uuid, 'per_day'::text; return;
  end if;
  if p_kind = 'document' and (select count(*) from public.ai_requests r
      where r.user_id = p_user_id and r.kind = 'document' and r.created_at >= v_day_start) >= s.per_user_documents_per_day then
    return query select null::uuid, 'documents_per_day'::text; return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_requests:global', 0));
  if (select count(*) from public.ai_requests r where r.created_at >= v_day_start) >= s.global_per_day then
    return query select null::uuid, 'global_day'::text; return;
  end if;
  if (select coalesce(sum(r.cost_usd), 0) from public.ai_requests r where r.created_at >= v_month_start) >= s.monthly_budget_usd then
    return query select null::uuid, 'budget'::text; return;
  end if;
  insert into public.ai_requests(user_id, kind, input_chars) values (p_user_id, p_kind, p_input_chars)
  returning id into v_id;
  return query select v_id, null::text;
end;
$$;
