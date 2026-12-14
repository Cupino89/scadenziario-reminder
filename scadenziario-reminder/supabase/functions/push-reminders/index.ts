// Edge Function push-reminders: avvio. La logica è in handler.ts.
// Pubblicata con verify_jwt = false: la funzione controlla da sé chi la chiama
// (segreto del job oppure token dell'utente collegato). Nessun segreto da configurare:
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono già disponibili, il resto è nel Vault.
import { createHandler } from "./handler.ts";

Deno.serve(createHandler({
  supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
  serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  vapidSubject: Deno.env.get("VAPID_SUBJECT") ?? "https://scadenziario-reminder.vercel.app",
}));
