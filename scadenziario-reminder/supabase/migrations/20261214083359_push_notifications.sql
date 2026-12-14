-- Notifiche push sul telefono (Web Push).
-- I promemoria restano quelli di reminder_events (gli stessi della pagina Notifiche):
-- qui si aggiungono i dispositivi iscritti e il registro delle consegne.

-- Dispositivi iscritti alle notifiche push.
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and length(endpoint) <= 2000),
  p256dh text not null check (length(p256dh) between 80 and 100),
  auth text not null check (length(auth) between 16 and 40),
  user_agent text check (length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  last_error text,
  failure_count integer not null default 0
);
create index push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
create policy push_subscriptions_select_own on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
create policy push_subscriptions_delete_own on public.push_subscriptions for delete to authenticated
  using (user_id = (select auth.uid()));

-- Registro delle consegne: al massimo una riga per promemoria e dispositivo.
create table public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.reminder_events(id) on delete cascade,
  subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
  status text not null check (status in ('sent', 'failed')),
  attempts integer not null default 1,
  http_status integer,
  error text check (length(error) <= 500),
  first_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (event_id, subscription_id)
);
create index notification_deliveries_subscription_idx on public.notification_deliveries(subscription_id);
alter table public.notification_deliveries enable row level security; -- nessuna policy: solo service_role
revoke all on public.notification_deliveries from anon, authenticated;

-- Iscrizione del dispositivo corrente. Se lo stesso browser era iscritto con un altro
-- account, l'iscrizione passa all'utente collegato (chi ha l'endpoint possiede il dispositivo).
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id <> auth.uid();
  insert into public.push_subscriptions(user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent,
        failure_count = 0, last_error = null
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

-- Crea i promemoria maturati per tutti gli utenti (stessa regola di refresh_my_reminders).
create function public.generate_due_reminders(p_today date default (now() at time zone 'Europe/Rome')::date)
returns integer language sql security invoker set search_path = '' as $$
  with ins as (
    insert into public.reminder_events(user_id, deadline_id, occurrence_id, due_date, remind_date, days_before)
    select d.user_id, d.id, o.id, o.due_date, o.due_date - days.n, days.n
    from public.deadlines d
    join public.deadline_occurrences o on o.deadline_id = d.id
    cross join lateral (select distinct unnest(d.reminder_days) as n) days
    where d.deleted_at is null and d.status = 'open' and d.is_active and o.status = 'open' and days.n >= 0
      and o.due_date - days.n between p_today - 30 and p_today
    on conflict (user_id, occurrence_id, due_date, days_before) do nothing
    returning 1
  )
  select count(*)::integer from ins;
$$;

-- Notifiche da inviare: promemoria di oggi o di ieri (recupero se il job salta un giorno),
-- ancora validi, per ogni dispositivo dell'utente che non le ha già ricevute.
create function public.pending_push_deliveries(p_today date default (now() at time zone 'Europe/Rome')::date)
returns table(event_id uuid, subscription_id uuid, endpoint text, p256dh text, auth text,
              deadline_id uuid, title text, due_date date, days_left integer)
language sql stable security invoker set search_path = '' as $$
  select e.id, s.id, s.endpoint, s.p256dh, s.auth, d.id, d.title, e.due_date, (e.due_date - p_today)::integer
  from public.reminder_events e
  join public.deadlines d on d.id = e.deadline_id
  join public.deadline_occurrences o on o.id = e.occurrence_id
  join public.push_subscriptions s on s.user_id = e.user_id
  where e.remind_date between p_today - 1 and p_today
    and d.deleted_at is null and d.status = 'open' and d.is_active
    and o.status = 'open' and o.due_date = e.due_date and e.days_before = any(d.reminder_days)
    and not exists (
      select 1 from public.notification_deliveries x
      where x.event_id = e.id and x.subscription_id = s.id and x.status = 'sent'
    )
  order by e.due_date, d.title;
$$;

-- Esito di un invio. p_gone = iscrizione scaduta o revocata (HTTP 404/410): il dispositivo viene rimosso.
create function public.record_push_result(p_subscription_id uuid, p_event_id uuid, p_ok boolean,
                                          p_http_status integer, p_error text, p_gone boolean)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_gone then
    delete from public.push_subscriptions where id = p_subscription_id;
    return;
  end if;
  if p_event_id is not null then
    insert into public.notification_deliveries(event_id, subscription_id, status, http_status, error, sent_at)
    values (p_event_id, p_subscription_id, case when p_ok then 'sent' else 'failed' end, p_http_status,
            left(p_error, 500), case when p_ok then now() end)
    on conflict (event_id, subscription_id) do update
      set status = excluded.status, attempts = public.notification_deliveries.attempts + 1,
          http_status = excluded.http_status, error = excluded.error, sent_at = excluded.sent_at;
  end if;
  update public.push_subscriptions
    set last_success_at = case when p_ok then now() else last_success_at end,
        last_error = case when p_ok then null else left(p_error, 500) end,
        failure_count = case when p_ok then 0 else failure_count + 1 end
  where id = p_subscription_id;
end $$;

-- Le tre funzioni del job sono riservate alla Edge Function (service_role).
revoke all on function public.generate_due_reminders(date) from public, anon, authenticated;
revoke all on function public.pending_push_deliveries(date) from public, anon, authenticated;
revoke all on function public.record_push_result(uuid, uuid, boolean, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.generate_due_reminders(date) to service_role;
grant execute on function public.pending_push_deliveries(date) to service_role;
grant execute on function public.record_push_result(uuid, uuid, boolean, integer, text, boolean) to service_role;

notify pgrst, 'reload schema';
