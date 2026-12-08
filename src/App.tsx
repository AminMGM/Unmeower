import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Blobatar } from "@blobatar/react";
import { useGaze } from "@blobatar/react/gaze";
import { AccountCard } from "./components/AccountCard";
import { Glass } from "./components/Glass";
import { ToastProvider, useToast } from "./components/Toast";
import {
  addLog,
  clearEverything,
  deleteAccount as deleteAccountDb,
  deleteDecision,
  deleteSnapshot,
  findOrCreateAccount,
  getAccounts,
  getDecisions,
  getLogs,
  getSettings,
  getSnapshots,
  migrateFromLocalStorage,
  putAccount,
  putDecision,
  putSettings,
  putSnapshot,
  renameAccount as renameAccountDb,
  uid,
} from "./lib/db";
import { compareAccounts, dedupe, detectFileKind, parseFollowersJson, parseFollowingJson, parsePersonalInformation, readJsonFile } from "./lib/instagramParser";
import { diffSnapshots, latestTwo, summarizeDiff } from "./lib/snapshots";
import { INSTAGRAM_MAX_FOLLOWING, RATE_PRESETS, limitState, rateLimitRisk, streakDays } from "./lib/rateLimit";
import { deadScore } from "./lib/deadScore";
import { exportBackup, importBackup } from "./lib/backup";
import { useHotkeys, useInstallPrompt, useTicker } from "./lib/hooks";
import type { AccountDecision, AccountProfile, ActionLog, IGAccount, Settings, Snapshot, Tag, ThemeMode } from "./lib/types";
import { DEFAULT_SETTINGS } from "./lib/types";

type Tab = "dashboard" | "nonfollowers" | "notfound" | "whitelist" | "fans" | "mutuals" | "history" | "import" | "settings";
type Sort = "oldest" | "newest" | "az" | "dead";

const TABS: { id: Tab; label: string }[] = [
  { id: "dashboard", label: "Dashboard" },
  { id: "nonfollowers", label: "Nonfollowers" },
  { id: "notfound", label: "Not found" },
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
  const [accounts, setAccounts] = useState<AccountProfile[]>([]);
  const [accountId, setAccountId] = useState("");
  const accountIdRef = useRef("");
  const [importAccount, setImportAccount] = useState("");
  const [newAccount, setNewAccount] = useState("");
  const undoTimer = useRef<number | null>(null);
  const [undo, setUndo] = useState<{ text: string; run: () => Promise<void> } | null>(null);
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
  const [systemLight, setSystemLight] = useState(() => window.matchMedia("(prefers-color-scheme: light)").matches);
  const [introName, setIntroName] = useState("");
  const [introDismissed, setIntroDismissed] = useState(false);
  const currentAccount = accounts.find((a) => a.id === accountId);

  const reload = useCallback(async (preferredId?: string) => {
    const accs = await getAccounts();
    const wanted = preferredId ?? accountIdRef.current;
    const id = accs.some((a) => a.id === wanted) ? wanted : accs[0]?.id ?? "";
    accountIdRef.current = id;
    if (id) localStorage.setItem("unmeower.currentAccount", id);
    const [s, d, st, l] = await Promise.all([
      getSnapshots(id),
      getDecisions(id),
      getSettings(),
      getLogs(id, 300),
    ]);
    setAccounts(accs);
    setAccountId(id);
    setSnapshots(s);
    setDecisions(d);
    setSettings(st);
    setLogs(l);
  }, []);

  useEffect(() => {
    (async () => {
      const migrated = await migrateFromLocalStorage();
      // "System" is only a first-run detector: pick the matching theme once, then it is a real choice.
      const stored = await getSettings();
      if (stored.theme === "system") {
        const theme: ThemeMode = window.matchMedia("(prefers-color-scheme: light)").matches ? "glass-light" : "glass-dark";
        await putSettings({ ...stored, theme });
      }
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

  const notFoundList = useMemo(
    () => Object.values(decisions)
      .filter((d) => d.status === "notfound")
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
      .map((d) => following.find((a) => a.username === d.username) || compared.fans.find((a) => a.username === d.username) || { username: d.username }),
    [decisions, following, compared.fans]
  );

  const baseList = useMemo<IGAccount[]>(() => {
    switch (tab) {
      case "nonfollowers": return nonfollowers;
      case "notfound": return notFoundList;
      case "fans": return compared.fans;
      case "mutuals": return compared.mutuals;
      case "whitelist": return whitelisted.map((d) => following.find((a) => a.username === d.username) || { username: d.username });
      default: return EMPTY_ACCOUNTS;
    }
  }, [tab, nonfollowers, notFoundList, compared.fans, compared.mutuals, whitelisted, following]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    let out = baseList.filter((a) => (!q || a.username.includes(q)) && (!tagFilter || decisions[a.username]?.tags?.includes(tagFilter)));
    if (tab === "notfound") return out;
    switch (sort) {
      case "oldest": out = [...out].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0)); break;
      case "newest": out = [...out].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)); break;
      case "az": out = [...out].sort((a, b) => a.username.localeCompare(b.username)); break;
      case "dead": out = [...out].sort((a, b) => deadScore(b, decisions[b.username]) - deadScore(a, decisions[a.username])); break;
    }
    // Nonfollowers: accounts already marked as gone sink to the bottom.
    if (tab === "nonfollowers") {
      const settled = (a: IGAccount) => decisions[a.username]?.status === "notfound";
      out = [...out.filter((a) => !settled(a)), ...out.filter(settled)];
    }
    return out;
  }, [baseList, search, sort, tagFilter, decisions, tab]);

  const clampedFocusIndex = list.length ? Math.min(focusIndex, list.length - 1) : 0;

  // A card that sinks to the bottom of the list would otherwise drag the page with it.
  // Remember where a neighbouring card sat, then scroll back by however far it moved.
  const scrollAnchor = useRef<{ el: Element; top: number } | null>(null);

  useLayoutEffect(() => {
    const anchor = scrollAnchor.current;
    scrollAnchor.current = null;
    if (!anchor || !anchor.el.isConnected) return;
    const delta = anchor.el.getBoundingClientRect().top - anchor.top;
    if (delta) window.scrollBy({ top: delta, behavior: "instant" as ScrollBehavior });
  }, [decisions]);

  function captureAnchor(exclude: string) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(".list > .card"))) {
      if (el.getAttribute("aria-label") === `@${exclude}`) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= 0) continue;
      scrollAnchor.current = { el, top: rect.top };
      return;
    }
    scrollAnchor.current = null;
  }

  function offerUndo(text: string, run: () => Promise<void>) {
    setUndo({ text, run });
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndo(null), 2000);
  }

  // Mutations
  async function update(username: string, patch: Partial<AccountDecision>, log?: ActionLog["action"]) {
    captureAnchor(username);
    const existing = decisions[username];
    const next: AccountDecision = {
      ...(existing || {
        username,
        accountId: accountIdRef.current,
        status: "unknown",
        whitelisted: false,
      }),
      ...patch,
      username,
      accountId: accountIdRef.current,
      updatedAt: new Date().toISOString(),
    };
    await putDecision(next);
    if (log) await addLog({ accountId: accountIdRef.current, username, action: log });
    setDecisions((d) => ({ ...d, [username]: next }));

    const label =
      log === "unfollowed" ? "Marked unfollowed"
      : log === "notfound" ? "Marked not found"
      : log === "queued" ? "Queued"
      : log === "skipped" ? "Skipped"
      : log === "whitelisted" ? "Whitelisted"
      : log === "dead" ? "Marked dead"
      : patch.status ? `Status: ${patch.status}`
      : "Updated";
    offerUndo(`${label} · @${username}`, async () => {
      if (existing) {
        await putDecision(existing);
        setDecisions((d) => ({ ...d, [username]: existing }));
      } else {
        await deleteDecision(accountIdRef.current, username);
        setDecisions((d) => {
          const copy = { ...d };
          delete copy[username];
          return copy;
        });
      }
    });
  }

  const act = {
    whitelist: (u: string) => update(u, { whitelisted: true, status: "skipped" }, "whitelisted").then(() => toast(`@${u} whitelisted`)),
    unwhitelist: (u: string) => update(u, { whitelisted: false, status: "unknown" }),
    notes: (u: string, notes: string) => update(u, { notes }),
    tags: (u: string, tags: Tag[]) => update(u, { tags }),
    // Recording an unfollow you already did by hand is just a note, so it is not paced by the cooldown/caps.
    markUnfollowed: async (u: string) => {
      if (settings.confirmBeforeUnfollow && !confirm(`Did you unfollow @${u} on Instagram yourself?`)) return;
      await update(u, { status: "unfollowed", unfollowedAt: new Date().toISOString(), whitelisted: false }, "unfollowed");
      toast(`@${u} marked unfollowed`);
      setLogs(await getLogs(accountIdRef.current, 300));
    },
    notfound: async (u: string) => {
      const gone = decisions[u]?.status === "notfound";
      await update(u, { status: gone ? "unknown" : "notfound" }, gone ? undefined : "notfound");
      toast(gone ? `@${u} back in the unchecked list` : `@${u} marked as not found`);
    },
  };

  // Hotkeys
  const focused = list[clampedFocusIndex];
  useHotkeys(
    {
      j: () => setFocusIndex((i) => (list.length ? Math.min(list.length - 1, Math.min(i, list.length - 1) + 1) : 0)),
      k: () => setFocusIndex((i) => Math.max(0, Math.min(i, list.length - 1) - 1)),
      w: () => focused && (decisions[focused.username]?.whitelisted ? act.unwhitelist(focused.username) : act.whitelist(focused.username)),
      u: () => focused && tab !== "whitelist" && act.markUnfollowed(focused.username),
      x: () => focused && tab !== "whitelist" && act.notfound(focused.username),
      o: () => focused && window.open(focused.href || `https://www.instagram.com/${focused.username}/`, "_blank", "noopener"),
    },
    ready && !["settings", "import", "history", "dashboard"].includes(tab)
  );

  // Import
  async function onFile(file?: File) {
    if (!file) return;
    try {
      const json = await readJsonFile(file);
      const owner = parsePersonalInformation(json);
      if (owner) {
        setImportAccount(owner);
        toast(`This export belongs to @${owner}`);
        return;
      }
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
    const ownerName = (importAccount || currentAccount?.username || "").trim();
    if (!ownerName) return toast("Enter the Instagram username this export belongs to.", "err");
    const owner = await findOrCreateAccount(ownerName);
    const snap: Snapshot = {
      id: uid(),
      accountId: owner.id,
      importedAt: new Date().toISOString(),
      followers: pendingFollowers,
      following: pendingFollowing,
    };
    await putSnapshot(snap);
    await addLog({ accountId: owner.id, username: "-", action: "import", meta: `${snap.followers.length} followers, ${snap.following.length} following` });

    setPendingFollowers(null);
    setPendingFollowing(null);
    setImportAccount(owner.username);
    await reload(owner.id);
    const all = await getSnapshots(owner.id);
    const { prev: p2, latest: l2 } = latestTwo(all);
    const d = diffSnapshots(p2, l2);
    const summary = summarizeDiff(d);
    toast(summary ? `Snapshot saved · ${summary}` : "First snapshot saved.");
    setTab("nonfollowers");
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

  async function switchAccount(id: string) {
    setFocusIndex(0);
    setSearch("");
    await reload(id);
  }

  async function addAccount() {
    const username = newAccount.trim();
    if (!username) return toast("Enter a username first.", "err");
    try {
      const account = await findOrCreateAccount(username);
      setNewAccount("");
      setImportAccount(account.username);
      await reload(account.id);
      toast(`Switched to @${account.username}`);
    } catch (e: any) {
      toast(e.message, "err");
    }
  }

  async function renameAccount(id: string, username: string) {
    await renameAccountDb(id, username);
    await reload();
    toast("Account renamed");
  }

  async function removeAccount(id: string) {
    if (!confirm("Delete this account and all of its snapshots, decisions and history?")) return;
    await deleteAccountDb(id);
    await reload();
    toast("Account deleted", "warn");
  }

  async function addAccountPrompt() {
    const username = window.prompt("Instagram username to add");
    if (!username || !username.trim()) return;
    try {
      const account = await findOrCreateAccount(username);
      setImportAccount(account.username);
      await reload(account.id);
      toast(`Switched to @${account.username}`);
    } catch (e: any) {
      toast(e.message, "err");
    }
  }

  async function setAccountAvatar(id: string, file?: File) {
    if (!file) return;
    const account = accounts.find((a) => a.id === id);
    if (!account) return;
    try {
      const avatar = await squareImageDataUrl(file, 128);
      await putAccount({ ...account, avatar });
      await reload(id);
      toast("Profile photo updated");
    } catch (e: any) {
      toast(e.message, "err");
    }
  }

  async function wipe() {
    if (!confirm("Delete ALL UnMeower data on this device? Export a backup first if unsure.")) return;
    await clearEverything();
    setPendingFollowers(null);
    setPendingFollowing(null);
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

  async function submitIntro(event: React.FormEvent) {
    event.preventDefault();
    const username = introName.trim();
    if (!username) return toast("Enter a username first.", "err");
    try {
      const account = await findOrCreateAccount(username);
      setIntroName("");
      setImportAccount(account.username);
      await reload(account.id);
      toast(`Welcome, @${account.username}`);
    } catch (e: any) {
      toast(e.message, "err");
    }
  }

  function cycleTheme(event?: { currentTarget: HTMLElement }) {
    const next: ThemeMode = settings.theme === "glass-light" ? "glass-dark" : "glass-light";
    const root = document.documentElement;
    const apply = () => {
      root.dataset.theme = next;
    };
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const startViewTransition = (document as unknown as {
      startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
    }).startViewTransition;
    if (!startViewTransition || reduceMotion) {
      apply();
    } else {
      // The new theme grows out of the button as a circle.
      const box = event?.currentTarget.getBoundingClientRect();
      const x = box ? box.left + box.width / 2 : window.innerWidth - 40;
      const y = box ? box.top + box.height / 2 : 40;
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      // Freeze the page's own colour transitions, so the only thing in motion is the circle.
      root.classList.add("theme-switching");
      const transition = startViewTransition.call(document, apply);
      transition.ready
        .then(() => {
          root.animate(
            { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            { duration: 520, easing: "ease-in-out", pseudoElement: "::view-transition-new(root)" }
          );
        })
        .catch(() => {});
      transition.finished.finally(() => root.classList.remove("theme-switching"));
    }
    void saveSettings({ ...settings, theme: next });
  }

  if (!ready) return <div className="boot">Loading UnMeower…</div>;

  const hasData = snapshots.length > 0;
  const risk = rateLimitRisk(settings);
  const themeLabel = settings.theme === "system" ? `Auto (${systemLight ? "Light" : "Dark"})` : settings.theme === "glass-light" ? "Light" : "Dark";

  return (
    <main className="app">
      <div className="orbs" aria-hidden="true"><i /><i /><i /></div>

      {accounts.length === 0 && !introDismissed && (
        <div className="intro" role="dialog" aria-modal="true" aria-labelledby="introTitle">
          <form className="introCard glass" onSubmit={submitIntro}>
            <h2 id="introTitle">What's your Instagram username?</h2>
            <p className="muted">It only labels this workspace. Nothing leaves your device, and no Instagram login is involved.</p>
            <input
              autoFocus
              value={introName}
              onChange={(e) => setIntroName(e.target.value)}
              placeholder="your_username"
              aria-label="Instagram username"
            />
            <div className="row">
              <button type="submit" disabled={!introName.trim()}>Start</button>
              <button type="button" className="ghost" onClick={() => setIntroDismissed(true)}>Skip</button>
            </div>
          </form>
        </div>
      )}

      <header className="topbar glass">
        <div className="brand">
          <AccountAvatar account={currentAccount} />
          <div className="brandText">
            <div className="brandLine">
              <strong>UnMeower</strong>
              {accounts.length > 0 && (
                <select
                  className="brandTag"
                  value={accountId}
                  onChange={(e) => switchAccount(e.target.value)}
                  aria-label="Instagram account"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>@{a.username}</option>
                  ))}
                </select>
              )}
              {accounts.length > 0 && (
                <button
                  type="button"
                  className="ghost small accountAdd"
                  onClick={addAccountPrompt}
                  title="Add account"
                  aria-label="Add account"
                >
                  +
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="topbarRight">
          <span className={`pill ${limits.ok ? "pill--ok" : "pill--warn"}`}>
            {limits.pauseHours > 0 ? (
              `Paused ${limits.pauseHours}h`
            ) : (
              <>
                <span className="pillWide">{`${limits.last24h}/${settings.dailyLimit} 24h · ${limits.hour}/${settings.hourlyLimit} 1h${limits.cooldown > 0 ? ` · ${limits.cooldown}s` : ""}`}</span>
                <span className="pillNarrow">{`${limits.last24h}/${settings.dailyLimit} · ${limits.hour}/${settings.hourlyLimit}`}</span>
              </>
            )}
          </span>
          <button
            type="button"
            className="ghost small themeBtn"
            onClick={cycleTheme}
            title={`Switch theme (currently ${themeLabel})`}
            aria-label={`Theme: ${themeLabel}`}
          >
            <ThemeIcon mode={settings.theme === "glass-light" ? "glass-light" : "glass-dark"} />
          </button>
          {install.canInstall && <button className="ghost small" onClick={install.install}>Install app</button>}
        </div>
      </header>

      <nav className="tabs glass" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "active" : ""} onClick={() => { setTab(t.id); setFocusIndex(0); }}>
            {t.label}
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
                <button onClick={() => setTab(hasData ? "nonfollowers" : "import")}>{hasData ? "Review nonfollowers" : "Import your first export"}</button>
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

          <Glass as="section" className="panel panel--keys">
            <h2>Keyboard</h2>
            <div className="keys">
              <div><kbd>J</kbd><span>Next</span></div>
              <div><kbd>K</kbd><span>Previous</span></div>
              <div><kbd>O</kbd><span>Open profile</span></div>
              <div><kbd>W</kbd><span>Whitelist</span></div>
              <div><kbd>U</kbd><span>Mark unfollowed</span></div>
              <div><kbd>X</kbd><span>Not found</span></div>
            </div>
          </Glass>
        </>
      )}

      {["nonfollowers", "notfound", "whitelist", "fans", "mutuals"].includes(tab) && (
        <>
          <Glass as="section" className="toolbar">
            <input placeholder={`Search ${list.length} accounts`} value={search} onChange={(e) => { setSearch(e.target.value); setFocusIndex(0); }} />
            <select value={sort} onChange={(e) => { setSort(e.target.value as Sort); setFocusIndex(0); }} aria-label="Sort">
              <option value="oldest">Oldest followed first</option>
              <option value="newest">Newest followed first</option>
              <option value="dead">Dead score</option>
              <option value="az">A → Z</option>
            </select>
            <select value={tagFilter} onChange={(e) => { setTagFilter(e.target.value as Tag | ""); setFocusIndex(0); }} aria-label="Filter by tag">
              <option value="">All tags</option>
              {(["friend", "family", "brand", "creator", "client", "maybe", "bot", "dead"] as Tag[]).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Glass>

          <section className="list">
            {list.length === 0 ? (
              <Empty message="Nothing here yet." />
            ) : (
              list.map((a, i) => (
                <AccountCard
                  key={a.username}
                  account={a}
                  decision={decisions[a.username]}
                  context={tab as "nonfollowers" | "notfound" | "whitelist" | "fans" | "mutuals"}
                  focused={i === clampedFocusIndex}
                  onWhitelist={() => act.whitelist(a.username)}
                  onUnwhitelist={() => act.unwhitelist(a.username)}
                  onUnfollowed={() => act.markUnfollowed(a.username)}
                  onNotFound={() => act.notfound(a.username)}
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
            <label className="field">
              <span>Instagram account this export belongs to</span>
              <input
                value={importAccount}
                onChange={(e) => setImportAccount(e.target.value)}
                placeholder="your_username"
                autoComplete="off"
                spellCheck={false}
              />
              <small>
                Each account keeps its own snapshots, decisions and history. Drop personal_information.json from the export and this fills itself.
              </small>
            </label>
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
            <p className="hint">Re-export every 1–2 weeks. Each import becomes a snapshot; History keeps the previous ones.</p>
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
                    onClick={() => saveSettings({ ...settings, dailyLimit: p.dailyLimit, hourlyLimit: p.hourlyLimit, cooldownSeconds: p.cooldownSeconds })}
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
              <Toggle label="Ask for confirmation before marking unfollowed" on={settings.confirmBeforeUnfollow} onChange={(v) => saveSettings({ ...settings, confirmBeforeUnfollow: v })} />
            </div>
          </Glass>

          <Glass as="section" className="panel">
            <h2>Accounts</h2>
            <p className="muted">Every account keeps its own snapshots, decisions and history. Switch with the tag next to the app name.</p>
            <div className="historyList">
              {accounts.length === 0 && <p className="muted">No accounts yet. Import an export or add one below.</p>}
              {accounts.map((a) => (
                <div key={a.id} className="historyRow">
                  <input
                    defaultValue={a.username}
                    aria-label={`Username for ${a.username}`}
                    onBlur={(e) => {
                      const next = e.target.value.trim();
                      if (next) void renameAccount(a.id, next);
                    }}
                  />
                  <label className="fileButton ghost small">
                    Photo
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(e) => setAccountAvatar(a.id, e.target.files?.[0])}
                    />
                  </label>
                  <span className="muted">{a.id === accountId ? "current" : ""}</span>
                  <button className="ghost small" onClick={() => removeAccount(a.id)}>Delete</button>
                </div>
              ))}
            </div>
            <div className="row">
              <input
                value={newAccount}
                onChange={(e) => setNewAccount(e.target.value)}
                placeholder="add another @username"
                aria-label="New account username"
              />
              <button className="ghost" onClick={addAccount}>Add account</button>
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

      {undo && (
        <div className="undoBar" role="status">
          <span>{undo.text}</span>
          <button
            className="ghost small"
            onClick={() => {
              const run = undo.run;
              setUndo(null);
              if (undoTimer.current) window.clearTimeout(undoTimer.current);
              void run();
            }}
          >
            Undo
          </button>
        </div>
      )}

      <footer className="foot muted">
        UnMeower · everything stays on this device · v2.0
        <span className="footMade">
          Made with <span className="heart">&lt;3</span> by{" "}
          <a href="https://www.instagram.com/aminmgm/" target="_blank" rel="noreferrer">AminMGM</a>
        </span>
      </footer>
    </main>
  );
}

// Small components

function AccountAvatar({ account }: { account?: AccountProfile }) {
  // Deterministic blobatar from the handle, generated locally; the eyes follow the pointer.
  const { ref } = useGaze({ travel: 3, lookAt: "pointer" });

  if (account?.avatar) return <img className="brandPfp" src={account.avatar} alt="" width={34} height={34} />;
  if (account) {
    return (
      <span className="brandPfp brandPfp--blob">
        <Blobatar ref={ref} name={account.username} size={40} animate="always" title={`@${account.username}`} />
      </span>
    );
  }
  return <img src="/icons/icon-192.png" alt="" width={34} height={34} />;
}

// Square-crops an uploaded image so a profile photo stays small in IndexedDB.
function squareImageDataUrl(file: File, size: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("Canvas is unavailable."));
        return;
      }
      const side = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file is not an image."));
    };
    img.src = url;
  });
}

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


