// supabase/functions/telegram-test/index.ts
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

serve(async (req) => {
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN")!;

    // Leggiamo il chat_id dalla tabella telegram_settings (prendiamo il primo abilitato)
    const tgRes = await fetch(`${SUPABASE_URL}/rest/v1/telegram_settings?enabled=eq.true&select=chat_id&limit=1`, {
      headers: {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
    });

    if (!tgRes.ok) {
      const txt = await tgRes.text();
      return new Response(`Errore lettura telegram_settings: ${txt}`, { status: 500 });
    }

    const rows = await tgRes.json();
    const chatId = rows?.[0]?.chat_id;

    if (!chatId) {
      return new Response("Nessun chat_id trovato in telegram_settings (enabled=true).", { status: 400 });
    }

    const message = "✅ Collegamento riuscito! Il tuo tool scadenze può scriverti su Telegram.";

    const sendRes = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
      }),
    });

    const sendJson = await sendRes.json();

    if (!sendRes.ok || sendJson.ok !== true) {
      return new Response(`Errore invio Telegram: ${JSON.stringify(sendJson)}`, { status: 500 });
    }

    return new Response("OK: messaggio inviato su Telegram.", { status: 200 });
  } catch (e) {
    return new Response(`Errore inatteso: ${e?.message ?? String(e)}`, { status: 500 });
  }
});
