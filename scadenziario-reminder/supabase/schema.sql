-- =====================================================================
-- Scadenziario — schema completo del database (istantanea)
-- =====================================================================
-- Estratto dal progetto Supabase di produzione il 2026-12-03, dopo la
-- migrazione 20261203161722_revoke_anon_occurrences; aggiornato il
-- 2026-12-14 con le migrazioni delle notifiche push (20261214083359,
-- 20261214083748, 20261214083942), del calendario (20261214093932) e del giorno di
-- riferimento delle ricorrenze (20261214103825), dell'orario dei promemoria (20261214105756)
-- del riepilogo (20261214110336) e dell'importo previsto per occorrenza (20261214134548)
-- del controllo sui giorni di promemoria (20261214135942) della creazione con l'AI (20261214144222)
-- e della creazione da foto o PDF (20261214152208).
--
-- A COSA SERVE
--   Ricreare da zero il database su un progetto Supabase NUOVO e VUOTO.
--   NON eseguirlo sul progetto esistente: le tabelle esistono già.
--
-- COME SI USA
--   1. SQL Editor del nuovo progetto → incollare ed eseguire questo file.
--   2. Seguire la sezione "Come ricreare il progetto" del README
--      (segreti, Edge Functions, job pianificato, variabili Vercel).
--
-- Le migrazioni in supabase/migrations/ restano lo storico delle modifiche
-- successive al blocco 4; questo file contiene già il loro effetto.
-- Le modifiche future vanno fatte con una nuova migrazione E aggiornando
-- questo file.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Estensioni (pg_cron e pg_net servono al promemoria Telegram giornaliero)
-- ---------------------------------------------------------------------
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------
-- Tabelle
-- ---------------------------------------------------------------------
create table public.attachments (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  deadline_id uuid not null,
  occurrence_id uuid not null,
  payment_id uuid,
  storage_path text not null,
  display_name text not null,
  document_type text default 'other'::text not null,
  description text,
  mime_type text,
  size_bytes bigint,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table public.deadline_occurrences (
  id uuid default gen_random_uuid() not null,
  deadline_id uuid not null,
  due_date date not null,
  status text default 'open'::text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  amount_expected numeric
);

create table public.deadlines (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  title text not null,
  category text not null,
  due_date date not null,
  recurrence text default 'none'::text not null,
  amount_expected numeric,
  notes text,
  reminder_days integer[] default '{14,3,1}'::integer[] not null,
  is_active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  status text default 'open'::text not null,
  recurrence_interval integer,
  recurrence_unit text,
  entity_id uuid,
  deleted_at timestamp with time zone,
  status_before_trash text,
  owner_id uuid,
  asset_id uuid,
  anchor_day smallint not null
);

create table public.entities (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  name text not null,
  entity_type text not null,
  description text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

create table public.notification_preferences (
  user_id uuid not null,
  show_banner boolean default true not null,
  push_hour smallint default 10 not null
);

create table public.payments (
  id uuid default gen_random_uuid() not null,
  deadline_id uuid not null,
  paid_at date default CURRENT_DATE not null,
  amount_paid numeric,
  note text,
  receipt_path text,
  created_at timestamp with time zone default now() not null,
  deadline_due_date_before date,
  deadline_status_before text,
  updated_at timestamp with time zone default now() not null,
  occurrence_id uuid,
  generated_occurrence_id uuid
);

create table public.reminder_events (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  deadline_id uuid not null,
  occurrence_id uuid not null,
  due_date date not null,
  remind_date date not null,
  days_before integer not null,
  created_at timestamp with time zone default now() not null,
  read_at timestamp with time zone
);

create table public.reminder_log (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  deadline_id uuid not null,
  remind_date date not null,
  days_left integer not null,
  created_at timestamp with time zone default now() not null
);

create table public.telegram_settings (
  user_id uuid not null,
  chat_id text not null,
  enabled boolean default true not null,
  created_at timestamp with time zone default now() not null
);

-- ---------------------------------------------------------------------
-- Chiavi primarie, vincoli unici e controlli
-- ---------------------------------------------------------------------
alter table public.attachments add constraint attachments_description_check CHECK ((length(description) <= 2000));
alter table public.attachments add constraint attachments_display_name_check CHECK (((length(TRIM(BOTH FROM display_name)) >= 1) AND (length(TRIM(BOTH FROM display_name)) <= 255)));
alter table public.attachments add constraint attachments_document_type_check CHECK ((document_type = ANY (ARRAY['receipt'::text, 'invoice'::text, 'f24'::text, 'discharge'::text, 'notice'::text, 'certificate'::text, 'other'::text])));
alter table public.attachments add constraint attachments_owner_path CHECK ((split_part(storage_path, '/'::text, 1) = (user_id)::text));
alter table public.attachments add constraint attachments_size_bytes_check CHECK (((size_bytes IS NULL) OR ((size_bytes >= 1) AND (size_bytes <= 10485760))));
alter table public.attachments add constraint attachments_pkey PRIMARY KEY (id);
alter table public.attachments add constraint attachments_storage_path_key UNIQUE (storage_path);
alter table public.deadline_occurrences add constraint deadline_occurrences_status_check CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text, 'skipped'::text, 'cancelled'::text])));
alter table public.deadline_occurrences add constraint deadline_occurrences_pkey PRIMARY KEY (id);
alter table public.deadline_occurrences add constraint deadline_occurrences_deadline_id_due_date_key UNIQUE (deadline_id, due_date);
alter table public.deadlines add constraint deadlines_recurrence_interval_check CHECK (((recurrence_interval IS NULL) OR (recurrence_interval > 0)));
alter table public.deadlines add constraint deadlines_recurrence_unit_check CHECK (((recurrence_unit IS NULL) OR (recurrence_unit = ANY (ARRAY['days'::text, 'weeks'::text, 'months'::text, 'years'::text]))));
alter table public.deadlines add constraint deadlines_status_check CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text, 'cancelled'::text, 'not_applicable'::text])));
alter table public.deadlines add constraint deadlines_trash_state_check CHECK ((((deleted_at IS NULL) AND (status_before_trash IS NULL)) OR ((deleted_at IS NOT NULL) AND (status_before_trash = ANY (ARRAY['open'::text, 'paid'::text, 'cancelled'::text, 'not_applicable'::text])) AND (status = 'cancelled'::text) AND (NOT is_active))));
alter table public.deadlines add constraint deadlines_anchor_day_check CHECK (((anchor_day >= 1) AND (anchor_day <= 31)));
-- Giorni di promemoria (migrazione 20261214135942): interi 0–365, nessun valore vuoto, al massimo 10; lista vuota = nessun promemoria.
alter table public.deadlines add constraint deadlines_reminder_days_check CHECK (cardinality(reminder_days) <= 10 AND array_position(reminder_days, NULL) IS NULL AND 0 <= ALL(reminder_days) AND 365 >= ALL(reminder_days));
alter table public.deadlines add constraint deadlines_pkey PRIMARY KEY (id);
alter table public.entities add constraint entities_entity_type_check CHECK ((entity_type = ANY (ARRAY['person'::text, 'property'::text, 'vehicle'::text, 'organization'::text, 'contract'::text, 'other'::text])));
alter table public.entities add constraint entities_name_check CHECK (((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 120)));
alter table public.entities add constraint entities_pkey PRIMARY KEY (id);
alter table public.entities add constraint entities_id_user_id_key UNIQUE (id, user_id);
alter table public.entities add constraint entities_user_id_name_key UNIQUE (user_id, name);
alter table public.notification_preferences add constraint notification_preferences_push_hour_check CHECK (((push_hour >= 0) AND (push_hour <= 23)));
alter table public.notification_preferences add constraint notification_preferences_pkey PRIMARY KEY (user_id);
alter table public.payments add constraint payments_deadline_status_before_check CHECK (((deadline_status_before IS NULL) OR (deadline_status_before = ANY (ARRAY['open'::text, 'paid'::text, 'cancelled'::text, 'not_applicable'::text]))));
alter table public.payments add constraint payments_pkey PRIMARY KEY (id);
alter table public.reminder_events add constraint reminder_events_days_before_check CHECK ((days_before >= 0));
alter table public.reminder_events add constraint reminder_events_pkey PRIMARY KEY (id);
alter table public.reminder_events add constraint reminder_events_user_id_occurrence_id_due_date_days_before_key UNIQUE (user_id, occurrence_id, due_date, days_before);
alter table public.reminder_log add constraint reminder_log_pkey PRIMARY KEY (id);
alter table public.reminder_log add constraint reminder_log_user_id_deadline_id_remind_date_days_left_key UNIQUE (user_id, deadline_id, remind_date, days_left);
alter table public.telegram_settings add constraint telegram_settings_pkey PRIMARY KEY (user_id);

-- ---------------------------------------------------------------------
-- Chiavi esterne
-- ---------------------------------------------------------------------
alter table public.attachments add constraint attachments_deadline_id_fkey FOREIGN KEY (deadline_id) REFERENCES public.deadlines(id) ON DELETE RESTRICT;
alter table public.attachments add constraint attachments_occurrence_id_fkey FOREIGN KEY (occurrence_id) REFERENCES public.deadline_occurrences(id) ON DELETE RESTRICT;
alter table public.attachments add constraint attachments_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE SET NULL;
alter table public.attachments add constraint attachments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
alter table public.deadline_occurrences add constraint deadline_occurrences_deadline_id_fkey FOREIGN KEY (deadline_id) REFERENCES public.deadlines(id) ON DELETE CASCADE;
alter table public.deadlines add constraint deadlines_asset_id_user_id_fkey FOREIGN KEY (asset_id, user_id) REFERENCES public.entities(id, user_id) ON DELETE SET NULL;
alter table public.deadlines add constraint deadlines_entity_id_fkey FOREIGN KEY (entity_id, user_id) REFERENCES public.entities(id, user_id) ON DELETE SET NULL (entity_id);
alter table public.deadlines add constraint deadlines_owner_id_user_id_fkey FOREIGN KEY (owner_id, user_id) REFERENCES public.entities(id, user_id) ON DELETE SET NULL;
alter table public.deadlines add constraint deadlines_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
alter table public.entities add constraint entities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.notification_preferences add constraint notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.payments add constraint payments_deadline_id_fkey FOREIGN KEY (deadline_id) REFERENCES public.deadlines(id) ON DELETE RESTRICT;
alter table public.payments add constraint payments_generated_occurrence_id_fkey FOREIGN KEY (generated_occurrence_id) REFERENCES public.deadline_occurrences(id) ON DELETE SET NULL;
alter table public.payments add constraint payments_occurrence_id_fkey FOREIGN KEY (occurrence_id) REFERENCES public.deadline_occurrences(id) ON DELETE RESTRICT;
alter table public.reminder_events add constraint reminder_events_deadline_id_fkey FOREIGN KEY (deadline_id) REFERENCES public.deadlines(id) ON DELETE CASCADE;
alter table public.reminder_events add constraint reminder_events_occurrence_id_fkey FOREIGN KEY (occurrence_id) REFERENCES public.deadline_occurrences(id) ON DELETE CASCADE;
alter table public.reminder_events add constraint reminder_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.reminder_log add constraint reminder_log_deadline_id_fkey FOREIGN KEY (deadline_id) REFERENCES public.deadlines(id) ON DELETE CASCADE;
alter table public.reminder_log add constraint reminder_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.telegram_settings add constraint telegram_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- ---------------------------------------------------------------------
-- Indici
-- ---------------------------------------------------------------------
CREATE INDEX attachments_deadline_idx ON public.attachments USING btree (deadline_id);
CREATE INDEX attachments_occurrence_idx ON public.attachments USING btree (occurrence_id);
CREATE INDEX attachments_payment_idx ON public.attachments USING btree (payment_id);
CREATE INDEX attachments_user_idx ON public.attachments USING btree (user_id);
CREATE INDEX idx_occurrences_deadline_due ON public.deadline_occurrences USING btree (deadline_id, due_date DESC);
CREATE INDEX idx_occurrences_status_due ON public.deadline_occurrences USING btree (status, due_date);
CREATE INDEX deadlines_entity_idx ON public.deadlines USING btree (entity_id);
CREATE INDEX deadlines_trash_idx ON public.deadlines USING btree (user_id, deleted_at) WHERE (deleted_at IS NOT NULL);
CREATE INDEX deadlines_user_status_due_date_idx ON public.deadlines USING btree (user_id, status, due_date);
CREATE INDEX idx_deadlines_user_due_active ON public.deadlines USING btree (user_id, due_date, is_active);
CREATE INDEX idx_deadlines_user_id ON public.deadlines USING btree (user_id);
CREATE INDEX idx_payments_deadline_created_at ON public.payments USING btree (deadline_id, created_at DESC);
CREATE INDEX idx_payments_deadline_id ON public.payments USING btree (deadline_id);
CREATE INDEX idx_payments_occurrence_id ON public.payments USING btree (occurrence_id);
CREATE INDEX reminder_events_user_date_idx ON public.reminder_events USING btree (user_id, remind_date DESC, id);
CREATE INDEX idx_reminder_log_deadline_id ON public.reminder_log USING btree (deadline_id);
CREATE INDEX idx_reminder_log_user_date ON public.reminder_log USING btree (user_id, remind_date);

-- ---------------------------------------------------------------------
-- Funzioni (trigger e RPC chiamate dall'app). Tutte SECURITY INVOKER:
-- controllano auth.uid() e girano sotto le policy RLS dell'utente.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.capture_payment_receipt()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.receipt_path is not null and new.occurrence_id is not null then
    insert into public.attachments(user_id,deadline_id,occurrence_id,payment_id,storage_path,display_name,document_type,mime_type,size_bytes)
    select d.user_id,new.deadline_id,new.occurrence_id,new.id,new.receipt_path,
      right(regexp_replace(new.receipt_path,'^.*/',''),255),'receipt',o.metadata->>'mimetype',nullif(o.metadata->>'size','')::bigint
    from public.deadlines d join storage.objects o on o.bucket_id='receipts' and o.name=new.receipt_path
    where d.id=new.deadline_id
    on conflict(storage_path) do nothing;
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.clear_legacy_receipt_pointer()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op='DELETE' or new.storage_path is distinct from old.storage_path then
    update public.payments set receipt_path=null where receipt_path=old.storage_path and deadline_id=old.deadline_id;
  end if;
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_latest_payment_and_restore(p_payment_id uuid)
 RETURNS TABLE(deleted_receipt_path text, restored_due_date date, restored_status text)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_payment public.payments%rowtype;
  v_deadline public.deadlines%rowtype;
  v_latest_id uuid;
begin
  select p.*
  into v_payment
  from public.payments p
  join public.deadlines d on d.id = p.deadline_id
  where p.id = p_payment_id
    and d.user_id = (select auth.uid())
  for update of p;

  if not found then
    raise exception 'Pagamento non trovato o non autorizzato';
  end if;

  select *
  into v_deadline
  from public.deadlines
  where id = v_payment.deadline_id
    and user_id = (select auth.uid())
  for update;

  select p2.id
  into v_latest_id
  from public.payments p2
  where p2.deadline_id = v_payment.deadline_id
  order by p2.created_at desc, p2.id desc
  limit 1;

  if v_latest_id is distinct from v_payment.id then
    raise exception 'Puoi annullare solo il pagamento più recente di questa scadenza';
  end if;

  if v_payment.occurrence_id is not null then
    update public.deadline_occurrences
    set status = 'open', updated_at = now()
    where id = v_payment.occurrence_id;
  end if;

  if v_payment.generated_occurrence_id is not null then
    if exists (
      select 1 from public.payments
      where occurrence_id = v_payment.generated_occurrence_id
    ) then
      raise exception 'La prossima occorrenza ha già un pagamento e non può essere rimossa';
    end if;

    delete from public.deadline_occurrences
    where id = v_payment.generated_occurrence_id;
  end if;

  delete from public.payments where id = v_payment.id;

  update public.deadlines
  set
    due_date = v_payment.deadline_due_date_before,
    status = v_payment.deadline_status_before
  where id = v_payment.deadline_id;

  return query
  select
    null::text,
    v_payment.deadline_due_date_before,
    v_payment.deadline_status_before;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.mark_skipped_occurrence_paid(p_occurrence_id uuid, p_paid_at date, p_amount_paid numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_occurrence public.deadline_occurrences%rowtype;
  v_deadline public.deadlines%rowtype;
  v_payment_id uuid;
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
    raise exception 'Solo una occorrenza saltata può essere corretta come pagata';
  end if;

  if exists (
    select 1 from public.payments where occurrence_id = v_occurrence.id
  ) then
    raise exception 'Esiste già un pagamento per questa occorrenza';
  end if;

  select *
  into v_deadline
  from public.deadlines
  where id = v_occurrence.deadline_id
    and user_id = (select auth.uid())
  for update;

  update public.deadline_occurrences
  set status = 'paid', updated_at = now()
  where id = v_occurrence.id;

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
    null,
    coalesce(p_paid_at, current_date),
    p_amount_paid,
    nullif(trim(p_note), ''),
    null,
    v_deadline.due_date,
    v_deadline.status
  )
  returning id into v_payment_id;

  return v_payment_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.move_deadline_to_trash(p_deadline_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare d public.deadlines;
begin
 select * into d from public.deadlines where id=p_deadline_id and user_id=auth.uid() for update;
 if not found then raise exception 'Scadenza non trovata o accesso non consentito'; end if;
 if d.deleted_at is not null then return d.id; end if;
 update public.deadlines set status_before_trash=d.status, status='cancelled', is_active=false, deleted_at=now() where id=d.id;
 return d.id;
end $function$
;

CREATE OR REPLACE FUNCTION public.next_deadline_date(p_due_date date, p_recurrence text, p_interval integer, p_unit text, p_anchor_day integer DEFAULT NULL)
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

CREATE OR REPLACE FUNCTION public.protect_occurrence_documents()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if exists(select 1 from public.attachments a where a.occurrence_id=old.id) then
    raise exception 'Questa occorrenza contiene documenti. Scaricali e rimuovili prima di eliminarla o ripristinare quella precedente.';
  end if;
  return old;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.refresh_my_reminders()
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
 insert into public.reminder_events(user_id,deadline_id,occurrence_id,due_date,remind_date,days_before)
 select d.user_id,d.id,o.id,o.due_date,o.due_date-days.n,days.n
 from public.deadlines d join public.deadline_occurrences o on o.deadline_id=d.id
 cross join lateral (select distinct unnest(d.reminder_days) as n) days
 where d.user_id=auth.uid() and d.deleted_at is null and d.status='open' and d.is_active
 and o.status='open' and days.n>=0
 and o.due_date-days.n between (now() at time zone 'Europe/Rome')::date-30 and (now() at time zone 'Europe/Rome')::date
 on conflict(user_id,occurrence_id,due_date,days_before) do nothing;
$function$
;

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

CREATE OR REPLACE FUNCTION public.restore_deadline_from_trash(p_deadline_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare d public.deadlines;
begin
 select * into d from public.deadlines where id=p_deadline_id and user_id=auth.uid() for update;
 if not found then raise exception 'Scadenza non trovata o accesso non consentito'; end if;
 if d.deleted_at is null then return d.id; end if;
 update public.deadlines set status=d.status_before_trash, is_active=(d.status_before_trash='open'), status_before_trash=null, deleted_at=null where id=d.id;
 return d.id;
end $function$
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

CREATE OR REPLACE FUNCTION public.sync_deadline_occurrence_on_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_occurrence_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.deleted_at is distinct from old.deleted_at then return new; end if;
  end if;
  if tg_op = 'INSERT' then
    insert into public.deadline_occurrences(deadline_id, due_date, status)
    values (
      new.id,
      new.due_date,
      case
        when new.status = 'paid' then 'paid'
        when new.status in ('cancelled','not_applicable') then 'cancelled'
        else 'open'
      end
    )
    on conflict (deadline_id, due_date) do nothing;
    return new;
  end if;

  if new.due_date is distinct from old.due_date and new.status = 'open' then
    select id into v_occurrence_id
    from public.deadline_occurrences
    where deadline_id = new.id and status = 'open'
    order by due_date desc, created_at desc
    limit 1;

    if v_occurrence_id is not null then
      update public.deadline_occurrences
      set due_date = new.due_date, updated_at = now()
      where id = v_occurrence_id
        and not exists (
          select 1 from public.deadline_occurrences x
          where x.deadline_id = new.id
            and x.due_date = new.due_date
            and x.id <> v_occurrence_id
        );
    else
      insert into public.deadline_occurrences(deadline_id, due_date, status)
      values (new.id, new.due_date, 'open')
      on conflict (deadline_id, due_date) do nothing;
    end if;
  end if;

  if new.status in ('cancelled','not_applicable')
     and old.status = 'open' then
    update public.deadline_occurrences
    set status = 'cancelled', updated_at = now()
    where deadline_id = new.id and status = 'open';
  elsif new.status = 'open'
     and old.status in ('cancelled','not_applicable') then
    update public.deadline_occurrences
    set status = 'open', updated_at = now()
    where id = (
      select id from public.deadline_occurrences
      where deadline_id = new.id and status = 'cancelled'
      order by due_date desc, created_at desc
      limit 1
    );
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.sync_deadline_status_and_active()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'INSERT' then
    if new.status is null then
      new.status := case when coalesce(new.is_active, true) then 'open' else 'cancelled' end;
    end if;
    new.is_active := (new.status = 'open');
    return new;
  end if;

  if new.status is distinct from old.status then
    new.is_active := (new.status = 'open');
  elsif new.is_active is distinct from old.is_active then
    if new.is_active then
      new.status := 'open';
    else
      new.status := case
        when exists (
          select 1 from public.payments p where p.deadline_id = new.id
        ) then 'paid'
        else 'cancelled'
      end;
    end if;
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.update_payment_atomic(p_payment_id uuid, p_paid_at date, p_amount_paid numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text, p_receipt_path text DEFAULT NULL::text)
 RETURNS payments
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_payment public.payments%rowtype;
begin
  select p.*
  into v_payment
  from public.payments p
  join public.deadlines d on d.id = p.deadline_id
  where p.id = p_payment_id
    and d.user_id = (select auth.uid())
  for update of p;

  if not found then
    raise exception 'Pagamento non trovato o non autorizzato';
  end if;

  update public.payments
  set
    paid_at = coalesce(p_paid_at, paid_at),
    amount_paid = p_amount_paid,
    note = nullif(trim(p_note), ''),
    receipt_path = p_receipt_path,
    updated_at = now()
  where id = p_payment_id
  returning * into v_payment;

  return v_payment;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.validate_attachment()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' then
    if new.user_id <> old.user_id or new.deadline_id <> old.deadline_id or new.occurrence_id <> old.occurrence_id then
      raise exception 'Il proprietario e l’occorrenza del documento non possono essere cambiati';
    end if;
    new.created_at := old.created_at;
  end if;
  if not exists (select 1 from public.deadlines d join public.deadline_occurrences o on o.deadline_id=d.id
    where d.id=new.deadline_id and d.user_id=new.user_id and o.id=new.occurrence_id) then
    raise exception 'Occorrenza non trovata o non autorizzata';
  end if;
  if new.payment_id is not null and not exists (select 1 from public.payments p
    where p.id=new.payment_id and p.deadline_id=new.deadline_id and p.occurrence_id=new.occurrence_id) then
    raise exception 'Il pagamento non appartiene a questa occorrenza';
  end if;
  if tg_op='INSERT' or new.storage_path is distinct from old.storage_path then
    if not exists (select 1 from storage.objects o where o.bucket_id='receipts' and o.name=new.storage_path) then
      raise exception 'File non trovato nello storage privato';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$function$
;

-- Giorno di riferimento delle ricorrenze (migrazione 20261214103825): segue le modifiche della
-- data, tranne quando la data è l'ultimo giorno di un mese più corto (es. 28/2 per il 31).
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

-- ---------------------------------------------------------------------
-- Vista dei promemoria in-app ancora validi
-- ---------------------------------------------------------------------
create view public.active_reminders with (security_invoker = true) as
 SELECT e.id,
    e.user_id,
    e.deadline_id,
    e.occurrence_id,
    e.due_date,
    e.remind_date,
    e.days_before,
    e.created_at,
    e.read_at,
    d.title,
    d.category
   FROM reminder_events e
     JOIN deadlines d ON d.id = e.deadline_id
     JOIN deadline_occurrences o ON o.id = e.occurrence_id
  WHERE d.deleted_at IS NULL AND d.status = 'open'::text AND d.is_active AND o.status = 'open'::text AND o.due_date = e.due_date AND (e.days_before = ANY (d.reminder_days));

-- ---------------------------------------------------------------------
-- Trigger
-- ---------------------------------------------------------------------
CREATE TRIGGER clear_legacy_receipt_pointer AFTER DELETE OR UPDATE ON public.attachments FOR EACH ROW EXECUTE FUNCTION public.clear_legacy_receipt_pointer();
CREATE TRIGGER validate_attachment BEFORE INSERT OR UPDATE ON public.attachments FOR EACH ROW EXECUTE FUNCTION public.validate_attachment();
CREATE TRIGGER protect_occurrence_documents BEFORE DELETE ON public.deadline_occurrences FOR EACH ROW EXECUTE FUNCTION public.protect_occurrence_documents();
CREATE TRIGGER trg_sync_deadline_occurrence_on_write AFTER INSERT OR UPDATE OF due_date, status ON public.deadlines FOR EACH ROW EXECUTE FUNCTION public.sync_deadline_occurrence_on_write();
CREATE TRIGGER trg_sync_deadline_status_and_active BEFORE INSERT OR UPDATE OF status, is_active ON public.deadlines FOR EACH ROW EXECUTE FUNCTION public.sync_deadline_status_and_active();
CREATE TRIGGER trg_set_deadline_anchor_day BEFORE INSERT OR UPDATE OF due_date ON public.deadlines FOR EACH ROW EXECUTE FUNCTION public.set_deadline_anchor_day();
CREATE TRIGGER capture_payment_receipt AFTER INSERT ON public.payments FOR EACH ROW EXECUTE FUNCTION public.capture_payment_receipt();

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.attachments enable row level security;
alter table public.deadline_occurrences enable row level security;
alter table public.deadlines enable row level security;
alter table public.entities enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.payments enable row level security;
alter table public.reminder_events enable row level security;
alter table public.reminder_log enable row level security;
alter table public.telegram_settings enable row level security;

create policy attachments_delete_own on public.attachments for delete to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)));

create policy attachments_insert_own on public.attachments for insert to authenticated
  with check ((user_id = ( SELECT auth.uid() AS uid)));

create policy attachments_select_own on public.attachments for select to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)));

create policy attachments_update_own on public.attachments for update to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)))
  with check ((user_id = ( SELECT auth.uid() AS uid)));

create policy occurrences_delete_own on public.deadline_occurrences for delete to authenticated
  using ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = deadline_occurrences.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))));

create policy occurrences_insert_own on public.deadline_occurrences for insert to authenticated
  with check ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = deadline_occurrences.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))));

create policy occurrences_select_own on public.deadline_occurrences for select to authenticated
  using ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = deadline_occurrences.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))));

create policy occurrences_update_own on public.deadline_occurrences for update to authenticated
  using ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = deadline_occurrences.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))))
  with check ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = deadline_occurrences.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))));

create policy deadlines_delete_own on public.deadlines for delete to authenticated
  using ((( SELECT auth.uid() AS uid) = user_id));

create policy deadlines_insert_own on public.deadlines for insert to authenticated
  with check ((( SELECT auth.uid() AS uid) = user_id));

create policy deadlines_select_own on public.deadlines for select to authenticated
  using ((( SELECT auth.uid() AS uid) = user_id));

create policy deadlines_update_own on public.deadlines for update to authenticated
  using ((( SELECT auth.uid() AS uid) = user_id))
  with check ((( SELECT auth.uid() AS uid) = user_id));

create policy entities_deadline_link_own on public.entities for select to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)));

create policy entities_delete_own on public.entities for delete to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)));

create policy entities_insert_own on public.entities for insert to authenticated
  with check ((user_id = ( SELECT auth.uid() AS uid)));

create policy entities_select_own on public.entities for select to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)));

create policy entities_update_own on public.entities for update to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)))
  with check ((user_id = ( SELECT auth.uid() AS uid)));

create policy preferences_own on public.notification_preferences for all to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)))
  with check ((user_id = ( SELECT auth.uid() AS uid)));

create policy payments_delete_own on public.payments for delete to authenticated
  using ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = payments.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))));

create policy payments_insert_own on public.payments for insert to authenticated
  with check ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = payments.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))));

create policy payments_select_own on public.payments for select to authenticated
  using ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = payments.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))));

create policy payments_update_own on public.payments for update to authenticated
  using ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = payments.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))))
  with check ((EXISTS ( SELECT 1
   FROM deadlines d
  WHERE ((d.id = payments.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid))))));

create policy reminder_events_own_insert on public.reminder_events for insert to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM (deadlines d
     JOIN deadline_occurrences o ON ((o.deadline_id = d.id)))
  WHERE ((d.id = reminder_events.deadline_id) AND (d.user_id = ( SELECT auth.uid() AS uid)) AND (o.id = reminder_events.occurrence_id) AND (o.due_date = reminder_events.due_date) AND (d.deleted_at IS NULL) AND (d.status = 'open'::text) AND (o.status = 'open'::text) AND (reminder_events.days_before = ANY (d.reminder_days)) AND (reminder_events.remind_date = (reminder_events.due_date - reminder_events.days_before)) AND ((reminder_events.remind_date >= (((now() AT TIME ZONE 'Europe/Rome'::text))::date - 30)) AND (reminder_events.remind_date <= ((now() AT TIME ZONE 'Europe/Rome'::text))::date)))))));

create policy reminder_events_own_select on public.reminder_events for select to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)));

create policy reminder_events_own_update on public.reminder_events for update to authenticated
  using ((user_id = ( SELECT auth.uid() AS uid)))
  with check ((user_id = ( SELECT auth.uid() AS uid)));

create policy reminder_log_select_own on public.reminder_log for select to authenticated
  using ((( SELECT auth.uid() AS uid) = user_id));

create policy tg_insert_own on public.telegram_settings for insert to authenticated
  with check ((( SELECT auth.uid() AS uid) = user_id));

create policy tg_select_own on public.telegram_settings for select to authenticated
  using ((( SELECT auth.uid() AS uid) = user_id));

create policy tg_update_own on public.telegram_settings for update to authenticated
  using ((( SELECT auth.uid() AS uid) = user_id))
  with check ((( SELECT auth.uid() AS uid) = user_id));

-- ---------------------------------------------------------------------
-- Permessi sulle tabelle (Supabase concede tutto ad anon e authenticated
-- per default: qui si riporta lo stato effettivo di produzione)
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon;

-- Le scadenze non si cancellano mai in modo definitivo: solo cestino via RPC.
revoke delete, references, trigger, truncate on public.deadlines from authenticated;
revoke references, trigger, truncate on public.payments from authenticated;
revoke update, delete, references, trigger, truncate on public.reminder_events from authenticated;
grant update (read_at) on public.reminder_events to authenticated; -- solo "segna come letto"
revoke insert, update, delete, references, trigger, truncate on public.reminder_log from authenticated;
revoke delete, references, trigger, truncate on public.telegram_settings from authenticated;

-- ---------------------------------------------------------------------
-- Permessi sulle funzioni: queste sono riservate agli utenti autenticati
-- (le altre mantengono il default di Postgres, eseguibili da PUBLIC, e
-- comunque falliscono senza auth.uid()).
-- ---------------------------------------------------------------------
revoke execute on function public.capture_payment_receipt() from public, anon;
revoke execute on function public.clear_legacy_receipt_pointer() from public, anon;
revoke execute on function public.move_deadline_to_trash(uuid) from public, anon;
revoke execute on function public.protect_occurrence_documents() from public, anon;
revoke execute on function public.refresh_my_reminders() from public, anon;
revoke execute on function public.restore_deadline_from_trash(uuid) from public, anon;
revoke execute on function public.validate_attachment() from public, anon;
grant execute on function public.capture_payment_receipt() to authenticated, service_role;
grant execute on function public.clear_legacy_receipt_pointer() to authenticated, service_role;
grant execute on function public.move_deadline_to_trash(uuid) to authenticated, service_role;
grant execute on function public.protect_occurrence_documents() to authenticated, service_role;
grant execute on function public.refresh_my_reminders() to authenticated, service_role;
grant execute on function public.restore_deadline_from_trash(uuid) to authenticated, service_role;
grant execute on function public.validate_attachment() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Notifiche push (migrazione 20261214083359)
-- ---------------------------------------------------------------------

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

-- Notifiche da inviare: promemoria di oggi all'orario scelto dall'utente (o già passato), più quelli
-- di ieri non consegnati; esclusi i dispositivi con 5 tentativi falliti per lo stesso promemoria.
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
revoke all on function public.pending_push_deliveries(date, integer) from public, anon, authenticated;
revoke all on function public.record_push_result(uuid, uuid, boolean, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.generate_due_reminders(date) to service_role;
grant execute on function public.pending_push_deliveries(date, integer) to service_role;
grant execute on function public.record_push_result(uuid, uuid, boolean, integer, text, boolean) to service_role;


-- ---------------------------------------------------------------------
-- Notifiche push: segreti nel Vault (migrazione 20261214083748)
-- Richiede l'estensione supabase_vault (attiva di default sui progetti Supabase).
-- Le chiavi VAPID le genera la Edge Function push-reminders alla prima chiamata.
-- ---------------------------------------------------------------------

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_cron_secret',
                           'Segreto del job giornaliero push-reminders')
where not exists (select 1 from vault.secrets where name = 'push_cron_secret');

create function public.push_config()
returns table(cron_secret text, vapid jsonb)
language sql stable security definer set search_path = '' as $$
  select (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret'),
         (select decrypted_secret::jsonb from vault.decrypted_secrets where name = 'push_vapid_keys');
$$;

-- Salva le chiavi solo se non esistono ancora: le chiavi già usate dai dispositivi iscritti
-- non vengono mai sostituite per errore.
create function public.store_push_vapid_keys(p_keys jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(jsonb_typeof(p_keys->'publicKey'), '') <> 'string' or coalesce(jsonb_typeof(p_keys->'privateKey'), '') <> 'string' then
    raise exception 'Chiavi VAPID non valide';
  end if;
  if exists (select 1 from vault.secrets where name = 'push_vapid_keys') then return false; end if;
  perform vault.create_secret(p_keys::text, 'push_vapid_keys', 'Chiavi VAPID per le notifiche push');
  return true;
exception when unique_violation then
  return false;
end $$;

revoke all on function public.push_config() from public, anon, authenticated;
revoke all on function public.store_push_vapid_keys(jsonb) from public, anon, authenticated;
grant execute on function public.push_config() to service_role;
grant execute on function public.store_push_vapid_keys(jsonb) to service_role;


-- ---------------------------------------------------------------------
-- Calendario in abbonamento (migrazione 20261214093932)
-- Edge Function calendar-feed con verify_jwt = false (vedi README).
-- ---------------------------------------------------------------------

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
revoke all on function public.calendar_feed(text, date) from public, anon, authenticated;
grant execute on function public.calendar_feed(text, date) to service_role;


-- ---------------------------------------------------------------------
-- Riepilogo (migrazione 20261214110336)
-- ---------------------------------------------------------------------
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
revoke all on function public.my_upcoming_deadlines(date, integer) from public, anon;
grant execute on function public.my_upcoming_deadlines(date, integer) to authenticated, service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------
-- Importo previsto congelato sull'occorrenza (migrazione 20261214134548)
-- Cambiando l'importo della scadenza si aggiornano solo le occorrenze aperte.
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Creazione delle scadenze con l'AI: registro, quote e tetto di spesa (migrazione 20261214144222)
-- Edge Function ai-draft con verify_jwt = false e il segreto ANTHROPIC_API_KEY (vedi README).
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Creazione con l'AI da foto o PDF: quota documenti e consenso (migrazione 20261214152208)
-- ---------------------------------------------------------------------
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

-- ---------------------------------------------------------------------
-- Storage: bucket privato per ricevute e documenti
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "Users can upload own receipts"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'receipts'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Users can read own receipts"
on storage.objects for select
to authenticated
using (
  bucket_id = 'receipts'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Users can delete own receipts"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'receipts'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- ---------------------------------------------------------------------
-- Promemoria Telegram giornaliero (09:00 UTC = 10:00 ora italiana, 11:00
-- con l'ora legale). Prima di eseguire questa parte sostituire:
--   <PROJECT_REF>  → riferimento del nuovo progetto Supabase
--   <ANON_KEY>     → chiave anon (o publishable) del nuovo progetto
-- e pubblicare la Edge Function telegram-reminders (vedi README).
-- ---------------------------------------------------------------------
select cron.schedule(
  'telegram-reminders-daily-9',
  '0 9 * * *',
  $cron$
    select net.http_post(
      url := 'https://<PROJECT_REF>.functions.supabase.co/telegram-reminders',
      headers := '{"Content-Type":"application/json","Authorization":"Bearer <ANON_KEY>"}'::jsonb,
      body := '{}'::jsonb
    );
  $cron$
);

-- ---------------------------------------------------------------------
-- Notifiche push: il job gira ogni ora alle :05 e rispetta l'orario scelto da ogni utente.
-- Sostituire <PROJECT_REF> e pubblicare
-- la Edge Function push-reminders con verify_jwt = false (vedi README).
-- ---------------------------------------------------------------------
select cron.schedule(
  'push-reminders-daily',
  '5 * * * *',
  $cron$
    select net.http_post(
      url := 'https://<PROJECT_REF>.supabase.co/functions/v1/push-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  $cron$
);
