/** "2026-12-02 13:00:00 UTC" */
export function formatUtc(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

/** Offset from the real time: "now", "+2h 05m", "-1d 03h". */
export function formatOffset(ms: number): string {
  const abs = Math.abs(ms);
  if (abs < 30_000) return 'now';
  const sign = ms < 0 ? '-' : '+';
  const totalMin = Math.round(abs / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${sign}${days}d ${pad(hours)}h`;
  return `${sign}${hours}h ${pad(mins)}m`;
}

/** "paused", "LIVE", or "60x" / "-60x". */
export function formatRate(rate: number, live: boolean): string {
  if (rate === 0) return 'paused';
  if (live) return 'LIVE';
  return `${Number.isInteger(rate) ? rate : rate.toFixed(1)}x`;
}
