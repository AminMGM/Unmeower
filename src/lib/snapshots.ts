import type { IGAccount, Snapshot, SnapshotDiff } from "./types";
import { compareAccounts } from "./instagramParser";

function diffLists(before: IGAccount[], after: IGAccount[]) {
  const b = new Set(before.map((a) => a.username));
  const a = new Set(after.map((x) => x.username));
  return {
    added: after.filter((x) => !b.has(x.username)),
    removed: before.filter((x) => !a.has(x.username)),
  };
}

export function diffSnapshots(prev: Snapshot | undefined, next: Snapshot): SnapshotDiff {
  if (!prev) {
    return {
      to: next.id,
      newFollowers: [],
      lostFollowers: [],
      newFollowing: [],
      removedFollowing: [],
      newNonfollowers: [],
      resolvedNonfollowers: [],
    };
  }

  const followers = diffLists(prev.followers, next.followers);
  const following = diffLists(prev.following, next.following);
  const prevNon = compareAccounts(prev.followers, prev.following).nonfollowers;
  const nextNon = compareAccounts(next.followers, next.following).nonfollowers;
  const nonDiff = diffLists(prevNon, nextNon);

  return {
    from: prev.id,
    to: next.id,
    newFollowers: followers.added,
    lostFollowers: followers.removed,
    newFollowing: following.added,
    removedFollowing: following.removed,
    newNonfollowers: nonDiff.added,
    resolvedNonfollowers: nonDiff.removed,
  };
}

export function latestTwo(snapshots: Snapshot[]) {
  const sorted = [...snapshots].sort((a, b) => a.importedAt.localeCompare(b.importedAt));
  return { prev: sorted[sorted.length - 2], latest: sorted[sorted.length - 1] };
}

export function summarizeDiff(d: SnapshotDiff) {
  return [
    d.newFollowers.length && `${d.newFollowers.length} new followers`,
    d.lostFollowers.length && `${d.lostFollowers.length} unfollowed you`,
    d.newNonfollowers.length && `${d.newNonfollowers.length} new nonfollowers`,
    d.newFollowing.length && `you followed ${d.newFollowing.length}`,
    d.removedFollowing.length && `you unfollowed ${d.removedFollowing.length}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
