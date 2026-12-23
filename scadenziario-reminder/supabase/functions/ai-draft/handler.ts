// Edge Function ai-draft: da una descrizione a parole, o da una foto/PDF, a una PROPOSTA di scadenza.
// Non scrive mai nelle scadenze e non conserva il documento: restituisce la proposta, l'utente la
// controlla e la salva nel modulo (solo allora il documento diventa un allegato).
// Ordine: utente collegato → controllo della richiesta → consenso (documenti) → quote → AI → validazione → registro.
import { buildSystemPrompt, buildUserMessage, schemaFor, TOOL_NAME, validateDraft, type Entity, type Mode } from "../_shared/ai/draft.ts";
import { checkDocument, type CheckedDocument } from "../_shared/ai/document.ts";
import { estimateCostUsd, ProviderError, type AiProvider } from "../_shared/ai/providers.ts";

export type Env = { supabaseUrl: string; serviceRoleKey: string };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const QUOTA_MESSAGES: Record<string, string> = {
  per_minute: "Troppe richieste in poco tempo: riprova tra un minuto.",
  per_day: "Hai raggiunto il limite giornaliero di richieste all'AI. Riprova domani.",
  documents_per_day: "Hai raggiunto il limite giornaliero di documenti analizzati. Riprova domani o descrivi la scadenza a parole.",
  global_day: "Il servizio AI ha raggiunto il limite di oggi. Riprova domani.",
  budget: "Il budget mensile dell'AI è esaurito. Puoi comunque creare la scadenza a mano.",
  too_long: "Descrizione troppo lunga: accorciala un po'.",
  disabled: "La creazione con l'AI è disattivata.",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

export function romeToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function createHandler(env: Env, getProvider: () => AiProvider | null, http: typeof fetch = fetch, now = () => new Date()) {
  const service = (path: string, init: RequestInit = {}) =>
    http(`${env.supabaseUrl}/rest/v1/${path}`, {
      ...init,
      headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });

  async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const res = await service(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async function currentUserId(req: Request): Promise<string | null> {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return null;
    const res = await http(`${env.supabaseUrl}/auth/v1/user`, { headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const user = await res.json().catch(() => null);
    return typeof user?.id === "string" ? user.id : null;
  }

  async function hasDocumentConsent(userId: string): Promise<boolean> {
    const res = await service(`ai_consents?select=user_id&user_id=eq.${encodeURIComponent(userId)}`);
    if (!res.ok) throw new Error(`ai_consents: HTTP ${res.status}`);
    return ((await res.json()) as unknown[]).length > 0;
  }

  async function loadEntities(userId: string): Promise<Entity[]> {
    const res = await service(`entities?select=id,name,entity_type&user_id=eq.${encodeURIComponent(userId)}&order=name&limit=200`);
    if (!res.ok) throw new Error(`entities: HTTP ${res.status}`);
    return (await res.json()) as Entity[];
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return json({ error: "Metodo non consentito." }, 405);

    const userId = await currentUserId(req);
    if (!userId) return json({ error: "Accesso richiesto." }, 401);

    const body = await req.json().catch(() => null);
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const mode: Mode = body?.document ? "document" : "text";
    let doc: CheckedDocument | undefined;
    if (mode === "document") {
      const checked = checkDocument(body.document);
      if (!checked.ok) return json({ error: checked.error }, checked.status);
      doc = checked.doc;
    } else if (text.length < 3) {
      return json({ error: "Scrivi qualche parola sulla scadenza da creare." }, 400);
    }

    const provider = getProvider();
    if (!provider) return json({ error: "La creazione con l'AI non è ancora configurata." }, 503);

    if (mode === "document" && !(await hasDocumentConsent(userId))) {
      return json({ error: "Per analizzare un documento serve prima il tuo consenso.", reason: "consent_required" }, 403);
    }

    const [reservation] = await rpc<{ request_id: string | null; reason: string | null }[]>("ai_reserve_request", {
      p_user_id: userId, p_kind: mode, p_input_chars: text.length,
    });
    if (!reservation?.request_id) {
      const reason = reservation?.reason ?? "disabled";
      return json({ error: QUOTA_MESSAGES[reason] ?? QUOTA_MESSAGES.disabled, reason }, 429);
    }
    const requestId = reservation.request_id;

    const finish = (status: "ok" | "error", inputTokens: number, outputTokens: number, error: string | null) =>
      rpc("ai_finish_request", {
        p_request_id: requestId, p_status: status, p_provider: provider.name, p_model: provider.model,
        p_input_tokens: inputTokens, p_output_tokens: outputTokens,
        p_cost_usd: estimateCostUsd(provider.model, inputTokens, outputTokens), p_error: error,
      }).catch(() => undefined);

    try {
      const today = romeToday(now());
      const entities = await loadEntities(userId);
      const result = await provider.generate({
        system: buildSystemPrompt(today, entities, mode),
        user: buildUserMessage(text, mode),
        toolName: TOOL_NAME,
        schema: schemaFor(mode) as unknown as Record<string, unknown>,
        maxOutputTokens: mode === "document" ? 1300 : 1000, // margine per elencare fino a 12 rate
        attachment: doc ? { kind: doc.kind, mediaType: doc.mediaType, base64: doc.base64 } : undefined,
      });
      const checked = validateDraft(result.data, { today, entities });
      if (!checked.ok) {
        await finish("error", result.inputTokens, result.outputTokens, "validation: " + checked.error);
        return json({ error: checked.error }, 422);
      }
      await finish("ok", result.inputTokens, result.outputTokens, null);
      return json({ draft: checked.draft, warnings: checked.warnings, document: checked.document, plan: checked.plan, suggestions: checked.suggestions, provider: provider.name, model: provider.model });
    } catch (e) {
      const usage = (e as { usage?: { inputTokens: number; outputTokens: number } }).usage;
      const message = e instanceof ProviderError ? e.message : `interno: ${(e as Error).message}`;
      await finish("error", usage?.inputTokens ?? 0, usage?.outputTokens ?? 0, message);
      return json({ error: "Il servizio AI non ha risposto correttamente. Riprova tra poco o crea la scadenza a mano." }, 502);
    }
  };
}
