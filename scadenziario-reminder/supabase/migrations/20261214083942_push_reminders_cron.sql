-- Job giornaliero delle notifiche push: 09:05 UTC (10:05 ora solare, 11:05 ora legale),
-- cinque minuti dopo il promemoria Telegram. Il segreto viene letto dal Vault a ogni esecuzione.
select cron.schedule(
  'push-reminders-daily',
  '5 9 * * *',
  $cron$
    select net.http_post(
      url := 'https://mamrrklbqpjtsqbrfgei.supabase.co/functions/v1/push-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  $cron$
);
