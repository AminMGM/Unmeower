import { useState } from "react";
import { deadLabel, deadScore } from "../lib/deadScore";
import type { AccountDecision, IGAccount, Tag } from "../lib/types";

const TAGS: Tag[] = ["friend", "family", "brand", "creator", "client", "maybe", "bot", "dead"];

type Props = {
  account: IGAccount;
  decision?: AccountDecision;
  context: "nonfollowers" | "queue" | "fans" | "mutuals" | "whitelist" | "changes" | "dead";
  canUnfollow: boolean;
  focused?: boolean;
  badge?: string;
  onWhitelist: () => void;
  onUnwhitelist: () => void;
  onQueue: () => void;
  onDequeue: () => void;
  onUnfollowed: () => void;
  onSkip: () => void;
  onChecked: () => void;
  onDead: (dead: boolean) => void;
  onNotes: (notes: string) => void;
  onTags: (tags: Tag[]) => void;
};

export function AccountCard(p: Props) {
  const { account, decision, context } = p;
  const [open, setOpen] = useState(false);
  const score = deadScore(account, decision);
  const dead = deadLabel(score);
  const tags = decision?.tags || [];
  const profile = account.href || `https://www.instagram.com/${account.username}/`;
  const since = account.timestamp ? new Date(account.timestamp * 1000).toLocaleDateString() : null;

  const cardState = [
    p.focused && "card--focused",
    decision?.whitelisted && "card--white",
    decision?.status === "queued" && !decision?.whitelisted && "card--queued",
    score >= 70 && "card--dead",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article
      className={`card glass ${cardState}`}
      tabIndex={0}
      aria-label={`@${account.username}`}
    >
      <div className="cardBody">
        <div className="cardHead">
          <h3 title={account.username}>@{account.username}</h3>
          <a href={profile} target="_blank" rel="noreferrer" className="profileLink" title="Open profile on Instagram">
            Profile ↗
          </a>
        </div>

        <p className="meta">
          {since ? `${context === "fans" ? "Followed you" : "Following since"} ${since}` : "No date in export"}
          {decision?.status && decision.status !== "unknown" && ` · ${decision.status}`}
          {decision?.unfollowedAt && ` · unfollowed ${new Date(decision.unfollowedAt).toLocaleDateString()}`}
        </p>

        {(p.badge || decision?.whitelisted || dead || tags.length > 0) && (
          <div className="badgeRow">
            {p.badge && <span className="badge badge--accent">{p.badge}</span>}
            {decision?.whitelisted && <span className="badge badge--accent">Whitelisted</span>}
            {dead && <span className={`badge ${score >= 70 ? "badge--danger" : "badge--warn"}`}>{dead} · {score}</span>}
            {tags.map((t) => (
              <span key={t} className="tag">{t}</span>
            ))}
          </div>
        )}

        {decision?.notes && !open && <p className="notes">{decision.notes}</p>}
      </div>

      {open && (
        <div className="cardDetails">
          <label className="field">
            <span>Notes</span>
            <textarea
              rows={2}
              defaultValue={decision?.notes || ""}
              placeholder="e.g. met at a conference, check again in a month"
              onBlur={(e) => p.onNotes(e.target.value)}
            />
          </label>
          <div className="field">
            <span>Tags</span>
            <div className="tagPicker">
              {TAGS.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`chip ${tags.includes(t) ? "chip--on" : ""}`}
                  onClick={() => p.onTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="actions">
        {context === "queue" ? (
          <>
            <button onClick={p.onUnfollowed} disabled={!p.canUnfollow} title="U">Mark unfollowed</button>
            <button className="ghost" onClick={p.onSkip} title="S">Skip</button>
            <button className="ghost" onClick={p.onDequeue}>Dequeue</button>
          </>
        ) : context === "whitelist" ? (
          <button className="ghost" onClick={p.onUnwhitelist}>Unwhitelist</button>
        ) : (
          <>
            {decision?.status === "queued" ? (
              <button className="ghost" onClick={p.onDequeue}>Queued ✓</button>
            ) : (
              <button onClick={p.onQueue} title="Q" disabled={decision?.whitelisted}>Queue</button>
            )}
            {decision?.whitelisted ? (
              <button className="ghost" onClick={p.onUnwhitelist} title="W">Unwhitelist</button>
            ) : (
              <button className="ghost" onClick={p.onWhitelist} title="W">Whitelist</button>
            )}
            {decision?.status !== "checked" && (
              <button className="ghost" onClick={p.onChecked}>Checked</button>
            )}
          </>
        )}
        <button className={`ghost ${decision?.dead ? "chip--on" : ""}`} onClick={() => p.onDead(!decision?.dead)}>
          {decision?.dead ? "Dead ✓" : "Dead"}
        </button>
        <button className="ghost iconish" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Less" : "Details"}
        </button>
      </div>
    </article>
  );
}
