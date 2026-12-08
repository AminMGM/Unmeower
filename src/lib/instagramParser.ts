import type { IGAccount } from "./types";

function normalizeUsername(value: string): string {
  return value.trim().replace(/^@/, "").toLowerCase();
}

function parseStringListDataItem(item: any): IGAccount | null {
  const data = item?.string_list_data?.[0];

  if (!data?.value) return null;

  return {
    username: normalizeUsername(data.value),
    href: data.href || `https://www.instagram.com/${normalizeUsername(data.value)}/`,
    timestamp: data.timestamp,
  };
}

export function parseFollowersJson(json: any): IGAccount[] {
  if (!Array.isArray(json)) {
    throw new Error("Followers file should be an array. Expected followers_1.json.");
  }

  return json
    .map(parseStringListDataItem)
    .filter(Boolean) as IGAccount[];
}

export function parseFollowingJson(json: any): IGAccount[] {
  const following = json?.relationships_following;

  if (!Array.isArray(following)) {
    throw new Error("Following file should contain relationships_following. Expected following.json.");
  }

  return following
    .map(parseStringListDataItem)
    .filter(Boolean) as IGAccount[];
}

export async function readJsonFile(file: File): Promise<any> {
  const text = await file.text();
  return JSON.parse(text);
}

export function compareAccounts(followers: IGAccount[], following: IGAccount[]) {
  const followerMap = new Map(followers.map((a) => [a.username, a]));
  const followingMap = new Map(following.map((a) => [a.username, a]));

  const nonfollowers = following.filter((account) => !followerMap.has(account.username));
  const fans = followers.filter((account) => !followingMap.has(account.username));
  const mutuals = following.filter((account) => followerMap.has(account.username));

  return {
    nonfollowers,
    fans,
    mutuals,
  };
}