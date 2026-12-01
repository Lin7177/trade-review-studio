import type { PathCohort, StrategyEpisode } from "./types";

function byAbsolutePnl(a: StrategyEpisode, b: StrategyEpisode) {
  return Math.abs(b.netPnl) - Math.abs(a.netPnl) || a.id.localeCompare(b.id);
}

/**
 * Keep the table compact while guaranteeing that every visible cohort has a
 * concrete episode below it. If the number of cohorts grows past the preferred
 * row count, coverage wins and the table grows with it.
 */
export function selectPathExamples(
  cohorts: PathCohort[],
  episodes: StrategyEpisode[],
  preferredRows = 10,
) {
  const visibleKinds = cohorts
    .filter((cohort) => cohort.sampleSize > 0)
    .map((cohort) => cohort.pathKind);

  const representatives = visibleKinds.flatMap((pathKind) => {
    const member = episodes
      .filter((episode) => episode.pathKind === pathKind)
      .sort(byAbsolutePnl)[0];
    return member ? [member] : [];
  });
  const selectedIds = new Set(representatives.map((episode) => episode.id));
  const remaining = episodes
    .filter((episode) => episode.complete && !selectedIds.has(episode.id))
    .sort(byAbsolutePnl);
  const extraCount = Math.max(0, preferredRows - representatives.length);

  return [...representatives, ...remaining.slice(0, extraCount)].sort(byAbsolutePnl);
}
