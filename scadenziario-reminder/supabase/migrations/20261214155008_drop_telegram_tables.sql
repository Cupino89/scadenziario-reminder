-- Telegram dismesso (job fermato con 20261214154332): si eliminano le sue tabelle,
-- confermato dall'utente il 14/12/2026. Nessuna vista o funzione le usa.
drop table public.reminder_log;
drop table public.telegram_settings;
