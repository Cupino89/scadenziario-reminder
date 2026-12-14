-- Riepilogo: scadenze da pagare e ricorrenze previste nei prossimi giorni, per l'utente collegato.
-- Usa la stessa regola del calendario (giorno di riferimento), così app, calendario e notifiche
-- concordano. Le regole RLS limitano comunque tutto ai dati dell'utente.
-- state: 'overdue' scaduta e non pagata, 'open' da pagare, 'planned' ricorrenza futura non ancora creata.
create function public.my_upcoming_deadlines(
  p_today date default (now() at time zone 'Europe/Rome')::date,
  p_days integer default 365
)
returns table(deadline_id uuid, title text, category text, event_date date, amount numeric, state text)
language sql stable security invoker set search_path = '' as $$
  with recursive d as (
    select * from public.deadlines
    where user_id = (select auth.uid()) and deleted_at is null and status = 'open' and is_active
  ),
  occ as (
    select d.id, d.title, d.category, o.due_date, d.amount_expected,
           case when o.due_date < p_today then 'overdue' else 'open' end
    from d join public.deadline_occurrences o on o.deadline_id = d.id
    where o.status = 'open' and o.due_date <= p_today + least(greatest(p_days, 0), 730)
  ),
  r(deadline_id, title, category, amount, event_date, recurrence, rec_interval, rec_unit, anchor_day, n) as (
    select d.id, d.title, d.category, d.amount_expected,
           public.next_deadline_date(d.due_date, d.recurrence, d.recurrence_interval, d.recurrence_unit, d.anchor_day),
           d.recurrence, d.recurrence_interval, d.recurrence_unit, d.anchor_day, 1
    from d
    where d.recurrence <> 'none'
      and (d.recurrence <> 'custom' or (coalesce(d.recurrence_interval, 0) > 0 and d.recurrence_unit is not null))
    union all
    select r.deadline_id, r.title, r.category, r.amount,
           public.next_deadline_date(r.event_date, r.recurrence, r.rec_interval, r.rec_unit, r.anchor_day),
           r.recurrence, r.rec_interval, r.rec_unit, r.anchor_day, r.n + 1
    from r
    where r.event_date is not null and r.event_date <= p_today + least(greatest(p_days, 0), 730) and r.n < 800
  ),
  planned as (
    select r.deadline_id, r.title, r.category, r.event_date, r.amount, 'planned'
    from r
    where r.event_date is not null and r.event_date > p_today
      and r.event_date <= p_today + least(greatest(p_days, 0), 730)
      and not exists (select 1 from public.deadline_occurrences o where o.deadline_id = r.deadline_id and o.due_date = r.event_date)
  )
  select * from occ
  union all
  select * from planned
  order by 4, 2;
$$;
revoke all on function public.my_upcoming_deadlines(date, integer) from public, anon;
grant execute on function public.my_upcoming_deadlines(date, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
