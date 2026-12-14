// Edge Function ai-draft: avvio. La logica è in handler.ts, i fornitori in _shared/ai/providers.ts.
// Pubblicata con verify_jwt = false: la funzione controlla da sé il token dell'utente collegato.
// Segreti (Edge Functions → Secrets): ANTHROPIC_API_KEY, oppure OPENAI_API_KEY con AI_PROVIDER=openai.
// AI_MODEL facoltativo. SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono già disponibili.
import { createHandler } from "./handler.ts";
import { providerFromEnv } from "../_shared/ai/providers.ts";

Deno.serve(createHandler(
  {
    supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
    serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  },
  () => providerFromEnv((k) => Deno.env.get(k)),
));
