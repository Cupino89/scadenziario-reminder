-- Calendario in abbonamento (iCalendar): un indirizzo segreto per utente, letto da
-- Google Calendar e simili attraverso la Edge Function calendar-feed.
-- Contenuto deciso con l'utente: titolo e categoria (niente importi né note);
-- scadenze dei prossimi 12 mesi (comprese le ricorrenze future) e pagate degli ultimi 12.

create table public.calendar_feeds (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token text not null unique check (token ~ '^[0-9a-f]{48}$'),
  created_at timestamptz not null default now(),
  last_access_at timestamptz
);
alter table public.calendar_feeds enable row level security;
revoke all on public.calendar_feeds from anon, authenticated;
grant select, delete on public.calendar_feeds to authenticated;
create policy calendar_feeds_select_own on public.calendar_feeds for select to authenticated
  using (user_id = (select auth.uid()));
create policy calendar_feeds_delete_own on public.calendar_feeds for delete to authenticated
  using (user_id = (select auth.uid()));

-- Crea o rigenera l'indirizzo dell'utente collegato: il vecchio smette subito di funzionare.
create function public.rotate_calendar_token()
returns text language plpgsql security definer set search_path = '' as $$
declare v_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if auth.uid() is null then raise exception 'Accesso richiesto'; end if;
  insert into public.calendar_feeds(user_id, token) values (auth.uid(), v_token)
  on conflict (user_id) do update set token = excluded.token, created_at = now(), last_access_at = null;
  return v_token;
end $$;
revoke all on function public.rotate_calendar_token() from public, anon;
grant execute on function public.rotate_calendar_token() to authenticated;

-- Eventi del calendario per un indirizzo segreto. null = indirizzo inesistente o revocato.
-- state: 'open' da pagare, 'paid' pagata, 'planned' ricorrenza futura non ancora creata.
create function public.calendar_feed(p_token text, p_today date default (now() at time zone 'Europe/Rome')::date)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid;
  v_events jsonb;
begin
  update public.calendar_feeds set last_access_at = now() where token = p_token returning user_id into v_user;
  if v_user is null then return null; end if;

  with recursive d as (
    select * from public.deadlines where user_id = v_user and deleted_at is null
  ),
  occ as (
    select d.id as deadline_id, d.title, d.category, o.due_date as event_date,
           case when o.status = 'paid' then 'paid' else 'open' end as state
    from d join public.deadline_occurrences o on o.deadline_id = d.id
    where o.due_date between p_today - 365 and p_today + 365
      and (o.status = 'paid' or (o.status = 'open' and d.status = 'open'))
  ),
  r(deadline_id, title, category, event_date, recurrence, rec_interval, rec_unit, n) as (
    select d.id, d.title, d.category,
           public.next_deadline_date(d.due_date, d.recurrence, d.recurrence_interval, d.recurrence_unit),
           d.recurrence, d.recurrence_interval, d.recurrence_unit, 1
    from d
    where d.status = 'open' and d.is_active and d.recurrence <> 'none'
      and (d.recurrence <> 'custom' or (coalesce(d.recurrence_interval, 0) > 0 and d.recurrence_unit is not null))
    union all
    select r.deadline_id, r.title, r.category,
           public.next_deadline_date(r.event_date, r.recurrence, r.rec_interval, r.rec_unit),
           r.recurrence, r.rec_interval, r.rec_unit, r.n + 1
    from r
    where r.event_date is not null and r.event_date <= p_today + 365 and r.n < 400
  ),
  planned as (
    select r.deadline_id, r.title, r.category, r.event_date, 'planned' as state
    from r
    where r.event_date is not null and r.event_date between p_today - 365 and p_today + 365
      and not exists (select 1 from public.deadline_occurrences o where o.deadline_id = r.deadline_id and o.due_date = r.event_date)
  ),
  all_events as (
    select * from occ union all select * from planned
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'deadline_id', deadline_id, 'title', title, 'category', category,
           'date', event_date, 'state', state) order by event_date, title), '[]'::jsonb)
  into v_events
  from all_events;

  return v_events;
end $$;
revoke all on function public.calendar_feed(text, date) from public, anon, authenticated;
grant execute on function public.calendar_feed(text, date) to service_role;

notify pgrst, 'reload schema';
