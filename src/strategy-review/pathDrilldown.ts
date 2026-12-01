import type { EpisodePathKind, StrategyEpisode } from "./types";

export const PATH_SAMPLE_PAGE_SIZE = 50;

export function pathEpisodePage(
  episodes: StrategyEpisode[],
  pathKind: EpisodePathKind,
  requestedPage: number,
  pageSize = PATH_SAMPLE_PAGE_SIZE,
) {
  const members = episodes
    .filter((episode) => episode.pathKind === pathKind)
    .sort((a, b) => b.date.localeCompare(a.date) || Math.abs(b.netPnl) - Math.abs(a.netPnl) || a.id.localeCompare(b.id));
  const pageCount = Math.max(1, Math.ceil(members.length / pageSize));
  const page = Math.min(Math.max(1, requestedPage), pageCount);
  const offset = (page - 1) * pageSize;
  return {
    items: members.slice(offset, offset + pageSize),
    page,
    pageCount,
    total: members.length,
    start: members.length ? offset + 1 : 0,
    end: Math.min(offset + pageSize, members.length),
  };
}
