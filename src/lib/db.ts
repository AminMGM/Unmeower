import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { AccountDecision, AccountProfile, ActionLog, Settings, Snapshot } from "./types";
import { DEFAULT_SETTINGS } from "./types";

type StoredDecision = AccountDecision & { key: string };

interface UnMeowerDB extends DBSchema {
  accounts: { key: string; value: AccountProfile };
  snapshots: { key: string; value: Snapshot; indexes: { byDate: string } };
  decisions: { key: string; value: StoredDecision };
  settings: { key: string; value: Settings };
  logs: { key: string; value: ActionLog; indexes: { byDate: string } };
}

// Data from before multi-account support is grouped under this workspace.
const LEGACY_ACCOUNT: AccountProfile = { id: "legacy", username: "me", createdAt: "1970-01-01T00:00:00.000Z" };

let dbPromise: Promise<IDBPDatabase<UnMeowerDB>> | null = null;

export function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<UnMeowerDB>("unmeower", 2, {
      async upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          db.createObjectStore("accounts", { keyPath: "id" });
          db.createObjectStore("snapshots", { keyPath: "id" }).createIndex("byDate", "importedAt");
          db.createObjectStore("decisions", { keyPath: "key" });
          db.createObjectStore("settings");
          db.createObjectStore("logs", { keyPath: "id" }).createIndex("byDate", "at");
          return;
        }

        // v1 → v2: the single blob of data becomes one workspace, keyed per account.
        const snapshots = (await tx.objectStore("snapshots").getAll()) as Snapshot[];
        const decisions = (await tx.objectStore("decisions").getAll()) as AccountDecision[];
        const logs = (await tx.objectStore("logs").getAll()) as ActionLog[];

        db.deleteObjectStore("snapshots");
        db.deleteObjectStore("decisions");
        db.deleteObjectStore("logs");

        db.createObjectStore("accounts", { keyPath: "id" });
        db.createObjectStore("snapshots", { keyPath: "id" }).createIndex("byDate", "importedAt");
        db.createObjectStore("decisions", { keyPath: "key" });
        db.createObjectStore("logs", { keyPath: "id" }).createIndex("byDate", "at");

        tx.objectStore("accounts").put(LEGACY_ACCOUNT);
        for (const s of snapshots) tx.objectStore("snapshots").put({ ...s, accountId: LEGACY_ACCOUNT.id });
        for (const d of decisions) {
          tx.objectStore("decisions").put({ ...d, accountId: LEGACY_ACCOUNT.id, key: decisionKey(LEGACY_ACCOUNT.id, d.username) });
        }
        for (const l of logs) tx.objectStore("logs").put({ ...l, accountId: LEGACY_ACCOUNT.id });
      },
    });
  }
  return dbPromise;
}

export function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function decisionKey(accountId: string, username: string) {
  return `${accountId}::${username}`;
}

function cleanUsername(value: string) {
  return value.trim().replace(/^@/, "").toLowerCase();
}

// Accounts
export async function getAccounts(): Promise<AccountProfile[]> {
  const db = await getDB();
  const all = await db.getAll("accounts");
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.username.localeCompare(b.username));
}

export async function putAccount(account: AccountProfile) {
  const db = await getDB();
  await db.put("accounts", account);
}

export async function findOrCreateAccount(usernameRaw: string): Promise<AccountProfile> {
  const username = cleanUsername(usernameRaw);
  if (!username) throw new Error("Enter an Instagram username first.");
  const existing = (await getAccounts()).find((a) => a.username === username);
  if (existing) return existing;
  const account: AccountProfile = { id: uid(), username, createdAt: new Date().toISOString() };
  await putAccount(account);
  return account;
}

export async function renameAccount(id: string, usernameRaw: string) {
  const username = cleanUsername(usernameRaw);
  if (!username) return;
  const db = await getDB();
  const account = await db.get("accounts", id);
  if (account && account.username !== username) await db.put("accounts", { ...account, username });
}

export async function deleteAccount(id: string) {
  const db = await getDB();
  const tx = db.transaction(["accounts", "snapshots", "decisions", "logs"], "readwrite");
  await tx.objectStore("accounts").delete(id);
  for (const s of await tx.objectStore("snapshots").getAll()) {
    if (s.accountId === id) await tx.objectStore("snapshots").delete(s.id);
  }
  for (const d of await tx.objectStore("decisions").getAll()) {
    if (d.accountId === id) await tx.objectStore("decisions").delete(d.key);
  }
  for (const l of await tx.objectStore("logs").getAll()) {
    if (l.accountId === id) await tx.objectStore("logs").delete(l.id);
  }
  await tx.done;
}

// Snapshots
export async function getSnapshots(accountId: string): Promise<Snapshot[]> {
  if (!accountId) return [];
  const db = await getDB();
  const all = await db.getAllFromIndex("snapshots", "byDate");
  return all.filter((s) => s.accountId === accountId);
}

export async function putSnapshot(snapshot: Snapshot) {
  const db = await getDB();
  await db.put("snapshots", snapshot);
}

export async function deleteSnapshot(id: string) {
  const db = await getDB();
  await db.delete("snapshots", id);
}

// Decisions
export async function getDecisions(accountId: string): Promise<Record<string, AccountDecision>> {
  if (!accountId) return {};
  const db = await getDB();
  const all = await db.getAll("decisions");
  return Object.fromEntries(
    all
      .filter((d) => d.accountId === accountId)
      .map((d) => {
        const { key: _key, ...decision } = d;
        return [decision.username, decision as AccountDecision];
      })
  );
}

export async function putDecision(decision: AccountDecision) {
  const db = await getDB();
  await db.put("decisions", {
    ...decision,
    updatedAt: new Date().toISOString(),
    key: decisionKey(decision.accountId, decision.username),
  });
}

export async function deleteDecision(accountId: string, username: string) {
  const db = await getDB();
  await db.delete("decisions", decisionKey(accountId, username));
}

export async function putDecisions(decisions: AccountDecision[]) {
  const valid = decisions.filter((d) => d && typeof d.username === "string" && d.username.length > 0 && d.accountId);
  if (valid.length === 0) return;
  const db = await getDB();
  const tx = db.transaction("decisions", "readwrite");
  await Promise.all([
    ...valid.map((d) => tx.store.put({ ...d, key: decisionKey(d.accountId, d.username) })),
    tx.done,
  ]);
}

// Settings (shared across accounts: theme and pacing preferences)
export async function getSettings(): Promise<Settings> {
  const db = await getDB();
  const saved = await db.get("settings", "main");
  return { ...DEFAULT_SETTINGS, ...(saved || {}) };
}

export async function putSettings(settings: Settings) {
  const db = await getDB();
  await db.put("settings", settings, "main");
}

// Logs
export async function addLog(log: Omit<ActionLog, "id" | "at">) {
  const db = await getDB();
  await db.put("logs", { ...log, id: uid(), at: new Date().toISOString() });
}

export async function putLogs(logs: ActionLog[]) {
  const valid = logs.filter((l) => l && typeof l.id === "string" && typeof l.at === "string");
  if (valid.length === 0) return;
  const db = await getDB();
  const tx = db.transaction("logs", "readwrite");
  await Promise.all([...valid.map((l) => tx.store.put(l)), tx.done]);
}

export async function getLogs(accountId: string, limit = 500): Promise<ActionLog[]> {
  if (!accountId) return [];
  const db = await getDB();
  const all = await db.getAllFromIndex("logs", "byDate");
  return all.filter((l) => l.accountId === accountId).reverse().slice(0, limit);
}

// Wipe
export async function clearEverything() {
  const db = await getDB();
  await Promise.all([
    db.clear("accounts"),
    db.clear("snapshots"),
    db.clear("decisions"),
    db.clear("settings"),
    db.clear("logs"),
  ]);
  [
    "unmeower.followers",
    "unmeower.following",
    "unmeower.decisions",
    "unmeower.settings",
    "unmeower.currentAccount",
  ].forEach((k) => localStorage.removeItem(k));
}

function safeJsonParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// One-time migration from v1 localStorage
export async function migrateFromLocalStorage() {
  const flag = localStorage.getItem("unmeower.migrated.v2");
  if (flag) return false;

  const followers = safeJsonParse<unknown[]>(localStorage.getItem("unmeower.followers"));
  const following = safeJsonParse<unknown[]>(localStorage.getItem("unmeower.following"));
  const decisions = safeJsonParse<Record<string, AccountDecision>>(localStorage.getItem("unmeower.decisions"));
  const settingsOld = safeJsonParse<{ dailyLimit?: number; cooldownMinutes?: number }>(localStorage.getItem("unmeower.settings"));

  let migrated = false;
  const account = await findOrCreateAccount("me");

  if (Array.isArray(followers) && Array.isArray(following) && (followers.length || following.length)) {
    await putSnapshot({
      id: uid(),
      accountId: account.id,
      importedAt: new Date().toISOString(),
      followers: followers as Snapshot["followers"],
      following: following as Snapshot["following"],
      label: "Migrated from v1",
    });
    migrated = true;
  }

  if (decisions && typeof decisions === "object") {
    const list = Object.values(decisions).map((d) => ({ ...d, accountId: d.accountId || account.id }));
    if (list.length) {
      await putDecisions(list);
      migrated = true;
    }
  }

  if (settingsOld && typeof settingsOld === "object") {
    await putSettings({
      ...DEFAULT_SETTINGS,
      dailyLimit: settingsOld.dailyLimit ?? DEFAULT_SETTINGS.dailyLimit,
      cooldownSeconds: settingsOld.cooldownMinutes ? settingsOld.cooldownMinutes * 60 : DEFAULT_SETTINGS.cooldownSeconds,
    });
  }

  localStorage.setItem("unmeower.migrated.v2", "1");
  return migrated;
}
