import { useState, type MouseEvent } from "react";
import { deadLabel, deadScore } from "../lib/deadScore";
import type { AccountDecision, IGAccount, Tag } from "../lib/types";

const TAGS: Tag[] = ["friend", "family", "brand", "creator", "client", "maybe", "bot", "dead"];

type Props = {
  account: IGAccount;
  decision?: AccountDecision;
  context: "nonfollowers" | "notfound" | "fans" | "mutuals" | "whitelist";
  focused?: boolean;
  onWhitelist: () => void;
  onUnwhitelist: () => void;
  onUnfollowed: () => void;
  onNotFound: () => void;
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
  const openProfile = () => window.open(profile, "_blank", "noopener");
  // The whole card opens the profile; its buttons and fields keep their own clicks.
  const onCardClick = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button, a, input, textarea, select")) return;
    openProfile();
  };

  const cardState = [
    p.focused && "card--focused",
    decision?.whitelisted && "card--white",
    score >= 70 && "card--dead",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article
      className={`card glass ${cardState}`}
      tabIndex={0}
      aria-label={`@${account.username}`}
      onClick={onCardClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) openProfile();
      }}
    >
      <div className="cardBody">
        <div className="cardHead">
          <h3 title={account.username}>@{account.username}</h3>
          <button className="profileLink" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Notes and tags">
            {open ? "Less" : "Details"}
          </button>
        </div>

        <p className="meta">
          {since ? `${context === "fans" ? "Followed you" : "Following since"} ${since}` : "No date in export"}
          {decision?.status && decision.status !== "unknown" && ` · ${decision.status === "notfound" ? "not found" : decision.status}`}
          {decision?.unfollowedAt && ` · unfollowed ${new Date(decision.unfollowedAt).toLocaleDateString()}`}
        </p>

        {(decision?.whitelisted || dead || tags.length > 0) && (
          <div className="badgeRow">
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
        {context === "whitelist" ? (
          <button className="ghost" onClick={p.onUnwhitelist}>Unwhitelist</button>
        ) : (
          <>
            <button
              className="ghost btn--red"
              onClick={p.onNotFound}
              title="X"
            >
              {decision?.status === "notfound" ? "Not found ✓" : "Not found"}
            </button>
            {!decision?.whitelisted && (
              <button className="ghost btn--green" onClick={p.onUnfollowed} title="U">
                {decision?.status === "unfollowed" ? "Unfollowed ✓" : "Unfollowed"}
              </button>
            )}
            {decision?.whitelisted ? (
              <button className="ghost btn--white" onClick={p.onUnwhitelist} title="W">Unwhitelist</button>
            ) : (
              <button className="ghost btn--white" onClick={p.onWhitelist} title="W">Whitelist</button>
            )}
          </>
        )}
      </div>
    </article>
  );
}
