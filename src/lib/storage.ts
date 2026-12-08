import type { AccountDecision, IGAccount, RateLimitSettings } from "./types";

const KEYS = {
  followers: "unmeower.followers",
  following: "unmeower.following",
  decisions: "unmeower.decisions",
  settings: "unmeower.settings",
};

export function saveAccounts(type: "followers" | "following", accounts: IGAccount[]) {
  localStorage.setItem(KEYS[type], JSON.stringify(accounts));
}

export function loadAccounts(type: "followers" | "following"): IGAccount[] {
  const raw = localStorage.getItem(KEYS[type]);
  return raw ? JSON.parse(raw) : [];
}

export function loadDecisions(): Record<string, AccountDecision> {
  const raw = localStorage.getItem(KEYS.decisions);
  return raw ? JSON.parse(raw) : {};
}

export function saveDecision(decision: AccountDecision) {
  const decisions = loadDecisions();

  decisions[decision.username] = {
    ...decision,
    updatedAt: new Date().toISOString(),
  };

  localStorage.setItem(KEYS.decisions, JSON.stringify(decisions));
}

export function saveDecisions(decisions: Record<string, AccountDecision>) {
  localStorage.setItem(KEYS.decisions, JSON.stringify(decisions));
}

export function loadSettings(): RateLimitSettings {
  const raw = localStorage.getItem(KEYS.settings);

  return raw
    ? JSON.parse(raw)
    : {
        dailyLimit: 25,
        cooldownMinutes: 2,
      };
}

export function saveSettings(settings: RateLimitSettings) {
  localStorage.setItem(KEYS.settings, JSON.stringify(settings));
}

export function exportBackup() {
  const backup = {
    followers: loadAccounts("followers"),
    following: loadAccounts("following"),
    decisions: loadDecisions(),
    settings: loadSettings(),
    exportedAt: new Date().toISOString(),
  };

  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json",
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;
  a.download = `unmeower-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();

  URL.revokeObjectURL(url);
}

export function clearAllData() {
  Object.values(KEYS).forEach((key) => localStorage.removeItem(key));
}