import { getSnapshots, getDecisions, getSettings, getLogs, putSnapshot, putDecisions, putSettings, putLogs } from "./db";
import { DEFAULT_SETTINGS } from "./types";

export async function exportBackup() {
  const [snapshots, decisions, settings, logs] = await Promise.all([getSnapshots(), getDecisions(), getSettings(), getLogs(5000)]);

  const payload = { app: "unmeower", version: 2, exportedAt: new Date().toISOString(), snapshots, decisions, settings, logs };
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

  for (const s of json.snapshots || []) await putSnapshot(s);
  await putDecisions(Object.values(json.decisions || {}));
  if (json.settings) await putSettings({ ...DEFAULT_SETTINGS, ...json.settings });
  if (Array.isArray(json.logs) && json.logs.length) await putLogs(json.logs);

  return {
    snapshots: (json.snapshots || []).length,
    decisions: Object.keys(json.decisions || {}).length,
  };
}
