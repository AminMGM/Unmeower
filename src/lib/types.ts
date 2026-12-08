export type IGAccount = {
  username: string;
  href?: string;
  timestamp?: number;
};

export type AccountStatus = "unknown" | "checked" | "queued" | "unfollowed" | "skipped";

export type Tag = "friend" | "family" | "brand" | "creator" | "bot" | "dead" | "maybe" | "client";

export type AccountDecision = {
  username: string;
  status: AccountStatus;
  whitelisted: boolean;
  dead?: boolean;
  tags?: Tag[];
  notes?: string;
  priority?: number;
  queuedAt?: string;
  unfollowedAt?: string;
  updatedAt: string;
};

export type Snapshot = {
  id: string;
  importedAt: string;
  followers: IGAccount[];
  following: IGAccount[];
  label?: string;
};

export type SnapshotDiff = {
  from?: string;
  to: string;
  newFollowers: IGAccount[];
  lostFollowers: IGAccount[];
  newFollowing: IGAccount[];
  removedFollowing: IGAccount[];
  newNonfollowers: IGAccount[];
  resolvedNonfollowers: IGAccount[];
};

export type ThemeMode = "system" | "glass-dark" | "glass-light";

export type Settings = {
  dailyLimit: number;
  hourlyLimit: number;
  cooldownSeconds: number;
  sessionSize: number;
  hideWhitelistedInLists: boolean;
  autoQueueDeadAccounts: boolean;
  confirmBeforeUnfollow: boolean;
  theme: ThemeMode;
  pausedUntil?: string;
};

export type ActionLog = {
  id: string;
  at: string;
  username: string;
  action: "unfollowed" | "queued" | "whitelisted" | "skipped" | "dead" | "import";
  meta?: string;
};

export const DEFAULT_SETTINGS: Settings = {
  dailyLimit: 100,
  hourlyLimit: 20,
  cooldownSeconds: 45,
  sessionSize: 20,
  hideWhitelistedInLists: true,
  autoQueueDeadAccounts: false,
  confirmBeforeUnfollow: false,
  theme: "system",
};
