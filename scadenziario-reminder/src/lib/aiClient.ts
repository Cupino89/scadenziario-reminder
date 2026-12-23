// Chiamate alla funzione ai-draft dal browser. La chiave del fornitore AI resta sul server.
import { supabase } from "@/lib/supabase";
import type { AiDraft, DocumentMeta } from "@/lib/aiDraft";
import type { PreparedDocument } from "@/lib/documentPrep";
import type { Plan } from "@/lib/installments";
import type { Suggestions } from "@/lib/entityMatch";

export type AiDraftResponse = {
  draft: AiDraft;
  warnings: string[];
  document: DocumentMeta | null;
  /** Piano a rate letto dal documento o dal testo (almeno 2 rate), altrimenti null. */
  plan?: Plan | null;
  /** Intestatario o bene letti ma non presenti in elenco: l'app propone di aggiungerli. */
  suggestions?: Suggestions;
  provider: string;
  model: string;
};

export class AiRequestError extends Error {
  constructor(message: string, readonly reason?: string) {
    super(message);
  }
}

async function callAiDraft(body: Record<string, unknown>): Promise<AiDraftResponse> {
  const { data, error } = await supabase.functions.invoke<AiDraftResponse>("ai-draft", { body });
  if (error) {
    // La funzione risponde sempre con { error: "messaggio in italiano", reason? }: lo mostriamo così com'è.
    const context = (error as { context?: Response }).context;
    const res = context ? await context.json().catch(() => null) : null;
    throw new AiRequestError(
      typeof res?.error === "string" ? res.error : "Il servizio AI non è raggiungibile. Riprova tra poco.",
      typeof res?.reason === "string" ? res.reason : undefined,
    );
  }
  if (!data?.draft) throw new AiRequestError("Nessuna proposta ricevuta. Riprova.");
  return data;
}

export function requestAiDraft(text: string) {
  return callAiDraft({ text });
}

export function requestAiDraftFromDocument(doc: PreparedDocument, note: string) {
  return callAiDraft({ text: note, document: { media_type: doc.media_type, data: doc.data } });
}

export async function hasDocumentConsent(): Promise<boolean> {
  const { data, error } = await supabase.from("ai_consents").select("user_id").limit(1);
  if (error) throw new Error("Impossibile verificare il consenso. Riprova.");
  return (data ?? []).length > 0;
}

export async function giveDocumentConsent(): Promise<void> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Sessione scaduta. Accedi di nuovo.");
  const { error } = await supabase.from("ai_consents").upsert({ user_id: auth.user.id }, { onConflict: "user_id", ignoreDuplicates: true });
  if (error) throw new Error("Consenso non salvato. Riprova.");
}
