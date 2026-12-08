import type { AccountDecision } from "./types";

export function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
}

export function countUnfollowedToday(decisions: Record<string, AccountDecision>) {
  const today = getTodayKey();

  return Object.values(decisions).filter((decision) => {
    return (
      decision.status === "unfollowed" &&
      decision.updatedAt?.slice(0, 10) === today
    );
  }).length;
}

export function canUnfollowMore(
  decisions: Record<string, AccountDecision>,
  dailyLimit: number
) {
  return countUnfollowedToday(decisions) < dailyLimit;
}