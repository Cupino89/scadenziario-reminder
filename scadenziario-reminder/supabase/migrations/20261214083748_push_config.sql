-- Configurazione delle notifiche push nel Vault di Supabase: nessun segreto nel codice
-- né da inserire a mano.
-- - push_cron_secret: generato qui dal database; lo usano il job pg_cron e la Edge Function.
-- - push_vapid_keys: chiavi VAPID generate dalla Edge Function al primo avvio.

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

notify pgrst, 'reload schema';
