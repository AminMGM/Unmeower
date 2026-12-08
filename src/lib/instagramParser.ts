import type { IGAccount } from "./types";

export function normalizeUsername(value: string): string {
  return value.trim().replace(/^@/, "").toLowerCase();
}

function fromStringListItem(item: any): IGAccount | null {
  const data = item?.string_list_data?.[0];
  const value = data?.value || item?.title;
  if (!value) return null;
  const username = normalizeUsername(value);
  return {
    username,
    href: data?.href || `https://www.instagram.com/${username}/`,
    timestamp: data?.timestamp,
  };
}

function extractArray(json: any, keys: string[]): any[] | null {
  if (Array.isArray(json)) return json;
  for (const key of keys) {
    if (Array.isArray(json?.[key])) return json[key];
  }
  return null;
}

export function parseFollowersJson(json: any): IGAccount[] {
  const arr = extractArray(json, ["relationships_followers", "followers"]);
  if (!arr) throw new Error("This does not look like a followers file. Expected followers_1.json.");
  return arr.map(fromStringListItem).filter(Boolean) as IGAccount[];
}

export function parseFollowingJson(json: any): IGAccount[] {
  const arr = extractArray(json, ["relationships_following", "following"]);
  if (!arr) throw new Error("This does not look like a following file. Expected following.json.");
  return arr.map(fromStringListItem).filter(Boolean) as IGAccount[];
}

export function detectFileKind(json: any): "followers" | "following" | "unknown" {
  if (Array.isArray(json)) return "followers";
  if (Array.isArray(json?.relationships_following) || Array.isArray(json?.following)) return "following";
  if (Array.isArray(json?.relationships_followers) || Array.isArray(json?.followers)) return "followers";
  return "unknown";
}

// personal_information.json carries the username of the account the export belongs to.
function deepFindUsername(node: any, depth = 0): string | null {
  if (!node || depth > 8) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = deepFindUsername(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof node === "object") {
    const direct = node.Username?.value ?? node.username;
    if (typeof direct === "string" && direct.trim()) return normalizeUsername(direct);
    for (const value of Object.values(node)) {
      const found = deepFindUsername(value, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function parsePersonalInformation(json: any): string | null {
  if (!json || typeof json !== "object") return null;
  if (!("profile_user" in json) && !("profile_information" in json) && !("string_map_data" in json)) return null;
  return deepFindUsername(json);
}

export async function readJsonFile(file: File): Promise<any> {
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file.name} is not valid JSON. Re-download in JSON format, not HTML.`);
  }
}

export function dedupe(accounts: IGAccount[]): IGAccount[] {
  const map = new Map<string, IGAccount>();
  for (const a of accounts) if (!map.has(a.username)) map.set(a.username, a);
  return [...map.values()];
}

export function compareAccounts(followers: IGAccount[], following: IGAccount[]) {
  const followerSet = new Set(followers.map((a) => a.username));
  const followingSet = new Set(following.map((a) => a.username));
  return {
    nonfollowers: following.filter((a) => !followerSet.has(a.username)),
    fans: followers.filter((a) => !followingSet.has(a.username)),
    mutuals: following.filter((a) => followerSet.has(a.username)),
  };
}
