import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { AccountDecision, ActionLog, Settings, Snapshot } from "./types";
import { DEFAULT_SETTINGS } from "./types";

interface UnMeowerDB extends DBSchema {
  snapshots: { key: string; value: Snapshot; indexes: { byDate: string } };
  decisions: { key: string; value: AccountDecision };
  settings: { key: string; value: Settings };
  logs: { key: string; value: ActionLog; indexes: { byDate: string } };
}

let dbPromise: Promise<IDBPDatabase<UnMeowerDB>> | null = null;

export function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<UnMeowerDB>("unmeower", 1, {
      upgrade(db) {
        const snaps = db.createObjectStore("snapshots", { keyPath: "id" });
        snaps.createIndex("byDate", "importedAt");
        db.createObjectStore("decisions", { keyPath: "username" });
        db.createObjectStore("settings");
        const logs = db.createObjectStore("logs", { keyPath: "id" });
        logs.createIndex("byDate", "at");
      },
    });
  }
  return dbPromise;
}

export function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Snapshots
export async function getSnapshots(): Promise<Snapshot[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex("snapshots", "byDate");
  return all.sort((a, b) => a.importedAt.localeCompare(b.importedAt));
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
export async function getDecisions(): Promise<Record<string, AccountDecision>> {
  const db = await getDB();
  const all = await db.getAll("decisions");
  return Object.fromEntries(all.map((d) => [d.username, d]));
}

export async function putDecision(decision: AccountDecision) {
  const db = await getDB();
  await db.put("decisions", { ...decision, updatedAt: new Date().toISOString() });
}

export async function putDecisions(decisions: AccountDecision[]) {
  const valid = decisions.filter((d) => d && typeof d.username === "string" && d.username.length > 0);
  if (valid.length === 0) return;
  const db = await getDB();
  const tx = db.transaction("decisions", "readwrite");
  await Promise.all([...valid.map((d) => tx.store.put(d)), tx.done]);
}

// Settings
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

export async function getLogs(limit = 500): Promise<ActionLog[]> {
  const db = await getDB();
  const all = await db.getAllFromIndex("logs", "byDate");
  return all.reverse().slice(0, limit);
}

// Wipe
export async function clearEverything() {
  const db = await getDB();
  await Promise.all([
    db.clear("snapshots"),
    db.clear("decisions"),
    db.clear("settings"),
    db.clear("logs"),
  ]);
  ["unmeower.followers", "unmeower.following", "unmeower.decisions", "unmeower.settings"].forEach((k) =>
    localStorage.removeItem(k)
  );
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

  if (Array.isArray(followers) && Array.isArray(following) && (followers.length || following.length)) {
    await putSnapshot({
      id: uid(),
      importedAt: new Date().toISOString(),
      followers: followers as Snapshot["followers"],
      following: following as Snapshot["following"],
      label: "Migrated from v1",
    });
    migrated = true;
  }

  if (decisions && typeof decisions === "object") {
    const list = Object.values(decisions);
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
