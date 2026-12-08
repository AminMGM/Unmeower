import type { AccountDecision, IGAccount } from "./types";

export function deadScore(account: IGAccount, decision?: AccountDecision): number {
  if (decision?.dead || decision?.tags?.includes("dead") || decision?.tags?.includes("bot")) return 100;

  let score = 0;
  const u = account.username;

  if (/\d{4,}$/.test(u)) score += 30; // ends in 4+ digits
  if (/^[a-z]+[._]?[a-z]+\d{3,}$/.test(u)) score += 20; // name + digits pattern
  if ((u.match(/[._]/g) || []).length >= 3) score += 15; // many dots/underscores
  if (u.length >= 22) score += 10;
  if (/^(user|insta|ig)[._]?\d+/.test(u)) score += 30;

  if (account.timestamp) {
    const years = (Date.now() / 1000 - account.timestamp) / (365 * 24 * 3600);
    if (years > 4) score += 20;
    else if (years > 2) score += 10;
  }

  return Math.min(100, score);
}

export function deadLabel(score: number) {
  if (score >= 70) return "Likely dead";
  if (score >= 40) return "Suspicious";
  return "";
}
