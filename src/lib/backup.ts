import {
  findOrCreateAccount,
  getAccounts,
  getDecisions,
  getLogs,
  getSettings,
  getSnapshots,
  putDecisions,
  putLogs,
  putSettings,
  putSnapshot,
} from "./db";
import type { AccountDecision, AccountProfile, ActionLog, Snapshot } from "./types";
import { DEFAULT_SETTINGS } from "./types";

export async function exportBackup() {
  const accounts = await getAccounts();
  const snapshots: Snapshot[] = [];
  const decisions: AccountDecision[] = [];
  const logs: ActionLog[] = [];

  for (const account of accounts) {
    snapshots.push(...(await getSnapshots(account.id)));
    decisions.push(...Object.values(await getDecisions(account.id)));
    logs.push(...(await getLogs(account.id, 5000)));
  }

  const settings = await getSettings();
  const payload = {
    app: "unmeower",
    version: 3,
    exportedAt: new Date().toISOString(),
    accounts,
    snapshots,
    decisions,
    settings,
    logs,
  };

  const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `unmeower-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function importBackup(file: File) {
  const json = JSON.parse(await file.text());
  if (json?.app !== "unmeower") throw new Error("That file is not an UnMeower backup.");

  const incoming: AccountProfile[] = Array.isArray(json.accounts) ? json.accounts : [];
  const mapped = new Map<string, string>();
  for (const account of incoming) {
    const created = await findOrCreateAccount(account.username || "me");
    mapped.set(account.id, created.id);
  }

  const existing = await getAccounts();
  const fallbackId = incoming.length
    ? [...mapped.values()][0]
    : existing[0]?.id ?? (await findOrCreateAccount("me")).id;

  // Older backups have no accounts at all, so everything lands in one workspace.
  const resolve = (id?: string) => (id ? mapped.get(id) ?? id : fallbackId);

  const snapshots: Snapshot[] = (json.snapshots || []).map((s: Snapshot) => ({ ...s, accountId: resolve(s.accountId) }));
  const decisions: AccountDecision[] = Object.values(json.decisions || {}).map((d) => ({
    ...(d as AccountDecision),
    accountId: resolve((d as AccountDecision).accountId),
  }));
  const logs: ActionLog[] = Array.isArray(json.logs)
    ? json.logs.map((l: ActionLog) => ({ ...l, accountId: resolve(l.accountId) }))
    : [];

  for (const snapshot of snapshots) await putSnapshot(snapshot);
  await putDecisions(decisions);
  if (json.settings) await putSettings({ ...DEFAULT_SETTINGS, ...json.settings });
  if (logs.length) await putLogs(logs);

  return {
    accounts: incoming.length,
    snapshots: snapshots.length,
    decisions: decisions.length,
  };
}
