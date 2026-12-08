export type IGAccount = {
  username: string;
  href?: string;
  timestamp?: number;
};

export type AccountProfile = {
  id: string;
  username: string;
  createdAt: string;
  // Locally stored profile photo (data URL), when the user has set one.
  avatar?: string;
};

export type AccountStatus = "unknown" | "checked" | "queued" | "unfollowed" | "skipped" | "notfound";

export type Tag = "friend" | "family" | "brand" | "creator" | "bot" | "dead" | "maybe" | "client";

export type AccountDecision = {
  accountId: string;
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
  accountId: string;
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
  hideWhitelistedInLists: boolean;
  confirmBeforeUnfollow: boolean;
  theme: ThemeMode;
  pausedUntil?: string;
};

export type ActionLog = {
  id: string;
  accountId: string;
  at: string;
  username: string;
  action: "unfollowed" | "queued" | "whitelisted" | "skipped" | "dead" | "notfound" | "import";
  meta?: string;
};

export const DEFAULT_SETTINGS: Settings = {
  dailyLimit: 100,
  hourlyLimit: 20,
  cooldownSeconds: 45,
  hideWhitelistedInLists: true,
  confirmBeforeUnfollow: false,
  theme: "system",
};
