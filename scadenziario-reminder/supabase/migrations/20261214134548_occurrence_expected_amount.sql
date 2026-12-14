-- Importo previsto congelato sulla singola occorrenza.
-- Prima il confronto "previsto contro pagato" usava l'importo previsto ATTUALE della scadenza:
-- aggiornandolo (es. da 600 a 700 €) cambiavano anche gli anni già pagati.
-- Ora ogni occorrenza conserva l'importo previsto valido quando è stata creata; cambiando l'importo
-- della scadenza si aggiornano solo le occorrenze ancora aperte. Pagate e saltate restano com'erano.
-- Per le occorrenze già esistenti lo storico precedente non è ricostruibile: partono dall'importo attuale.

alter table public.deadline_occurrences add column amount_expected numeric;

update public.deadline_occurrences o
set amount_expected = d.amount_expected
from public.deadlines d
where d.id = o.deadline_id and o.amount_expected is null;

-- Una nuova occorrenza prende l'importo previsto attuale della scadenza, se non ne ha già uno.
create function public.set_occurrence_amount_expected()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.amount_expected is null then
    select d.amount_expected into new.amount_expected
    from public.deadlines d
    where d.id = new.deadline_id;
  end if;
  return new;
end;
$$;

create trigger trg_set_occurrence_amount_expected
before insert on public.deadline_occurrences
for each row execute function public.set_occurrence_amount_expected();

-- Cambio dell'importo della scadenza: vale per le occorrenze aperte, non per lo storico.
create function public.sync_open_occurrences_amount()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.deadline_occurrences
  set amount_expected = new.amount_expected, updated_at = now()
  where deadline_id = new.id
    and status = 'open'
    and amount_expected is distinct from new.amount_expected;
  return new;
end;
$$;

create trigger trg_sync_open_occurrences_amount
after update of amount_expected on public.deadlines
for each row
when (new.amount_expected is distinct from old.amount_expected)
execute function public.sync_open_occurrences_amount();

revoke all on function public.set_occurrence_amount_expected() from public, anon;
revoke all on function public.sync_open_occurrences_amount() from public, anon;

-- Riepilogo: le occorrenze esistenti usano il loro importo congelato, le ricorrenze future quello attuale.
create or replace function public.my_upcoming_deadlines(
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
    select d.id, d.title, d.category, o.due_date, o.amount_expected,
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

notify pgrst, 'reload schema';
