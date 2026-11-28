const seoulTime = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

function parts(iso: string): Record<string, string> {
  return Object.fromEntries(seoulTime.formatToParts(new Date(iso)).map((item) => [item.type, item.value]));
}

/** Seoul time as "11/29 14:05". */
export function when(iso: string | null): string {
  if (!iso) return "";
  const part = parts(iso);
  return `${part.month}/${part.day} ${part.hour}:${part.minute}`;
}

/** Seoul time with seconds, "14:05:09". */
export function clock(iso: string | null): string {
  if (!iso) return "";
  const part = parts(iso);
  return `${part.hour}:${part.minute}:${part.second}`;
}

/** "1분 12초", "48초". */
export function duration(fromIso: string | null, toIso: string | null): string {
  if (!fromIso || !toIso) return "";
  const seconds = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)}분 ${seconds % 60}초` : `${seconds}초`;
}
