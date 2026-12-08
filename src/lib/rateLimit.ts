import type { AccountDecision, Settings } from "./types";

export const INSTAGRAM_MAX_FOLLOWING = 7500;

export type RatePreset = {
  id: "new" | "established" | "mature";
  label: string;
  hint: string;
  dailyLimit: number;
  hourlyLimit: number;
  cooldownSeconds: number;
  sessionSize: number;
};

export const RATE_PRESETS: RatePreset[] = [
  {
    id: "new",
    label: "New / Recovering",
    hint: "< 6 mo account or post-block · 30/day · 8/hr · 90s",
    dailyLimit: 30,
    hourlyLimit: 8,
    cooldownSeconds: 90,
    sessionSize: 10,
  },
  {
    id: "established",
    label: "Established",
    hint: "6+ mo active account · 100/day · 20/hr · 45s",
    dailyLimit: 100,
    hourlyLimit: 20,
    cooldownSeconds: 45,
    sessionSize: 20,
  },
  {
    id: "mature",
    label: "Mature / Trusted",
    hint: "1+ yr high-trust account · 150/day · 30/hr · 30s",
    dailyLimit: 150,
    hourlyLimit: 30,
    cooldownSeconds: 30,
    sessionSize: 25,
  },
];

export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function unfollowedTimestamps(decisions: Record<string, AccountDecision>): number[] {
  return Object.values(decisions)
    .filter((d) => d.status === "unfollowed" && d.unfollowedAt)
    .map((d) => new Date(d.unfollowedAt!).getTime())
    .sort((a, b) => a - b);
}

export function countToday(decisions: Record<string, AccountDecision>) {
  const t = todayKey();
  return unfollowedTimestamps(decisions).filter((ms) => todayKey(new Date(ms)) === t).length;
}

export function countLast24Hours(decisions: Record<string, AccountDecision>) {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return unfollowedTimestamps(decisions).filter((ms) => ms >= cutoff).length;
}

export function countLastHour(decisions: Record<string, AccountDecision>) {
  const cutoff = Date.now() - 60 * 60 * 1000;
  return unfollowedTimestamps(decisions).filter((ms) => ms >= cutoff).length;
}

export function lastUnfollowAt(decisions: Record<string, AccountDecision>): number | null {
  const ts = unfollowedTimestamps(decisions);
  return ts.length ? ts[ts.length - 1] : null;
}

export function cooldownRemainingSeconds(decisions: Record<string, AccountDecision>, settings: Settings) {
  const last = lastUnfollowAt(decisions);
  if (!last) return 0;
  const elapsed = (Date.now() - last) / 1000;
  return Math.max(0, Math.ceil(settings.cooldownSeconds - elapsed));
}

export function pauseRemainingHours(settings: Settings): number {
  if (!settings.pausedUntil) return 0;
  const ms = new Date(settings.pausedUntil).getTime() - Date.now();
  return ms > 0 ? Math.ceil(ms / (60 * 60 * 1000)) : 0;
}

export type LimitState = {
  ok: boolean;
  reason?: string;
  today: number;
  last24h: number;
  hour: number;
  cooldown: number;
  pauseHours: number;
};

export function limitState(decisions: Record<string, AccountDecision>, settings: Settings): LimitState {
  const today = countToday(decisions);
  const last24h = countLast24Hours(decisions);
  const hour = countLastHour(decisions);
  const cooldown = cooldownRemainingSeconds(decisions, settings);
  const pauseHours = pauseRemainingHours(settings);

  if (pauseHours > 0) {
    return { ok: false, reason: `Recovery pause active (${pauseHours}h left). Let account trust recover.`, today, last24h, hour, cooldown, pauseHours };
  }
  if (last24h >= settings.dailyLimit) {
    return { ok: false, reason: `Rolling 24h cap of ${settings.dailyLimit} reached. Wait for older actions to age out.`, today, last24h, hour, cooldown, pauseHours };
  }
  if (hour >= settings.hourlyLimit) {
    return { ok: false, reason: `Hourly cap of ${settings.hourlyLimit} reached. Take a break to avoid velocity flags.`, today, last24h, hour, cooldown, pauseHours };
  }
  if (cooldown > 0) {
    return { ok: false, reason: `Cooldown: wait ${cooldown}s before the next one.`, today, last24h, hour, cooldown, pauseHours };
  }
  return { ok: true, today, last24h, hour, cooldown, pauseHours };
}

export function rateLimitRisk(settings: Settings): { level: "safe" | "moderate" | "high"; label: string; note: string } {
  if (settings.dailyLimit > 150 || settings.hourlyLimit > 30 || settings.cooldownSeconds < 20) {
    return {
      level: "high",
      label: "High action-block risk",
      note: "Exceeding ~150/day, ~30/hour, or <20s gaps frequently triggers Instagram's 24–72h 'Try Again Later' block.",
    };
  }
  if (settings.dailyLimit > 100 || settings.hourlyLimit > 20 || settings.cooldownSeconds < 40) {
    return {
      level: "moderate",
      label: "Moderate (mature accounts)",
      note: "Suitable for established 1+ year accounts with normal activity. Keep likes/follows/DMs light while cleaning up.",
    };
  }
  return {
    level: "safe",
    label: "Conservative / Safe",
    note: "Well within typical Instagram tolerance. New (<6 mo) or recovering accounts should stay near ≤30/day, ≤8/hr, 90s.",
  };
}

export function streakDays(decisions: Record<string, AccountDecision>) {
  const days = new Set(unfollowedTimestamps(decisions).map((ms) => todayKey(new Date(ms))));
  let streak = 0;
  const d = new Date();
  while (days.has(todayKey(d))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}
