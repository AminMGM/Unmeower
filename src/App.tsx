import { useCallback, useEffect, useMemo, useState } from "react";
import { AccountCard } from "./components/AccountCard";
import { Glass } from "./components/Glass";
import { ToastProvider, useToast } from "./components/Toast";
import {
  addLog,
  clearEverything,
  deleteSnapshot,
  getDecisions,
  getLogs,
  getSettings,
  getSnapshots,
  migrateFromLocalStorage,
  putDecision,
  putSettings,
  putSnapshot,
  uid,
} from "./lib/db";
import { compareAccounts, dedupe, detectFileKind, parseFollowersJson, parseFollowingJson, readJsonFile } from "./lib/instagramParser";
import { diffSnapshots, latestTwo, summarizeDiff } from "./lib/snapshots";
import { INSTAGRAM_MAX_FOLLOWING, RATE_PRESETS, limitState, rateLimitRisk, streakDays } from "./lib/rateLimit";
import { deadScore } from "./lib/deadScore";
import { exportBackup, importBackup } from "./lib/backup";
import { useHotkeys, useInstallPrompt, useTicker } from "./lib/hooks";
import type { AccountDecision, ActionLog, IGAccount, Settings, Snapshot, Tag, ThemeMode } from "./lib/types";
import { DEFAULT_SETTINGS } from "./lib/types";

type Tab = "dashboard" | "changes" | "nonfollowers" | "dead" | "queue" | "whitelist" | "fans" | "mutuals" | "history" | "import" | "settings";
type Sort = "oldest" | "newest" | "az" | "unchecked" | "dead";

const TABS: { id: Tab; label: string }[] = [
  { id: "dashboard", label: "Dashboard" },
  { id: "changes", label: "Changes" },
  { id: "nonfollowers", label: "Nonfollowers" },
  { id: "dead", label: "Dead accounts" },
  { id: "queue", label: "Queue" },
  { id: "whitelist", label: "Whitelist" },
  { id: "fans", label: "Fans" },
  { id: "mutuals", label: "Mutuals" },
  { id: "history", label: "History" },
  { id: "import", label: "Import" },
  { id: "settings", label: "Settings" },
];

const EMPTY_ACCOUNTS: IGAccount[] = [];

function initialTab(): Tab {
  const q = new URLSearchParams(location.search).get("tab");
  return TABS.some((t) => t.id === q) ? (q as Tab) : "dashboard";
}

export default function App() {
  return (
    <ToastProvider>
      <UnMeower />
    </ToastProvider>
  );
}

function UnMeower() {
  const toast = useToast();
  const install = useInstallPrompt();

  const [ready, setReady] = useState(false);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [decisions, setDecisions] = useState<Record<string, AccountDecision>>({});
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [logs, setLogs] = useState<ActionLog[]>([]);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("oldest");
  const [tagFilter, setTagFilter] = useState<Tag | "">("");
  const [pendingFollowers, setPendingFollowers] = useState<IGAccount[] | null>(null);
  const [pendingFollowing, setPendingFollowing] = useState<IGAccount[] | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const [sessionActive, setSessionActive] = useState(false);
  const [sessionDone, setSessionDone] = useState(0);
  const [systemLight, setSystemLight] = useState(() => window.matchMedia("(prefers-color-scheme: light)").matches);

  const reload = useCallback(async () => {
    const [s, d, st, l] = await Promise.all([getSnapshots(), getDecisions(), getSettings(), getLogs(300)]);
    setSnapshots(s);
    setDecisions(d);
    setSettings(st);
    setLogs(l);
  }, []);

  useEffect(() => {
    (async () => {
      const migrated = await migrateFromLocalStorage();
      await reload();
      setReady(true);
      if (migrated) toast("Your v1 data was moved into the new storage.");
    })();
  }, [reload, toast]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent) => setSystemLight(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const effectiveTheme = settings.theme === "system" ? (systemLight ? "glass-light" : "glass-dark") : settings.theme;

  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
    const color = effectiveTheme === "glass-light" ? "#f3f1ec" : "#12110f";
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", color));
  }, [effectiveTheme]);

  // Derived data
  const { prev, latest } = useMemo(() => latestTwo(snapshots), [snapshots]);
  const followers = latest?.followers ?? EMPTY_ACCOUNTS;
  const following = latest?.following ?? EMPTY_ACCOUNTS;
  const compared = useMemo(() => compareAccounts(followers, following), [followers, following]);
  const diff = useMemo(() => (latest ? diffSnapshots(prev, latest) : null), [prev, latest]);
  const limits = limitState(decisions, settings);
  useTicker(1000, limits.cooldown > 0);
  useTicker(60_000, limits.cooldown === 0);
  const streak = streakDays(decisions);

  const whitelisted = useMemo(() => Object.values(decisions).filter((d) => d.whitelisted), [decisions]);
  const unfollowedAll = useMemo(() => Object.values(decisions).filter((d) => d.status === "unfollowed"), [decisions]);

  const nonfollowers = useMemo(
    () => compared.nonfollowers.filter((a) => {
      const d = decisions[a.username];
      if (d?.status === "unfollowed") return false;
      if (settings.hideWhitelistedInLists && d?.whitelisted) return false;
      return true;
    }),
    [compared.nonfollowers, decisions, settings.hideWhitelistedInLists]
  );

  const queue = useMemo(
    () => following
      .filter((a) => decisions[a.username]?.status === "queued" && !decisions[a.username]?.whitelisted)
      .sort((a, b) => (decisions[b.username]?.priority || 0) - (decisions[a.username]?.priority || 0) || (decisions[a.username]?.queuedAt || "").localeCompare(decisions[b.username]?.queuedAt || "")),
    [following, decisions]
  );

  const deadList = useMemo(
    () => following
      .filter((a) => decisions[a.username]?.status !== "unfollowed" && !decisions[a.username]?.whitelisted)
      .map((a) => ({ a, s: deadScore(a, decisions[a.username]) }))
      .filter((x) => x.s >= 40)
      .sort((x, y) => y.s - x.s)
      .map((x) => x.a),
    [following, decisions]
  );

  const baseList = useMemo<IGAccount[]>(() => {
    switch (tab) {
      case "nonfollowers": return nonfollowers;
      case "queue": return queue;
      case "dead": return deadList;
      case "fans": return compared.fans;
      case "mutuals": return compared.mutuals;
      case "whitelist": return whitelisted.map((d) => following.find((a) => a.username === d.username) || { username: d.username });
      default: return EMPTY_ACCOUNTS;
    }
  }, [tab, nonfollowers, queue, deadList, compared.fans, compared.mutuals, whitelisted, following]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    let out = baseList.filter((a) => (!q || a.username.includes(q)) && (!tagFilter || decisions[a.username]?.tags?.includes(tagFilter)));
    if (tab === "queue") return out;
    switch (sort) {
      case "oldest": out = [...out].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0)); break;
      case "newest": out = [...out].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)); break;
      case "az": out = [...out].sort((a, b) => a.username.localeCompare(b.username)); break;
      case "unchecked": out = [...out].sort((a, b) => Number(!!decisions[a.username]?.status && decisions[a.username]!.status !== "unknown") - Number(!!decisions[b.username]?.status && decisions[b.username]!.status !== "unknown")); break;
      case "dead": out = [...out].sort((a, b) => deadScore(b, decisions[b.username]) - deadScore(a, decisions[a.username])); break;
    }
    return out;
  }, [baseList, search, sort, tagFilter, decisions, tab]);

  const clampedFocusIndex = list.length ? Math.min(focusIndex, list.length - 1) : 0;

  // Mutations
  async function update(username: string, patch: Partial<AccountDecision>, log?: ActionLog["action"]) {
    const existing = decisions[username];
    const next: AccountDecision = {
      ...(existing || {
        username,
        status: "unknown",
        whitelisted: false,
      }),
      ...patch,
      username,
      updatedAt: new Date().toISOString(),
    };
    await putDecision(next);
    if (log) await addLog({ username, action: log });
    setDecisions((d) => ({ ...d, [username]: next }));
  }

  const act = {
    whitelist: (u: string) => update(u, { whitelisted: true, status: "skipped" }, "whitelisted").then(() => toast(`@${u} whitelisted`)),
    unwhitelist: (u: string) => update(u, { whitelisted: false, status: "unknown" }),
    queue: (u: string) => update(u, { status: "queued", queuedAt: new Date().toISOString() }, "queued").then(() => toast(`@${u} added to queue`)),
    dequeue: (u: string) => update(u, { status: "checked" }),
    skip: (u: string) => update(u, { status: "skipped" }, "skipped"),
    checked: (u: string) => update(u, { status: "checked" }),
    dead: (u: string, dead: boolean) => update(u, { dead, tags: dead ? Array.from(new Set([...(decisions[u]?.tags || []), "dead" as Tag])) : (decisions[u]?.tags || []).filter((t) => t !== "dead") }, dead ? "dead" : undefined),
    notes: (u: string, notes: string) => update(u, { notes }),
    tags: (u: string, tags: Tag[]) => update(u, { tags }),
    unfollowed: async (u: string) => {
      const state = limitState(decisions, settings);
      if (!state.ok) return toast(state.reason!, "warn");
      if (settings.confirmBeforeUnfollow && !confirm(`Did you unfollow @${u} on Instagram yourself?`)) return;
      await update(u, { status: "unfollowed", unfollowedAt: new Date().toISOString(), whitelisted: false }, "unfollowed");
      if (sessionActive) setSessionDone((n) => n + 1);
      toast(`@${u} marked unfollowed · ${state.last24h + 1}/${settings.dailyLimit} in 24h`);
      setLogs(await getLogs(300));
    },
  };

  // Hotkeys
  const focused = list[clampedFocusIndex];
  useHotkeys(
    {
      j: () => setFocusIndex((i) => (list.length ? Math.min(list.length - 1, Math.min(i, list.length - 1) + 1) : 0)),
      k: () => setFocusIndex((i) => Math.max(0, Math.min(i, list.length - 1) - 1)),
      w: () => focused && (decisions[focused.username]?.whitelisted ? act.unwhitelist(focused.username) : act.whitelist(focused.username)),
      q: () => focused && !decisions[focused.username]?.whitelisted && act.queue(focused.username),
      u: () => focused && tab === "queue" && act.unfollowed(focused.username),
      s: () => focused && tab === "queue" && act.skip(focused.username),
      o: () => focused && window.open(focused.href || `https://www.instagram.com/${focused.username}/`, "_blank", "noopener"),
    },
    ready && !["settings", "import", "history", "dashboard", "changes"].includes(tab)
  );

  // Import
  async function onFile(file?: File) {
    if (!file) return;
    try {
      const json = await readJsonFile(file);
      const kind = detectFileKind(json);
      if (kind === "followers") {
        const parsed = parseFollowersJson(json);
        setPendingFollowers((prev) => dedupe([...(prev || []), ...parsed]));
        toast(`${parsed.length} followers read from ${file.name}`);
      } else if (kind === "following") {
        const parsed = dedupe(parseFollowingJson(json));
        setPendingFollowing(parsed);
        toast(`${parsed.length} following read from ${file.name}`);
      } else {
        toast(`${file.name} is not a followers or following file.`, "err");
      }
    } catch (e: any) {
      toast(e.message, "err");
    }
  }

  async function commitSnapshot() {
    if (!pendingFollowers || !pendingFollowing) return;
    const snap: Snapshot = { id: uid(), importedAt: new Date().toISOString(), followers: pendingFollowers, following: pendingFollowing };
    await putSnapshot(snap);
    await addLog({ username: "-", action: "import", meta: `${snap.followers.length} followers, ${snap.following.length} following` });

    if (settings.autoQueueDeadAccounts) {
      const nonf = compareAccounts(snap.followers, snap.following).nonfollowers;
      for (const a of nonf) {
        const existingStatus = decisions[a.username]?.status;
        if (deadScore(a, decisions[a.username]) >= 70 && !decisions[a.username]?.whitelisted && (!existingStatus || existingStatus === "unknown")) {
          await putDecision({ username: a.username, status: "queued", whitelisted: false, queuedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        }
      }
    }

    setPendingFollowers(null);
    setPendingFollowing(null);
    await reload();
    const all = await getSnapshots();
    const { prev: p2, latest: l2 } = latestTwo(all);
    const d = diffSnapshots(p2, l2);
    const summary = summarizeDiff(d);
    toast(summary ? `Snapshot saved · ${summary}` : "First snapshot saved.");
    setTab(p2 ? "changes" : "nonfollowers");
  }

  async function onBackupImport(file?: File) {
    if (!file) return;
    try {
      const r = await importBackup(file);
      await reload();
      toast(`Restored ${r.snapshots} snapshots and ${r.decisions} decisions`);
    } catch (e: any) {
      toast(e.message, "err");
    }
  }

  async function saveSettings(next: Settings) {
    setSettings(next);
    await putSettings(next);
  }

  async function wipe() {
    if (!confirm("Delete ALL UnMeower data on this device? Export a backup first if unsure.")) return;
    await clearEverything();
    setPendingFollowers(null);
    setPendingFollowing(null);
    setSessionActive(false);
    setSessionDone(0);
    await reload();
    toast("All local data cleared.");
  }

  async function pauseForActionBlock() {
    const pausedUntil = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    await saveSettings({ ...settings, pausedUntil });
    toast("Unfollow queue paused for 48 hours to let Instagram trust recover.", "warn");
  }

  async function clearActionPause() {
    await saveSettings({ ...settings, pausedUntil: undefined });
    toast("Recovery pause cleared.");
  }

  function cycleTheme() {
    const order: ThemeMode[] = ["system", "glass-dark", "glass-light"];
    const next = order[(order.indexOf(settings.theme) + 1) % order.length];
    void saveSettings({ ...settings, theme: next });
  }

  if (!ready) return <div className="boot">Loading UnMeower…</div>;

  const hasData = snapshots.length > 0;
  const sessionTarget = Math.min(settings.sessionSize, settings.dailyLimit - limits.last24h);
  const risk = rateLimitRisk(settings);
  const themeLabel = settings.theme === "system" ? `Auto (${systemLight ? "Light" : "Dark"})` : settings.theme === "glass-light" ? "Light" : "Dark";

  return (
    <main className="app">
      <div className="orbs" aria-hidden="true"><i /><i /><i /></div>

      <header className="topbar glass">
        <div className="brand">
          <img src="/icons/icon-192.png" alt="" width={34} height={34} />
          <div className="brandText">
            <strong>UnMeower</strong>
            <span>{hasData ? `${snapshots.length} snapshot${snapshots.length > 1 ? "s" : ""}` : "Local-first PWA"}</span>
          </div>
        </div>
        <div className="topbarRight">
          <span className={`pill ${limits.ok ? "pill--ok" : "pill--warn"}`}>
            {limits.pauseHours > 0
              ? `Paused ${limits.pauseHours}h`
              : `${limits.last24h}/${settings.dailyLimit} 24h · ${limits.hour}/${settings.hourlyLimit} 1h${limits.cooldown > 0 ? ` · ${limits.cooldown}s` : ""}`}
          </span>
          <button type="button" className="ghost small themeBtn" onClick={cycleTheme} title="Switch theme (System / Dark / Light)" aria-label={`Theme: ${themeLabel}`}>
            <ThemeIcon mode={settings.theme} />
            <span>{themeLabel}</span>
          </button>
          {install.canInstall && <button className="ghost small" onClick={install.install}>Install app</button>}
        </div>
      </header>

      <nav className="tabs glass" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "active" : ""} onClick={() => { setTab(t.id); setFocusIndex(0); }}>
            {t.label}
            {t.id === "queue" && queue.length > 0 && <em>{queue.length}</em>}
            {t.id === "changes" && diff && (diff.lostFollowers.length + diff.newFollowers.length) > 0 && <em>{diff.lostFollowers.length + diff.newFollowers.length}</em>}
          </button>
        ))}
      </nav>

      {tab === "dashboard" && (
        <>
          <section className="hero glass">
            <div>
              <p className="eyebrow">Private · local-first · manual</p>
              <h1>Clean up, calmly.</h1>
              <p>Every import is remembered. UnMeower shows who left, who arrived, and who never followed back. You decide. You unfollow. It paces you.</p>
              <div className="heroActions">
                <button onClick={() => setTab(hasData ? "queue" : "import")}>{hasData ? `Continue queue (${queue.length})` : "Import your first export"}</button>
                {hasData && <button className="ghost" onClick={() => setTab("import")}>Import new export</button>}
              </div>
            </div>
            <div className="stats">
              <Stat label="Followers" value={followers.length} delta={diff ? diff.newFollowers.length - diff.lostFollowers.length : undefined} />
              <Stat label="Following" value={following.length} delta={diff ? diff.newFollowing.length - diff.removedFollowing.length : undefined} />
              <Stat label="Nonfollowers" value={nonfollowers.length} />
              <Stat label="Unfollowed total" value={unfollowedAll.length} sub={streak ? `${streak}-day streak` : undefined} />
            </div>
          </section>

          {following.length >= 7000 && (
            <Glass as="section" tone="warning" className="panel panel--tight">
              <strong>Approaching Instagram's {INSTAGRAM_MAX_FOLLOWING.toLocaleString()} following limit ({following.length.toLocaleString()}/{INSTAGRAM_MAX_FOLLOWING.toLocaleString()})</strong>
              <p className="muted">Instagram caps all accounts at {INSTAGRAM_MAX_FOLLOWING.toLocaleString()} total following regardless of follower count. Cleaning up nonfollowers or dead accounts frees slots safely.</p>
            </Glass>
          )}

          {diff && prev && (
            <Glass as="section" className="panel">
              <h2>Since your last import</h2>
              <p className="muted">{new Date(prev.importedAt).toLocaleString()} → {new Date(latest!.importedAt).toLocaleString()}</p>
              <div className="miniGrid">
                <Mini label="Unfollowed you" value={diff.lostFollowers.length} tone="danger" onClick={() => setTab("changes")} />
                <Mini label="New followers" value={diff.newFollowers.length} tone="accent" onClick={() => setTab("changes")} />
                <Mini label="New nonfollowers" value={diff.newNonfollowers.length} tone="warning" onClick={() => setTab("changes")} />
                <Mini label="Resolved" value={diff.resolvedNonfollowers.length} onClick={() => setTab("changes")} />
              </div>
            </Glass>
          )}

          <div className="dashGrid">
            <Glass as="section" className="panel">
              <h2>Session mode</h2>
              <p className="muted">Review a small batch, then stop. Default {settings.sessionSize} accounts, capped by what's left today.</p>
              {sessionActive ? (
                <div className="sessionBar">
                  <progress value={sessionDone} max={Math.max(1, sessionTarget)} />
                  <span>{sessionDone}/{Math.max(0, sessionTarget)} done</span>
                  <button className="ghost" onClick={() => { setSessionActive(false); setSessionDone(0); }}>End session</button>
                  <button onClick={() => setTab("queue")}>Go to queue</button>
                </div>
              ) : (
                <button disabled={queue.length === 0 || sessionTarget <= 0} onClick={() => { setSessionActive(true); setSessionDone(0); setTab("queue"); }}>
                  Start session of {Math.max(0, sessionTarget)}
                </button>
              )}
            </Glass>

            <Glass as="section" className="panel">
              <h2>Keyboard</h2>
              <div className="keys">
                <div><kbd>J</kbd><span>Next</span></div>
                <div><kbd>K</kbd><span>Previous</span></div>
                <div><kbd>O</kbd><span>Open profile</span></div>
                <div><kbd>W</kbd><span>Whitelist</span></div>
                <div><kbd>Q</kbd><span>Queue</span></div>
                <div><kbd>U</kbd><span>Mark unfollowed</span></div>
                <div><kbd>S</kbd><span>Skip</span></div>
              </div>
            </Glass>
          </div>
        </>
      )}

      {tab === "changes" && (
        <>
          {!diff || !prev ? (
            <Empty message="Import a second export to see what changed." action={<button onClick={() => setTab("import")}>Import</button>} />
          ) : (
            <>
              <ChangeGroup title="Unfollowed you" accounts={diff.lostFollowers} badge="Left" decisions={decisions} act={act} limits={limits} />
              <ChangeGroup title="New followers" accounts={diff.newFollowers} badge="New" decisions={decisions} act={act} limits={limits} />
              <ChangeGroup title="New nonfollowers" accounts={diff.newNonfollowers} badge="Not following back" decisions={decisions} act={act} limits={limits} />
              <ChangeGroup title="You followed" accounts={diff.newFollowing} badge="You followed" decisions={decisions} act={act} limits={limits} />
              <ChangeGroup title="You unfollowed (per Instagram)" accounts={diff.removedFollowing} badge="Gone" decisions={decisions} act={act} limits={limits} />
            </>
          )}
        </>
      )}

      {["nonfollowers", "dead", "queue", "whitelist", "fans", "mutuals"].includes(tab) && (
        <>
          {tab === "queue" && (
            <Glass as="section" className={`panel panel--tight ${limits.ok ? "glass--accent" : "glass--warning"}`}>
              <div className="queueHead">
                <div>
                  <h2>Guided unfollow</h2>
                  <p className="muted">Open profile → decide → unfollow inside Instagram → come back → Mark unfollowed.</p>
                </div>
                <div className="limitBox">
                  <strong>{limits.ok ? "Ready" : limits.reason}</strong>
                  <span>{limits.last24h}/{settings.dailyLimit} rolling 24h · {limits.hour}/{settings.hourlyLimit} hour · cooldown {settings.cooldownSeconds}s</span>
                  {limits.pauseHours > 0 ? (
                    <button className="ghost small" onClick={clearActionPause}>Resume early</button>
                  ) : (
                    <button className="ghost small" onClick={pauseForActionBlock}>Got "Try Again Later"? Pause 48h</button>
                  )}
                </div>
              </div>
            </Glass>
          )}

          <Glass as="section" className="toolbar">
            <input placeholder={`Search ${list.length} accounts`} value={search} onChange={(e) => { setSearch(e.target.value); setFocusIndex(0); }} />
            {tab !== "queue" && (
              <select value={sort} onChange={(e) => { setSort(e.target.value as Sort); setFocusIndex(0); }} aria-label="Sort">
                <option value="oldest">Oldest followed first</option>
                <option value="newest">Newest followed first</option>
                <option value="unchecked">Unchecked first</option>
                <option value="dead">Dead score</option>
                <option value="az">A → Z</option>
              </select>
            )}
            <select value={tagFilter} onChange={(e) => { setTagFilter(e.target.value as Tag | ""); setFocusIndex(0); }} aria-label="Filter by tag">
              <option value="">All tags</option>
              {(["friend", "family", "brand", "creator", "client", "maybe", "bot", "dead"] as Tag[]).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            {tab === "nonfollowers" && list.length > 0 && (
              <button className="ghost" onClick={async () => {
                const batch = list.filter((a) => !decisions[a.username]?.status || decisions[a.username]?.status === "unknown" || decisions[a.username]?.status === "checked").slice(0, 50);
                for (const a of batch) await update(a.username, { status: "queued", queuedAt: new Date().toISOString() });
                toast(`Queued ${batch.length} accounts`);
              }}>Queue first 50</button>
            )}
          </Glass>

          <section className="list">
            {list.length === 0 ? (
              <Empty message={tab === "queue" ? "Queue is empty. Add accounts from Nonfollowers or Dead accounts." : "Nothing here yet."} />
            ) : (
              list.map((a, i) => (
                <AccountCard
                  key={a.username}
                  account={a}
                  decision={decisions[a.username]}
                  context={tab as any}
                  canUnfollow={limits.ok}
                  focused={i === clampedFocusIndex}
                  onWhitelist={() => act.whitelist(a.username)}
                  onUnwhitelist={() => act.unwhitelist(a.username)}
                  onQueue={() => act.queue(a.username)}
                  onDequeue={() => act.dequeue(a.username)}
                  onUnfollowed={() => act.unfollowed(a.username)}
                  onSkip={() => act.skip(a.username)}
                  onChecked={() => act.checked(a.username)}
                  onDead={(d) => act.dead(a.username, d)}
                  onNotes={(n) => act.notes(a.username, n)}
                  onTags={(t) => act.tags(a.username, t)}
                />
              ))
            )}
          </section>
        </>
      )}

      {tab === "history" && (
        <>
          <Glass as="section" className="panel">
            <h2>Snapshots</h2>
            <div className="tableWrap">
              <table className="table">
                <thead><tr><th>Imported</th><th>Followers</th><th>Following</th><th>Nonfollowers</th><th></th></tr></thead>
                <tbody>
                  {[...snapshots].reverse().map((s) => (
                    <tr key={s.id}>
                      <td>{new Date(s.importedAt).toLocaleString()}{s.label && <small> · {s.label}</small>}</td>
                      <td>{s.followers.length}</td>
                      <td>{s.following.length}</td>
                      <td>{compareAccounts(s.followers, s.following).nonfollowers.length}</td>
                      <td><button className="ghost small" onClick={async () => { if (confirm("Delete this snapshot?")) { await deleteSnapshot(s.id); await reload(); } }}>Delete</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Glass>
          <Glass as="section" className="panel">
            <h2>Unfollowed ({unfollowedAll.length})</h2>
            <div className="historyList">
              {[...unfollowedAll].sort((a, b) => (b.unfollowedAt || "").localeCompare(a.unfollowedAt || "")).map((d) => (
                <div key={d.username} className="historyRow">
                  <a href={`https://www.instagram.com/${d.username}/`} target="_blank" rel="noreferrer">@{d.username}</a>
                  <span className="muted">{d.unfollowedAt ? new Date(d.unfollowedAt).toLocaleString() : ""}</span>
                  <button className="ghost small" onClick={() => update(d.username, { status: "unknown", unfollowedAt: undefined })}>Undo</button>
                </div>
              ))}
            </div>
          </Glass>
          <Glass as="section" className="panel">
            <h2>Activity log</h2>
            <div className="logList">
              {logs.map((l) => (
                <div key={l.id} className="logRow"><span className="muted">{new Date(l.at).toLocaleString()}</span><strong>{l.action}</strong><span>{l.username !== "-" ? `@${l.username}` : l.meta}</span></div>
              ))}
            </div>
          </Glass>
        </>
      )}

      {tab === "import" && (
        <>
          <Glass as="section" className="panel">
            <h2>Import an Instagram export</h2>
            <p className="muted">Drop any mix of followers_1.json, followers_2.json and following.json. UnMeower detects which is which, merges multi-part followers files, saves a snapshot, and compares it with your previous one.</p>
            <label
              className={`dropzone ${pendingFollowers && pendingFollowing ? "dropzone--ready" : ""}`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); [...e.dataTransfer.files].forEach((f) => onFile(f)); }}
            >
              <input type="file" accept=".json,application/json" multiple hidden onChange={(e) => [...(e.target.files || [])].forEach((f) => onFile(f))} />
              <strong>Drop JSON files here or tap to choose</strong>
              <span>
                Followers: {pendingFollowers ? `${pendingFollowers.length} ✓` : "waiting"} · Following: {pendingFollowing ? `${pendingFollowing.length} ✓` : "waiting"}
              </span>
            </label>
            <div className="row">
              <button disabled={!pendingFollowers || !pendingFollowing} onClick={commitSnapshot}>Save snapshot and compare</button>
              <button className="ghost" onClick={() => { setPendingFollowers(null); setPendingFollowing(null); }}>Clear</button>
            </div>
          </Glass>

          <Glass as="section" className="panel">
            <h2>Where to get the files</h2>
            <ol className="steps">
              <li>Instagram → Settings and activity → Accounts Center</li>
              <li>Your information and permissions → Download your information</li>
              <li>Some of your information → Followers and following</li>
              <li>Download to device → Format: <strong>JSON</strong> → Create files</li>
              <li>Unzip, then import <code>followers_1.json</code> and <code>following.json</code> here</li>
            </ol>
            <p className="hint">Re-export every 1–2 weeks. Each import becomes a snapshot and the Changes tab fills in automatically.</p>
          </Glass>

          <Glass as="section" className="panel">
            <h2>Backup and restore</h2>
            <p className="muted">Move your snapshots, decisions, settings and history between your PC and phone.</p>
            <div className="row">
              <button onClick={() => exportBackup()}>Export backup</button>
              <label className="fileButton ghost">
                Restore backup
                <input type="file" accept=".json" hidden onChange={(e) => onBackupImport(e.target.files?.[0])} />
              </label>
            </div>
          </Glass>
        </>
      )}

      {tab === "settings" && (
        <>
          <Glass as="section" className="panel">
            <div className="panelHead">
              <h2>Pacing & Instagram limits</h2>
              <span className={`pill ${risk.level === "safe" ? "pill--ok" : risk.level === "moderate" ? "pill--warn" : "pill--danger"}`}>{risk.label}</span>
            </div>
            <p className="muted">
              Instagram has no fixed published quota (only a hard {INSTAGRAM_MAX_FOLLOWING.toLocaleString()} max-following cap). Anti-spam filters track your <strong>rolling 24h volume</strong>, <strong>burst speed</strong>, account age/trust, and combined activity (likes, follows, comments, DMs share one daily budget). {risk.note}
            </p>
            <div className="presetRow">
              {RATE_PRESETS.map((p) => {
                const active = settings.dailyLimit === p.dailyLimit && settings.hourlyLimit === p.hourlyLimit && settings.cooldownSeconds === p.cooldownSeconds;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`preset ${active ? "preset--on" : "ghost"}`}
                    onClick={() => saveSettings({ ...settings, dailyLimit: p.dailyLimit, hourlyLimit: p.hourlyLimit, cooldownSeconds: p.cooldownSeconds, sessionSize: p.sessionSize })}
                  >
                    <strong>{p.label}</strong>
                    <small>{p.hint}</small>
                  </button>
                );
              })}
            </div>
            <div className="settingsGrid">
              <Num label="Rolling 24h cap (new ~30, est. ~100, mature ≤150)" value={settings.dailyLimit} min={1} max={200} onChange={(v) => saveSettings({ ...settings, dailyLimit: v })} />
              <Num label="Hourly cap (safe 8–30, danger >50)" value={settings.hourlyLimit} min={1} max={50} onChange={(v) => saveSettings({ ...settings, hourlyLimit: v })} />
              <Num label="Cooldown between unfollows (seconds)" value={settings.cooldownSeconds} min={0} max={1800} onChange={(v) => saveSettings({ ...settings, cooldownSeconds: v })} />
              <Num label="Session size" value={settings.sessionSize} min={1} max={100} onChange={(v) => saveSettings({ ...settings, sessionSize: v })} />
            </div>
            <div className="row">
              {limits.pauseHours > 0 ? (
                <button className="ghost" onClick={clearActionPause}>Recovery pause active ({limits.pauseHours}h left) · Resume early</button>
              ) : (
                <button className="ghost" onClick={pauseForActionBlock}>Action Blocked / "Try Again Later"? Pause for 48h</button>
              )}
            </div>
            <div className="toggles">
              <div className="themeRow">
                <span>Appearance</span>
                <div className="segmented" role="radiogroup" aria-label="Appearance">
                  {(
                    [
                      { id: "system", label: "System" },
                      { id: "glass-dark", label: "Dark" },
                      { id: "glass-light", label: "Light" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={settings.theme === opt.id}
                      className={settings.theme === opt.id ? "segmented--on" : "ghost"}
                      onClick={() => saveSettings({ ...settings, theme: opt.id })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <Toggle label="Hide whitelisted accounts in lists" on={settings.hideWhitelistedInLists} onChange={(v) => saveSettings({ ...settings, hideWhitelistedInLists: v })} />
              <Toggle label="Auto-queue likely-dead nonfollowers on import (score ≥ 70)" on={settings.autoQueueDeadAccounts} onChange={(v) => saveSettings({ ...settings, autoQueueDeadAccounts: v })} />
              <Toggle label="Ask for confirmation before marking unfollowed" on={settings.confirmBeforeUnfollow} onChange={(v) => saveSettings({ ...settings, confirmBeforeUnfollow: v })} />
            </div>
          </Glass>

          <Glass as="section" className="panel glass--danger">
            <h2>Danger zone</h2>
            <div className="row">
              <button onClick={() => exportBackup()}>Export backup first</button>
              <button className="danger" onClick={wipe}>Delete all local data</button>
            </div>
          </Glass>
        </>
      )}

      <footer className="foot muted">
        UnMeower · everything stays on this device · v2.0
      </footer>
    </main>
  );
}

// Small components

function ThemeIcon({ mode }: { mode: ThemeMode }) {
  if (mode === "glass-light") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }
  if (mode === "glass-dark") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}

function Stat({ label, value, delta, sub }: { label: string; value: number | string; delta?: number; sub?: string }) {
  return (
    <div className="stat glass">
      <strong>{value}</strong>
      <span>{label}</span>
      {typeof delta === "number" && delta !== 0 && <em className={delta > 0 ? "up" : "down"}>{delta > 0 ? `+${delta}` : delta}</em>}
      {sub && <small>{sub}</small>}
    </div>
  );
}

function Mini({ label, value, tone, onClick }: { label: string; value: number; tone?: "accent" | "danger" | "warning"; onClick?: () => void }) {
  return (
    <button className={`mini glass glass--${tone || "default"}`} onClick={onClick}>
      <strong>{value}</strong>
      <span>{label}</span>
    </button>
  );
}

function Num({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="field glass">
      <span>{label}</span>
      <input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || min)))} />
    </label>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <i />
      <span>{label}</span>
    </label>
  );
}

function Empty({ message, action }: { message: string; action?: React.ReactNode }) {
  return (
    <div className="empty glass">
      <p>{message}</p>
      {action}
    </div>
  );
}

function ChangeGroup({ title, accounts, badge, decisions, act, limits }: any) {
  const [open, setOpen] = useState(true);
  if (!accounts.length) return null;
  return (
    <section className="changeGroup">
      <button className="groupHead" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <h2>{title}</h2>
        <span className="pill">{accounts.length}</span>
      </button>
      {open && (
        <div className="list">
          {accounts.map((a: IGAccount) => (
            <AccountCard
              key={a.username}
              account={a}
              decision={decisions[a.username]}
              context="changes"
              badge={badge}
              canUnfollow={limits.ok}
              onWhitelist={() => act.whitelist(a.username)}
              onUnwhitelist={() => act.unwhitelist(a.username)}
              onQueue={() => act.queue(a.username)}
              onDequeue={() => act.dequeue(a.username)}
              onUnfollowed={() => act.unfollowed(a.username)}
              onSkip={() => act.skip(a.username)}
              onChecked={() => act.checked(a.username)}
              onDead={(d: boolean) => act.dead(a.username, d)}
              onNotes={(n: string) => act.notes(a.username, n)}
              onTags={(t: Tag[]) => act.tags(a.username, t)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
