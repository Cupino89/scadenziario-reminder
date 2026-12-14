// Logica della Edge Function calendar-feed (separata dall'avvio per poterla testare).
// GET .../calendar-feed?file=<codice>.ics oppure .../calendar-feed/<codice>.ics
// Il codice segreto (48 cifre esadecimali) individua l'utente; la funzione non richiede login
// perché i calendari come Google Calendar non possono farlo: chi ha l'indirizzo vede il calendario.
import { buildIcs, type FeedEvent } from "./ics.ts";

export type Env = { supabaseUrl: string; serviceRoleKey: string; appUrl: string };

const TOKEN = /^[0-9a-f]{48}$/;

function romeToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function text(body: string, status: number) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export function tokenFrom(url: URL) {
  const raw = url.searchParams.get("file") ?? url.searchParams.get("token") ?? url.pathname.split("/").pop() ?? "";
  const token = raw.replace(/\.ics$/i, "").toLowerCase();
  return TOKEN.test(token) ? token : null;
}

export function createHandler(env: Env, http: typeof fetch = fetch, clock: () => Date = () => new Date()) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "GET" && req.method !== "HEAD") return text("Metodo non consentito", 405);
    const token = tokenFrom(new URL(req.url));
    if (!token) return text("Calendario non trovato", 404);
    try {
      const res = await http(`${env.supabaseUrl}/rest/v1/rpc/calendar_feed`, {
        method: "POST",
        headers: {
          apikey: env.serviceRoleKey,
          Authorization: `Bearer ${env.serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_token: token }),
      });
      if (!res.ok) throw new Error(`calendar_feed: HTTP ${res.status}`);
      const events = (await res.json()) as FeedEvent[] | null;
      if (!events) return text("Calendario non trovato", 404);
      const now = clock();
      const body = buildIcs(events, { appUrl: env.appUrl, today: romeToday(now), now });
      return new Response(req.method === "HEAD" ? null : body, {
        status: 200,
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": 'inline; filename="scadenziario.ics"',
          "Cache-Control": "private, max-age=900",
          "X-Robots-Tag": "noindex",
        },
      });
    } catch (e) {
      console.error(e);
      return text("Calendario momentaneamente non disponibile", 503);
    }
  };
}
