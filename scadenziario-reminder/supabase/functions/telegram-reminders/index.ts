import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

function formatDateIT(d: Date) {
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

serve(async () => {
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const token = (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim();

    // 1) prendo chat_id
    const tgRes = await fetch(
      `${SUPABASE_URL}/rest/v1/telegram_settings?enabled=eq.true&select=user_id,chat_id&limit=1`,
      { headers: { apikey: SRK, Authorization: `Bearer ${SRK}` } }
    );
    const tgRows = await tgRes.json();
    const tg = tgRows?.[0];
    if (!tg?.chat_id || !tg?.user_id) return new Response("No telegram settings.", { status: 400 });

    const userId = tg.user_id as string;
    const chatId = tg.chat_id as string;

    // 2) oggi (solo data)
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const todayStr = today.toISOString().slice(0, 10); // YYYY-MM-DD

    // 3) prendo scadenze attive entro 14 giorni
    const end = new Date(today);
    end.setUTCDate(end.getUTCDate() + 14);
    const endStr = end.toISOString().slice(0, 10);

    const dlRes = await fetch(
      `${SUPABASE_URL}/rest/v1/deadlines?user_id=eq.${userId}&is_active=eq.true&due_date=gte.${todayStr}&due_date=lte.${endStr}&select=id,title,category,due_date,notes,reminder_days`,
      { headers: { apikey: SRK, Authorization: `Bearer ${SRK}` } }
    );

    if (!dlRes.ok) return new Response(`Deadlines fetch error: ${await dlRes.text()}`, { status: 500 });
    const deadlines = await dlRes.json();

    let sent = 0;

    for (const d of deadlines) {
      const due = new Date(d.due_date + "T00:00:00Z");
      const diffMs = due.getTime() - today.getTime();
      const daysLeft = Math.round(diffMs / (1000 * 60 * 60 * 24));

      const reminderDays: number[] = Array.isArray(d.reminder_days) ? d.reminder_days : [14, 3, 1];
      if (!reminderDays.includes(daysLeft)) continue;

      // controllo doppione
      const checkUrl =
        `${SUPABASE_URL}/rest/v1/reminder_log?user_id=eq.${userId}` +
        `&deadline_id=eq.${d.id}&remind_date=eq.${todayStr}&days_left=eq.${daysLeft}&select=id&limit=1`;

      const chkRes = await fetch(checkUrl, { headers: { apikey: SRK, Authorization: `Bearer ${SRK}` } });
      const chkRows = await chkRes.json();
      if (chkRows?.length) continue;

      const dueIT = formatDateIT(new Date(due));
      const msg =
        `🔔 Promemoria: scadenza tra ${daysLeft} giorno/i\n` +
        `Titolo: ${d.title}\n` +
        `Data: ${dueIT}`;

      const sendRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: msg }),
      });

      const sendJson = await sendRes.json();
      if (!sendRes.ok || sendJson.ok !== true) {
        return new Response(`Telegram send error: ${JSON.stringify(sendJson)}`, { status: 500 });
      }

      // scrivo log
      await fetch(`${SUPABASE_URL}/rest/v1/reminder_log`, {
        method: "POST",
        headers: {
          apikey: SRK,
          Authorization: `Bearer ${SRK}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          user_id: userId,
          deadline_id: d.id,
          remind_date: todayStr,
          days_left: daysLeft,
        }),
      });

      sent += 1;
    }

    return new Response(`OK. Sent ${sent} reminders.`, { status: 200 });
  } catch (e) {
    return new Response(`Error: ${e?.message ?? String(e)}`, { status: 500 });
  }
});
