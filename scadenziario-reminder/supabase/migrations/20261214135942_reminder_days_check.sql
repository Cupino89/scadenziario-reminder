-- Giorni di promemoria validi: interi da 0 a 365, nessun valore vuoto, al massimo 10.
-- Lista vuota ammessa: significa nessun promemoria per quella scadenza.
alter table public.deadlines add constraint deadlines_reminder_days_check check (
  cardinality(reminder_days) <= 10
  and array_position(reminder_days, null) is null
  and 0 <= all(reminder_days)
  and 365 >= all(reminder_days)
);
