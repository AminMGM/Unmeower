export type IGAccount = {
  username: string;
  href?: string;
  timestamp?: number;
};

export type AccountStatus = "unknown" | "checked" | "queued" | "unfollowed" | "skipped";

export type AccountDecision = {
  username: string;
  status: AccountStatus;
  whitelisted: boolean;
  notes?: string;
  updatedAt: string;
};

export type ParsedInstagramData = {
  followers: IGAccount[];
  following: IGAccount[];
};

export type RateLimitSettings = {
  dailyLimit: number;
  cooldownMinutes: number;
};