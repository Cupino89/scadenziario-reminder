// Chiamata alla funzione ai-draft dal browser. La chiave del fornitore AI resta sul server.
import { supabase } from "@/lib/supabase";
import type { AiDraft } from "@/lib/aiDraft";

export type AiDraftResponse = { draft: AiDraft; warnings: string[]; provider: string; model: string };

export async function requestAiDraft(text: string): Promise<AiDraftResponse> {
  const { data, error } = await supabase.functions.invoke<AiDraftResponse>("ai-draft", { body: { text } });
  if (error) {
    // La funzione risponde sempre con { error: "messaggio in italiano" }: lo mostriamo così com'è.
    const context = (error as { context?: Response }).context;
    const body = context ? await context.json().catch(() => null) : null;
    throw new Error(typeof body?.error === "string" ? body.error : "Il servizio AI non è raggiungibile. Riprova tra poco.");
  }
  if (!data?.draft) throw new Error("Nessuna proposta ricevuta. Riprova.");
  return data;
}
