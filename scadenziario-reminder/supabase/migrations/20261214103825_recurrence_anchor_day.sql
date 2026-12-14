-- Scadenze ricorrenti: la data successiva usa il "giorno di riferimento" della scadenza.
-- Prima la data successiva era calcolata dalla precedente: una scadenza del 31 diventava
-- 28 febbraio e poi restava al 28 per sempre (lo stesso per 29, 30 e per il 29 febbraio).
-- Ora: 31/1 → 28/2 → 31/3 → 30/4 → 31/5…; per i giorni fino al 28 nulla cambia.

alter table public.deadlines add column anchor_day smallint check (anchor_day between 1 and 31);

-- Valore iniziale: il giorno della prima occorrenza (la data originale), altrimenti della scadenza.
update public.deadlines d
set anchor_day = coalesce(
  (select extract(day from min(o.due_date))::smallint from public.deadline_occurrences o where o.deadline_id = d.id),
  extract(day from d.due_date)::smallint
);
alter table public.deadlines alter column anchor_day set not null;

-- Il giorno di riferimento segue le modifiche della data, tranne quando la data è stata portata
-- all'ultimo giorno di un mese più corto (es. 28/2 per una scadenza del 31).
create function public.set_deadline_anchor_day()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.anchor_day := coalesce(new.anchor_day, extract(day from new.due_date)::smallint);
  elsif new.due_date is distinct from old.due_date then
    if not (extract(day from new.due_date) < old.anchor_day
            and new.due_date = (date_trunc('month', new.due_date) + interval '1 month' - interval '1 day')::date) then
      new.anchor_day := extract(day from new.due_date)::smallint;
    end if;
  end if;
  return new;
end $$;
create trigger trg_set_deadline_anchor_day before insert or update of due_date on public.deadlines
  for each row execute function public.set_deadline_anchor_day();

-- Nuovo calcolo: mese di destinazione, poi il giorno di riferimento (o l'ultimo giorno del mese).
drop function public.next_deadline_date(date, text, integer, text);
CREATE FUNCTION public.next_deadline_date(p_due_date date, p_recurrence text, p_interval integer, p_unit text, p_anchor_day integer DEFAULT NULL)
 RETURNS date
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare
  v_months integer;
  v_target date;
  v_last integer;
begin
  if p_recurrence = 'none' then
    return null;
  end if;

  if p_recurrence = 'custom' then
    if p_interval is null or p_interval <= 0 or p_unit is null then
      raise exception 'Ricorrenza personalizzata non configurata';
    end if;
    if p_unit = 'days' then return p_due_date + p_interval; end if;
    if p_unit = 'weeks' then return p_due_date + (p_interval * 7); end if;
    v_months := case p_unit when 'months' then p_interval when 'years' then p_interval * 12 end;
  else
    v_months := case p_recurrence
      when 'monthly' then 1 when 'quarterly' then 3 when 'semiannual' then 6 when 'yearly' then 12
    end;
  end if;
  if v_months is null then
    return null;
  end if;

  v_target := (date_trunc('month', p_due_date) + make_interval(months => v_months))::date;
  v_last := extract(day from (v_target + interval '1 month' - interval '1 day'))::integer;
  return v_target + (least(coalesce(p_anchor_day, extract(day from p_due_date)::integer), v_last) - 1);
end;
$function$
;

-- Le funzioni che calcolano la data successiva passano il giorno di riferimento.
CREATE OR REPLACE FUNCTION public.register_payment_atomic(p_deadline_id uuid, p_paid_at date, p_amount_paid numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text, p_receipt_path text DEFAULT NULL::text)
 RETURNS TABLE(payment_id uuid, occurrence_id uuid, next_occurrence_id uuid, next_due_date date, deadline_status text)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_deadline public.deadlines%rowtype;
  v_occurrence public.deadline_occurrences%rowtype;
  v_payment_id uuid;
  v_next_occurrence_id uuid;
  v_next_due_date date;
  v_next_status text;
begin
  select *
  into v_deadline
  from public.deadlines
  where id = p_deadline_id
    and user_id = (select auth.uid())
  for update;

  if not found then
    raise exception 'Scadenza non trovata o non autorizzata';
  end if;

  if v_deadline.status <> 'open' then
    raise exception 'La scadenza non è aperta';
  end if;

  select *
  into v_occurrence
  from public.deadline_occurrences
  where deadline_id = v_deadline.id
    and status = 'open'
    and due_date = v_deadline.due_date
  order by created_at desc
  limit 1
  for update;

  if not found then
    insert into public.deadline_occurrences(deadline_id, due_date, status)
    values (v_deadline.id, v_deadline.due_date, 'open')
    returning * into v_occurrence;
  end if;

  v_next_due_date := public.next_deadline_date(
    v_occurrence.due_date,
    v_deadline.recurrence,
    v_deadline.recurrence_interval,
    v_deadline.recurrence_unit,
    v_deadline.anchor_day
  );

  update public.deadline_occurrences
  set status = 'paid', updated_at = now()
  where id = v_occurrence.id;

  if v_next_due_date is null then
    v_next_status := 'paid';
  else
    v_next_status := 'open';

    insert into public.deadline_occurrences(deadline_id, due_date, status)
    values (v_deadline.id, v_next_due_date, 'open')
    on conflict (deadline_id, due_date)
    do update set status = 'open', updated_at = now()
    returning id into v_next_occurrence_id;
  end if;

  insert into public.payments (
    deadline_id,
    occurrence_id,
    generated_occurrence_id,
    paid_at,
    amount_paid,
    note,
    receipt_path,
    deadline_due_date_before,
    deadline_status_before
  )
  values (
    v_deadline.id,
    v_occurrence.id,
    v_next_occurrence_id,
    coalesce(p_paid_at, current_date),
    p_amount_paid,
    nullif(trim(p_note), ''),
    p_receipt_path,
    v_deadline.due_date,
    v_deadline.status
  )
  returning id into v_payment_id;

  update public.deadlines
  set
    due_date = coalesce(v_next_due_date, due_date),
    status = v_next_status
  where id = v_deadline.id;

  return query
  select
    v_payment_id,
    v_occurrence.id,
    v_next_occurrence_id,
    v_next_due_date,
    v_next_status;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.skip_current_occurrence(p_deadline_id uuid)
 RETURNS TABLE(skipped_occurrence_id uuid, next_occurrence_id uuid, next_due_date date)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_deadline public.deadlines%rowtype;
  v_occurrence public.deadline_occurrences%rowtype;
  v_next_due_date date;
  v_next_occurrence_id uuid;
begin
  select *
  into v_deadline
  from public.deadlines
  where id = p_deadline_id
    and user_id = (select auth.uid())
  for update;

  if not found then
    raise exception 'Scadenza non trovata o non autorizzata';
  end if;

  if v_deadline.status <> 'open' then
    raise exception 'La scadenza non è aperta';
  end if;

  if v_deadline.recurrence = 'none' then
    raise exception 'Una scadenza una tantum non può essere saltata';
  end if;

  select *
  into v_occurrence
  from public.deadline_occurrences
  where deadline_id = v_deadline.id
    and status = 'open'
    and due_date = v_deadline.due_date
  order by created_at desc
  limit 1
  for update;

  if not found then
    raise exception 'Occorrenza corrente non trovata';
  end if;

  v_next_due_date := public.next_deadline_date(
    v_occurrence.due_date,
    v_deadline.recurrence,
    v_deadline.recurrence_interval,
    v_deadline.recurrence_unit,
    v_deadline.anchor_day
  );

  if v_next_due_date is null then
    raise exception 'Impossibile calcolare la prossima occorrenza';
  end if;

  update public.deadline_occurrences
  set status = 'skipped', updated_at = now()
  where id = v_occurrence.id;

  insert into public.deadline_occurrences(deadline_id, due_date, status)
  values (v_deadline.id, v_next_due_date, 'open')
  on conflict (deadline_id, due_date)
  do update set status = 'open', updated_at = now()
  returning id into v_next_occurrence_id;

  update public.deadlines
  set due_date = v_next_due_date, status = 'open'
  where id = v_deadline.id;

  return query select v_occurrence.id, v_next_occurrence_id, v_next_due_date;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.restore_skipped_occurrence(p_occurrence_id uuid)
 RETURNS TABLE(restored_occurrence_id uuid, removed_occurrence_id uuid, restored_due_date date)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_occurrence public.deadline_occurrences%rowtype;
  v_deadline public.deadlines%rowtype;
  v_next_due_date date;
  v_next_occurrence public.deadline_occurrences%rowtype;
begin
  select o.*
  into v_occurrence
  from public.deadline_occurrences o
  join public.deadlines d on d.id = o.deadline_id
  where o.id = p_occurrence_id
    and d.user_id = (select auth.uid())
  for update of o;

  if not found then
    raise exception 'Occorrenza non trovata o non autorizzata';
  end if;

  if v_occurrence.status <> 'skipped' then
    raise exception 'Solo una occorrenza saltata può essere ripristinata';
  end if;

  select *
  into v_deadline
  from public.deadlines
  where id = v_occurrence.deadline_id
    and user_id = (select auth.uid())
  for update;

  v_next_due_date := public.next_deadline_date(
    v_occurrence.due_date,
    v_deadline.recurrence,
    v_deadline.recurrence_interval,
    v_deadline.recurrence_unit,
    v_deadline.anchor_day
  );

  if v_next_due_date is null then
    raise exception 'Impossibile determinare l''occorrenza successiva';
  end if;

  select *
  into v_next_occurrence
  from public.deadline_occurrences
  where deadline_id = v_occurrence.deadline_id
    and due_date = v_next_due_date
  for update;

  if not found then
    raise exception 'L''occorrenza successiva non è più disponibile per il ripristino';
  end if;

  if v_next_occurrence.status <> 'open'
     or v_deadline.status <> 'open'
     or v_deadline.due_date <> v_next_due_date then
    raise exception 'Puoi ripristinare solo l''ultima occorrenza saltata, prima di gestire quella successiva';
  end if;

  if exists (
    select 1
    from public.payments
    where occurrence_id = v_next_occurrence.id
  ) then
    raise exception 'L''occorrenza successiva ha già un pagamento e non può essere rimossa';
  end if;

  delete from public.deadline_occurrences
  where id = v_next_occurrence.id;

  update public.deadline_occurrences
  set status = 'open', updated_at = now()
  where id = v_occurrence.id;

  update public.deadlines
  set due_date = v_occurrence.due_date,
      status = 'open'
  where id = v_deadline.id;

  return query
  select v_occurrence.id, v_next_occurrence.id, v_occurrence.due_date;
end;
$function$
;

create or replace function public.calendar_feed(p_token text, p_today date default (now() at time zone 'Europe/Rome')::date)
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
  r(deadline_id, title, category, event_date, recurrence, rec_interval, rec_unit, anchor_day, n) as (
    select d.id, d.title, d.category,
           public.next_deadline_date(d.due_date, d.recurrence, d.recurrence_interval, d.recurrence_unit, d.anchor_day),
           d.recurrence, d.recurrence_interval, d.recurrence_unit, d.anchor_day, 1
    from d
    where d.status = 'open' and d.is_active and d.recurrence <> 'none'
      and (d.recurrence <> 'custom' or (coalesce(d.recurrence_interval, 0) > 0 and d.recurrence_unit is not null))
    union all
    select r.deadline_id, r.title, r.category,
           public.next_deadline_date(r.event_date, r.recurrence, r.rec_interval, r.rec_unit, r.anchor_day),
           r.recurrence, r.rec_interval, r.rec_unit, r.anchor_day, r.n + 1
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

notify pgrst, 'reload schema';
