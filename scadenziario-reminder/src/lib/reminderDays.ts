// Giorni di anticipo dei promemoria. Funzioni pure, usate dal modulo della scadenza e testate a parte.
// Le stesse regole sono controllate anche dal database (vincolo deadlines_reminder_days_check).

export const REMINDER_PRESETS = [90, 60, 30, 14, 7, 3, 1, 0] as const;
export const DEFAULT_REMINDER_DAYS = [14, 3, 1];
export const MAX_REMINDER_DAY = 365;
export const MAX_REMINDERS = 10;

/** Tiene solo interi da 0 a 365, senza doppioni, dal più lontano al giorno stesso, al massimo 10. */
export function normalizeReminderDays(days: readonly unknown[]): number[] {
  const valid = days.filter(
    (d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= MAX_REMINDER_DAY,
  );
  return [...new Set(valid)].sort((a, b) => b - a).slice(0, MAX_REMINDERS);
}

/** Attiva o disattiva un anticipo. Oltre il massimo non aggiunge nulla. */
export function toggleReminderDay(days: readonly number[], day: number): number[] {
  const current = normalizeReminderDays(days);
  if (current.includes(day)) return current.filter((d) => d !== day);
  if (current.length >= MAX_REMINDERS) return current;
  return normalizeReminderDays([...current, day]);
}

/** Interpreta il valore personalizzato scritto dall'utente: un numero intero da 0 a 365. */
export function parseCustomReminderDay(text: string): { day: number } | { error: string } {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return { error: `Scrivi un numero intero di giorni da 0 a ${MAX_REMINDER_DAY}.` };
  const day = Number(t);
  if (day > MAX_REMINDER_DAY) return { error: `Al massimo ${MAX_REMINDER_DAY} giorni prima.` };
  return { day };
}

export function reminderDayLabel(day: number): string {
  if (day === 0) return "Il giorno stesso";
  if (day === 1) return "1 giorno";
  return `${day} giorni`;
}

/** Elenco degli anticipi, es. "14 giorni prima, 3 giorni prima e il giorno stesso"; "Nessuno" se vuoto. */
export function reminderListText(days: readonly unknown[]): string {
  const d = normalizeReminderDays(days);
  if (d.length === 0) return "Nessuno";
  const parts = d.map((n) => (n === 0 ? "il giorno stesso" : n === 1 ? "1 giorno prima" : `${n} giorni prima`));
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Frase di riepilogo sotto i pulsanti. */
export function reminderSummary(days: readonly unknown[]): string {
  const d = normalizeReminderDays(days);
  if (d.length === 0) return "Nessun promemoria per questa scadenza.";
  const text = reminderListText(d);
  return `Promemoria: ${text.charAt(0).toLowerCase()}${text.slice(1)}.`;
}
