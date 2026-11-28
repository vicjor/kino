import type { Source } from './types.js';

/** What played the episode before: its torrent (a season pack holds the next episode too), its binge group and any dub or dual audio. */
export interface PlayedFrom { infoHash?: string; bingeGroup?: string | null; foreignAudio?: Source['foreignAudio'] }

/** A binge group that names no more than a resolution ("addon|1080p"): any release of that size shares it, so it says nothing about the release. */
const vagueGroup = (g: string): boolean => /^(?:[^|]*\|)?(?:\d{3,4}p|[48]k|uhd|fhd|hd|sd|other|unknown)?$/i.test(g.trim());

/**
 * The release to play the next episode from, the same rule in the browser player and on a TV (cast/manager.ts
 * auto-next). A binge keeps one release, so the intro, the subtitles and the quality stay the same: the same pack
 * first, then the same binge group, else the automatic pick. Only a source worth playing (score above 0) is followed,
 * a binge group only when it names more than a resolution, and never into a dub or dual audio the episode before did
 * not have (its default track may not be English, and a TV plays that one). Undefined when nothing is worth playing
 * (no automatic pick either, score.ts pickAuto). No imports: the client uses it.
 */
export function nextSource(sources: Source[], auto: string | undefined, from: PlayedFrom = {}): Source | undefined {
  const ok = (s: Source) => s.score > 0;
  const g = from.bingeGroup && !vagueGroup(from.bingeGroup) ? from.bingeGroup : undefined;
  return (from.infoHash ? sources.find((s) => s.infoHash === from.infoHash && ok(s)) : undefined)
    || (g ? sources.find((s) => s.bingeGroup === g && ok(s) && (!s.foreignAudio || s.foreignAudio === from.foreignAudio)) : undefined)
    || (auto ? sources.find((s) => s.id === auto) : undefined);
}
