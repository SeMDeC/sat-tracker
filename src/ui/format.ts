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

/** "417 km" */
export function formatKm(km: number): string {
  return `${Math.round(km).toLocaleString('en-US')} km`;
}

/** Orbital period: "92.9 min" below two hours, "23 h 56 min" above. */
export function formatDuration(minutes: number): string {
  if (minutes < 120) return `${minutes.toFixed(1)} min`;
  const total = Math.round(minutes);
  return `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, '0')} min`;
}

/** How old something is: "just now", "25 min", "3.2 h", "5.0 d"; negative ages read "in 3.0 h". */
export function formatAge(ms: number): string {
  const abs = Math.abs(ms);
  const text =
    abs < 60_000 ? '' : abs < 3_600_000 ? `${Math.round(abs / 60_000)} min` : abs < 86_400_000 ? `${(abs / 3_600_000).toFixed(1)} h` : `${(abs / 86_400_000).toFixed(1)} d`;
  if (!text) return 'just now';
  return ms < 0 ? `in ${text}` : text;
}

/** "22.1°S 150.2°W" */
export function formatLatLon(latDeg: number, lonDeg: number): string {
  const lat = `${Math.abs(latDeg).toFixed(1)}°${latDeg >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(lonDeg).toFixed(1)}°${lonDeg >= 0 ? 'E' : 'W'}`;
  return `${lat} ${lon}`;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** Nearest of 16 compass points for an azimuth in degrees (0 = N, 90 = E). */
export function formatCompass(azDeg: number): string {
  return COMPASS[Math.round((((azDeg % 360) + 360) % 360) / 22.5) % 16];
}

/** "42 s", "1 min 42 s". */
export function formatShortDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} s`;
  return `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s`;
}

/** "paused", "LIVE", or "60x" / "-60x". */
export function formatRate(rate: number, live: boolean): string {
  if (rate === 0) return 'paused';
  if (live) return 'LIVE';
  return `${Number.isInteger(rate) ? rate : rate.toFixed(1)}x`;
}
