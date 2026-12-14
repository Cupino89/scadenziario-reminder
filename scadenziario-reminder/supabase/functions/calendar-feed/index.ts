// Edge Function calendar-feed: avvio. La logica è in handler.ts, il formato in ics.ts.
// Pubblicata con verify_jwt = false: l'accesso è dato dal codice segreto nell'indirizzo.
// Dall'app si raggiunge come https://<sito>/calendario/<codice>.ics (rewrite in next.config.ts).
import { createHandler } from "./handler.ts";

Deno.serve(createHandler({
  supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
  serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  appUrl: Deno.env.get("APP_URL") ?? "https://scadenziario-reminder.vercel.app",
}));
