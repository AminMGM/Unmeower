import { useMemo, useState } from "react";
import "./styles.css";
import {
  compareAccounts,
  parseFollowersJson,
  parseFollowingJson,
  readJsonFile,
} from "./lib/instagramParser";
import {
  clearAllData,
  exportBackup,
  loadAccounts,
  loadDecisions,
  loadSettings,
  saveAccounts,
  saveDecision,
  saveSettings,
} from "./lib/storage";
import { canUnfollowMore, countUnfollowedToday } from "./lib/rateLimit";
import type { AccountDecision, IGAccount, RateLimitSettings } from "./lib/types";

type Tab = "nonfollowers" | "queue" | "whitelist" | "fans" | "mutuals" | "settings";

function App() {
  const [followers, setFollowers] = useState<IGAccount[]>(() => loadAccounts("followers"));
  const [following, setFollowing] = useState<IGAccount[]>(() => loadAccounts("following"));
  const [decisions, setDecisions] = useState<Record<string, AccountDecision>>(() => loadDecisions());
  const [settings, setSettings] = useState<RateLimitSettings>(() => loadSettings());
  const [tab, setTab] = useState<Tab>("nonfollowers");
  const [search, setSearch] = useState("");

  const compared = useMemo(() => compareAccounts(followers, following), [followers, following]);

  const todayCount = countUnfollowedToday(decisions);
  const hasDailyCapacity = canUnfollowMore(decisions, settings.dailyLimit);

  const nonfollowers = compared.nonfollowers.filter((account) => {
    const decision = decisions[account.username];
    return !decision?.whitelisted && decision?.status !== "unfollowed";
  });

  const queue = compared.nonfollowers.filter((account) => {
    const decision = decisions[account.username];
    return decision?.status === "queued" && !decision?.whitelisted;
  });

  const whitelist = Object.values(decisions).filter((decision) => decision.whitelisted);

  const visibleAccounts =
    tab === "nonfollowers"
      ? nonfollowers
      : tab === "queue"
      ? queue
      : tab === "fans"
      ? compared.fans
      : tab === "mutuals"
      ? compared.mutuals
      : [];

  const filteredAccounts = visibleAccounts.filter((account) =>
    account.username.includes(search.toLowerCase().trim())
  );

  async function handleFollowersUpload(file?: File) {
    if (!file) return;

    try {
      const json = await readJsonFile(file);
      const parsed = parseFollowersJson(json);
      setFollowers(parsed);
      saveAccounts("followers", parsed);
    } catch (error: any) {
      alert(error.message || "Could not parse followers file.");
    }
  }

  async function handleFollowingUpload(file?: File) {
    if (!file) return;

    try {
      const json = await readJsonFile(file);
      const parsed = parseFollowingJson(json);
      setFollowing(parsed);
      saveAccounts("following", parsed);
    } catch (error: any) {
      alert(error.message || "Could not parse following file.");
    }
  }

  function updateDecision(username: string, patch: Partial<AccountDecision>) {
    const existing = decisions[username];

    const next: AccountDecision = {
      username,
      status: existing?.status || "unknown",
      whitelisted: existing?.whitelisted || false,
      updatedAt: new Date().toISOString(),
      ...patch,
    };

    saveDecision(next);
    setDecisions(loadDecisions());
  }

  function markUnfollowed(username: string) {
    if (!hasDailyCapacity) {
      alert(`Daily limit reached. You set a limit of ${settings.dailyLimit} unfollows per day.`);
      return;
    }

    updateDecision(username, {
      status: "unfollowed",
      whitelisted: false,
    });
  }

  function saveNewSettings(next: RateLimitSettings) {
    setSettings(next);
    saveSettings(next);
  }

  function resetApp() {
    const ok = confirm("Clear all UnMeower data from this browser?");
    if (!ok) return;

    clearAllData();
    setFollowers([]);
    setFollowing([]);
    setDecisions({});
  }

  return (
    <main className="app">
      <header className="hero">
        <div>
          <p className="eyebrow">Private local Instagram cleanup assistant</p>
          <h1>UnMeower</h1>
          <p>
            Import your Instagram followers and following JSON, find nonfollowers,
            whitelist important accounts, and work through a manual unfollow queue.
          </p>
        </div>

        <div className="stats">
          <Stat label="Followers" value={followers.length} />
          <Stat label="Following" value={following.length} />
          <Stat label="Nonfollowers" value={compared.nonfollowers.length} />
          <Stat label="Unfollowed today" value={`${todayCount}/${settings.dailyLimit}`} />
        </div>
      </header>

      <section className="panel">
        <h2>Import Instagram JSON</h2>
        <div className="uploadGrid">
          <label>
            <span>followers_1.json</span>
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => handleFollowersUpload(e.target.files?.[0])}
            />
          </label>

          <label>
            <span>following.json</span>
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => handleFollowingUpload(e.target.files?.[0])}
            />
          </label>
        </div>

        <p className="hint">
          Your files stay in this browser. No Instagram login. No automatic unfollowing.
        </p>
      </section>

      <nav className="tabs">
        <button className={tab === "nonfollowers" ? "active" : ""} onClick={() => setTab("nonfollowers")}>
          Nonfollowers
        </button>
        <button className={tab === "queue" ? "active" : ""} onClick={() => setTab("queue")}>
          Unfollow queue
        </button>
        <button className={tab === "whitelist" ? "active" : ""} onClick={() => setTab("whitelist")}>
          Whitelist
        </button>
        <button className={tab === "fans" ? "active" : ""} onClick={() => setTab("fans")}>
          Fans
        </button>
        <button className={tab === "mutuals" ? "active" : ""} onClick={() => setTab("mutuals")}>
          Mutuals
        </button>
        <button className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}>
          Settings
        </button>
      </nav>

      {tab !== "settings" && tab !== "whitelist" && (
        <section className="toolbar">
          <input
            placeholder="Search username"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button onClick={exportBackup}>Export backup</button>
        </section>
      )}

      {tab === "settings" && (
        <section className="panel">
          <h2>Rate-limit helper</h2>
          <p>
            This does not guarantee protection from Instagram restrictions. It only helps you pace
            manual actions and avoid doing too much at once.
          </p>

          <div className="settingsGrid">
            <label>
              <span>Daily manual unfollow cap</span>
              <input
                type="number"
                min={1}
                max={100}
                value={settings.dailyLimit}
                onChange={(e) =>
                  saveNewSettings({
                    ...settings,
                    dailyLimit: Number(e.target.value),
                  })
                }
              />
            </label>

            <label>
              <span>Suggested cooldown between unfollows, minutes</span>
              <input
                type="number"
                min={0}
                max={60}
                value={settings.cooldownMinutes}
                onChange={(e) =>
                  saveNewSettings({
                    ...settings,
                    cooldownMinutes: Number(e.target.value),
                  })
                }
              />
            </label>
          </div>

          <div className="dangerZone">
            <button onClick={exportBackup}>Export backup</button>
            <button className="danger" onClick={resetApp}>Clear local data</button>
          </div>
        </section>
      )}

      {tab === "whitelist" && (
        <section className="list">
          {whitelist.length === 0 ? (
            <Empty message="No whitelisted accounts yet." />
          ) : (
            whitelist.map((decision) => (
              <article className="card" key={decision.username}>
                <Avatar username={decision.username} />
                <div className="cardBody">
                  <h3>@{decision.username}</h3>
                  <a
                    href={`https://www.instagram.com/${decision.username}/`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open Instagram profile
                  </a>
                </div>
                <div className="actions">
                  <button
                    onClick={() =>
                      updateDecision(decision.username, {
                        whitelisted: false,
                        status: "unknown",
                      })
                    }
                  >
                    Remove from whitelist
                  </button>
                </div>
              </article>
            ))
          )}
        </section>
      )}

      {tab !== "settings" && tab !== "whitelist" && (
        <section className="list">
          {filteredAccounts.length === 0 ? (
            <Empty message="Nothing to show here yet." />
          ) : (
            filteredAccounts.map((account) => {
              const decision = decisions[account.username];

              return (
                <article className="card" key={account.username}>
                  <Avatar username={account.username} />

                  <div className="cardBody">
                    <h3>@{account.username}</h3>
                    <p>{account.timestamp ? `Since ${new Date(account.timestamp * 1000).toLocaleDateString()}` : "No date in export"}</p>
                    <a href={account.href || `https://www.instagram.com/${account.username}/`} target="_blank" rel="noreferrer">
                      Open Instagram profile
                    </a>
                    {decision?.status && <small>Status: {decision.status}</small>}
                  </div>

                  <div className="actions">
                    <button
                      onClick={() =>
                        updateDecision(account.username, {
                          whitelisted: true,
                          status: "skipped",
                        })
                      }
                    >
                      Whitelist
                    </button>

                    {tab !== "queue" && (
                      <button
                        onClick={() =>
                          updateDecision(account.username, {
                            status: "queued",
                          })
                        }
                      >
                        Add to queue
                      </button>
                    )}

                    {tab === "queue" && (
                      <>
                        <button
                          disabled={!hasDailyCapacity}
                          onClick={() => markUnfollowed(account.username)}
                        >
                          Mark unfollowed
                        </button>

                        <button
                          onClick={() =>
                            updateDecision(account.username, {
                              status: "skipped",
                            })
                          }
                        >
                          Skip
                        </button>
                      </>
                    )}

                    <button
                      onClick={() =>
                        updateDecision(account.username, {
                          status: "checked",
                        })
                      }
                    >
                      Mark checked
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </section>
      )}

      {tab === "queue" && (
        <section className="panel warning">
          <h2>Manual unfollow flow</h2>
          <ol>
            <li>Open the Instagram profile.</li>
            <li>Decide manually if you still want to unfollow.</li>
            <li>Unfollow inside Instagram yourself.</li>
            <li>Return here and click “Mark unfollowed”.</li>
          </ol>
          <p>
            Suggested cooldown: wait {settings.cooldownMinutes} minute
            {settings.cooldownMinutes === 1 ? "" : "s"} between manual unfollows.
          </p>
        </section>
      )}
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function Avatar({ username }: { username: string }) {
  return (
    <div className="avatar" aria-hidden="true">
      {username.slice(0, 2).toUpperCase()}
    </div>
  );
}

function Empty({ message }: { message: string }) {
  return <div className="empty">{message}</div>;
}

export default App;