-- Creazione delle scadenze con l'AI (Fase A): registro delle richieste, quote e tetto di spesa.
-- L'AI non scrive mai nelle scadenze: la Edge Function ai-draft restituisce solo una proposta,
-- che l'utente controlla e salva con il modulo di sempre. Qui si registrano costi ed esiti.

-- Limiti modificabili dal pannello Supabase senza toccare il codice (una sola riga).
create table public.ai_settings (
  id boolean primary key default true check (id),
  per_user_per_minute integer not null default 5 check (per_user_per_minute between 0 and 100),
  per_user_per_day integer not null default 30 check (per_user_per_day between 0 and 10000),
  global_per_day integer not null default 300 check (global_per_day between 0 and 1000000),
  monthly_budget_usd numeric(10,2) not null default 3.00 check (monthly_budget_usd >= 0),
  max_input_chars integer not null default 600 check (max_input_chars between 1 and 20000),
  updated_at timestamptz not null default now()
);
insert into public.ai_settings default values;
alter table public.ai_settings enable row level security;
revoke all on public.ai_settings from anon, authenticated;

create table public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null default 'text' check (kind in ('text')),
  status text not null default 'pending' check (status in ('pending', 'ok', 'error')),
  input_chars integer not null check (input_chars >= 0),
  provider text,
  model text,
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  cost_usd numeric(12,6) check (cost_usd >= 0),
  error text
);
create index ai_requests_user_created_idx on public.ai_requests (user_id, created_at desc);
create index ai_requests_created_idx on public.ai_requests (created_at desc);

alter table public.ai_requests enable row level security;
-- L'utente vede solo le proprie richieste; scrivono solo le funzioni riservate qui sotto.
create policy ai_requests_select_own on public.ai_requests
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.ai_requests from anon, authenticated;
grant select on public.ai_requests to authenticated;

-- Prenota una richiesta se le quote lo consentono. Conta tutti i tentativi (anche quelli falliti),
-- così un errore ripetuto non diventa un modo per spendere senza limiti.
-- reason: null = consentita; 'per_minute', 'per_day', 'global_day', 'budget', 'too_long', 'disabled'.
create function public.ai_reserve_request(p_user_id uuid, p_kind text, p_input_chars integer)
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
  if s is null or s.per_user_per_day = 0 or s.global_per_day = 0 then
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

-- Esito della richiesta: token, costo stimato, eventuale errore (senza dati personali).
create function public.ai_finish_request(
  p_request_id uuid, p_status text, p_provider text, p_model text,
  p_input_tokens integer, p_output_tokens integer, p_cost_usd numeric, p_error text)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.ai_requests
  set status = p_status, provider = p_provider, model = p_model,
      input_tokens = p_input_tokens, output_tokens = p_output_tokens,
      cost_usd = p_cost_usd, error = left(p_error, 300)
  where id = p_request_id and status = 'pending';
$$;

revoke all on function public.ai_reserve_request(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.ai_finish_request(uuid, text, text, text, integer, integer, numeric, text) from public, anon, authenticated;
grant execute on function public.ai_reserve_request(uuid, text, integer) to service_role;
grant execute on function public.ai_finish_request(uuid, text, text, text, integer, integer, numeric, text) to service_role;
grant select, insert, update on public.ai_requests to service_role;
grant select on public.ai_settings to service_role;
