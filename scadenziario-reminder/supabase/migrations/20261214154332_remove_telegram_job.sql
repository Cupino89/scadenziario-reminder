-- Telegram dismesso: i promemoria arrivano con le notifiche push (job push-reminders-daily).
-- Si ferma solo il job giornaliero; le tabelle telegram_settings e reminder_log restano finché
-- l'utente non conferma di eliminarle.
select cron.unschedule('telegram-reminders-daily-9');
