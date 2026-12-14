-- Ora dei promemoria push scelta dall'utente (ora italiana, quindi senza salti con l'ora legale).
-- Il job passa da una volta al giorno a ogni ora (alle :05): a ogni giro invia i promemoria di oggi
-- agli utenti la cui ora è già arrivata, più quelli di ieri non ancora consegnati (recupero).

alter table public.notification_preferences
  add column push_hour smallint not null default 10 check (push_hour between 0 and 23);

drop function public.pending_push_deliveries(date);
create function public.pending_push_deliveries(
  p_today date default (now() at time zone 'Europe/Rome')::date,
  p_hour integer default extract(hour from (now() at time zone 'Europe/Rome'))::integer
)
returns table(event_id uuid, subscription_id uuid, endpoint text, p256dh text, auth text,
              deadline_id uuid, title text, due_date date, days_left integer)
language sql stable security invoker set search_path = '' as $$
  select e.id, s.id, s.endpoint, s.p256dh, s.auth, d.id, d.title, e.due_date, (e.due_date - p_today)::integer
  from public.reminder_events e
  join public.deadlines d on d.id = e.deadline_id
  join public.deadline_occurrences o on o.id = e.occurrence_id
  join public.push_subscriptions s on s.user_id = e.user_id
  left join public.notification_preferences np on np.user_id = e.user_id
  where e.remind_date between p_today - 1 and p_today
    and (e.remind_date < p_today or coalesce(np.push_hour, 10) <= p_hour)
    and d.deleted_at is null and d.status = 'open' and d.is_active
    and o.status = 'open' and o.due_date = e.due_date and e.days_before = any(d.reminder_days)
    and not exists (
      select 1 from public.notification_deliveries x
      where x.event_id = e.id and x.subscription_id = s.id
        and (x.status = 'sent' or x.attempts >= 5) -- consegnato, oppure troppi tentativi falliti
    )
  order by e.due_date, d.title;
$$;
revoke all on function public.pending_push_deliveries(date, integer) from public, anon, authenticated;
grant execute on function public.pending_push_deliveries(date, integer) to service_role;

-- Stesso job, ora ogni ora.
select cron.alter_job(
  (select jobid from cron.job where jobname = 'push-reminders-daily'),
  schedule := '5 * * * *'
);

notify pgrst, 'reload schema';
