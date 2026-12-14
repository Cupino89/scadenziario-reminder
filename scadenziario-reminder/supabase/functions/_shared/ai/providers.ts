// Fornitori dell'AI dietro un'unica interfaccia: si cambia con le variabili della Edge Function,
// senza toccare app, database o logica di validazione.
//   AI_PROVIDER = anthropic (predefinito) | openai
//   AI_MODEL    = facoltativo, altrimenti il modello predefinito del fornitore
//   ANTHROPIC_API_KEY / OPENAI_API_KEY = la chiave del fornitore scelto
// Codice puro: nessuna dipendenza, gira in Deno e in Node (test con risposte simulate).

/** Documento da far leggere al modello (già controllato da _shared/ai/document.ts). */
export type Attachment = { kind: "image" | "pdf"; mediaType: string; base64: string };

export type StructuredRequest = {
  system: string;
  user: string;
  toolName: string;
  schema: Record<string, unknown>;
  maxOutputTokens: number;
  attachment?: Attachment;
};

/** Contenuto del messaggio utente per Anthropic: prima il documento, poi il testo. */
export function anthropicUserContent(req: StructuredRequest) {
  const a = req.attachment;
  if (!a) return req.user;
  const block = a.kind === "pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: a.base64 } }
    : { type: "image", source: { type: "base64", media_type: a.mediaType, data: a.base64 } };
  return [block, { type: "text", text: req.user }];
}

/** Contenuto del messaggio utente per OpenAI Chat Completions. */
export function openaiUserContent(req: StructuredRequest) {
  const a = req.attachment;
  if (!a) return req.user;
  const part = a.kind === "pdf"
    ? { type: "file", file: { filename: "documento.pdf", file_data: `data:application/pdf;base64,${a.base64}` } }
    : { type: "image_url", image_url: { url: `data:${a.mediaType};base64,${a.base64}` } };
  return [{ type: "text", text: req.user }, part];
}

export type StructuredResult = { data: unknown; inputTokens: number; outputTokens: number };

export interface AiProvider {
  readonly name: "anthropic" | "openai";
  readonly model: string;
  generate(req: StructuredRequest): Promise<StructuredResult>;
}

export class ProviderError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

/** Prezzi in dollari per milione di token (ingresso, uscita). Fonte: listini ufficiali, dicembre 2026. */
export const PRICES_PER_MTOK: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.10, output: 0.50 },
  "gpt-6-luna": { input: 0.10, output: 0.50 },
};
/** Modello senza prezzo noto: stima prudente, così il tetto di spesa scatta prima, non dopo. */
const UNKNOWN_PRICE = { input: 5, output: 25 };

export const DEFAULT_MODELS = { anthropic: "claude-haiku-5-5", openai: "gpt-6-luna" } as const;

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES_PER_MTOK[model] ?? UNKNOWN_PRICE;
  return Math.round(((inputTokens * p.input + outputTokens * p.output) / 1_000_000) * 1e6) / 1e6;
}

type Http = typeof fetch;
// I documenti richiedono più tempo del solo testo.
const TIMEOUT_MS = 45_000;

async function postJson(http: Http, url: string, headers: Record<string, string>, body: unknown) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await http(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      // Mai il testo dell'utente nei messaggi d'errore: solo codice HTTP e un estratto della risposta del fornitore.
      throw new ProviderError(`HTTP ${res.status}: ${text.slice(0, 160)}`, res.status === 429 || res.status >= 500);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new ProviderError("Risposta del fornitore non in formato JSON");
    }
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(ctrl.signal.aborted ? "Tempo scaduto" : `Rete: ${(e as Error).message}`, true);
  } finally {
    clearTimeout(timer);
  }
}

/** Anthropic Messages API: uscita strutturata forzando l'uso di uno strumento con lo schema. */
export function anthropicProvider(apiKey: string, model: string, http: Http = fetch): AiProvider {
  return {
    name: "anthropic",
    model,
    async generate(req) {
      const out = await postJson(http, "https://api.anthropic.com/v1/messages",
        { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        {
          model,
          max_tokens: req.maxOutputTokens,
          system: req.system,
          messages: [{ role: "user", content: anthropicUserContent(req) }],
          tools: [{ name: req.toolName, description: "Proposta di scadenza da mostrare all'utente.", input_schema: req.schema }],
          tool_choice: { type: "tool", name: req.toolName },
        });
      const usage = { inputTokens: Number(out?.usage?.input_tokens ?? 0), outputTokens: Number(out?.usage?.output_tokens ?? 0) };
      if (out?.stop_reason === "max_tokens") throw Object.assign(new ProviderError("Risposta troncata"), { usage });
      const block = Array.isArray(out?.content) ? out.content.find((c: { type?: string; name?: string }) => c?.type === "tool_use" && c?.name === req.toolName) : null;
      if (!block || typeof block.input !== "object") throw Object.assign(new ProviderError("Nessuna proposta nella risposta"), { usage });
      return { data: block.input, ...usage };
    },
  };
}

/** OpenAI Chat Completions: uscita strutturata con json_schema in modalità strict. */
export function openaiProvider(apiKey: string, model: string, http: Http = fetch): AiProvider {
  return {
    name: "openai",
    model,
    async generate(req) {
      const out = await postJson(http, "https://api.openai.com/v1/chat/completions",
        { Authorization: `Bearer ${apiKey}` },
        {
          model,
          max_completion_tokens: req.maxOutputTokens,
          messages: [{ role: "system", content: req.system }, { role: "user", content: openaiUserContent(req) }],
          response_format: { type: "json_schema", json_schema: { name: req.toolName, strict: true, schema: req.schema } },
        });
      const usage = { inputTokens: Number(out?.usage?.prompt_tokens ?? 0), outputTokens: Number(out?.usage?.completion_tokens ?? 0) };
      const choice = out?.choices?.[0];
      if (choice?.finish_reason === "length") throw Object.assign(new ProviderError("Risposta troncata"), { usage });
      if (choice?.message?.refusal) throw Object.assign(new ProviderError("Richiesta rifiutata dal modello"), { usage });
      const content = choice?.message?.content;
      if (typeof content !== "string") throw Object.assign(new ProviderError("Nessuna proposta nella risposta"), { usage });
      try {
        return { data: JSON.parse(content), ...usage };
      } catch {
        throw Object.assign(new ProviderError("Proposta non in formato JSON"), { usage });
      }
    },
  };
}

/** Sceglie il fornitore dalle variabili d'ambiente. null = non configurato (manca la chiave). */
export function providerFromEnv(get: (k: string) => string | undefined, http: Http = fetch): AiProvider | null {
  const name = (get("AI_PROVIDER") ?? "anthropic").trim().toLowerCase();
  const model = get("AI_MODEL")?.trim();
  if (name === "openai") {
    const key = get("OPENAI_API_KEY");
    return key ? openaiProvider(key, model || DEFAULT_MODELS.openai, http) : null;
  }
  if (name === "anthropic") {
    const key = get("ANTHROPIC_API_KEY");
    return key ? anthropicProvider(key, model || DEFAULT_MODELS.anthropic, http) : null;
  }
  return null;
}
