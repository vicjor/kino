import type { PlayMode, PlayRequest, ProbeInfo, Target } from '../types.js';

export interface Decision {
  mode: PlayMode;
  reason?: string;
  videoCopy: boolean;      // hls only
  audioCopy: boolean;
  segment: 'fmp4' | 'mpegts';
  audioIndex: number;      // absolute stream index
}

const AUDIO_WEB = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const AUDIO_MP4 = new Set(['aac', 'mp3']);

const LANG_ALIAS: Record<string, string> = {
  en: 'eng', english: 'eng', und: '', cze: 'ces', ger: 'deu', fre: 'fra', dut: 'nld', gre: 'ell', rum: 'ron', chi: 'zho',
  // Two-letter tags, as some MP4 and WebM files carry them.
  ja: 'jpn', de: 'deu', fr: 'fra', es: 'spa', it: 'ita', pt: 'por', nl: 'nld', sv: 'swe', da: 'dan', no: 'nor', nb: 'nor', fi: 'fin', pl: 'pol', ru: 'rus', ko: 'kor', zh: 'zho', cs: 'ces',
};
const norm = (l?: string) => { const x = (l || '').toLowerCase(); return LANG_ALIAS[x] ?? x; };
/** A track's language tag as one code per language ("en", "english" and "eng" are eng), empty when it has none. */
export const normLang = norm;
/** Pick the audio stream: explicit choice, else the language picked before for this video or the episode before it
 *  (`keep`), else the first that matches the preferred languages (English first, by tag or by title), else a track
 *  that is not marked as commentary, else the first. */
export function pickAudio(p: ProbeInfo, want?: number, langs: string[] = ['eng'], keep?: string): number {
  if (want != null && p.audio.some((a) => a.index === want)) return want;
  const kept = keep ? p.audio.find((x) => norm(x.lang) === norm(keep)) : undefined;
  if (kept) return kept.index;
  const prefs = [...new Set(['eng', ...langs.map(norm)])];
  for (const l of prefs) {
    const a = p.audio.find((x) => norm(x.lang) === l) || p.audio.find((x) => l === 'eng' && /english|\beng\b/i.test(x.title || ''));
    if (a) return a.index;
  }
  const plain = p.audio.find((x) => !/comment|description|descriptive/i.test(x.title || ''));
  return (plain || p.audio[0])?.index ?? -1;
}

type Caps = NonNullable<PlayRequest['caps']>;
/** `transcode`: the player could not play the direct file or the copied stream (Player fallback), so convert everything. */
type DecideOpts = { forceHls?: boolean; transcode?: boolean; audioIndex?: number; caps?: Caps; hdr?: boolean };

/**
 * Video codecs besides H.264 that a target decodes, so they play as is or copy into HLS: HEVC on iOS always, HEVC, AV1
 * and VP9 in the browser only when the client says so (hls.js copies them into fMP4; caps.vp9 is VP9 in fMP4 through
 * MSE). iOS ignores caps.av1 and caps.vp9: its native HLS is untested with them. The old Chromecast decodes nothing else
 * (a DLNA TV pulls the raw file and never comes here).
 */
function copyableVideo(target: Target, caps: Caps = {}): string[] {
  if (target === 'ios') return ['hevc'];
  if (target === 'browser') return [...(caps.hevc ? ['hevc'] : []), ...(caps.av1 ? ['av1'] : []), ...(caps.vp9 ? ['vp9'] : [])];
  return [];
}

/**
 * Surround AAC the old Chromecast refuses: a 5.1 AAC track fails the load at once (receiver ERROR, every try), stereo
 * plays. So for it, more than two channels means converting the audio to stereo AAC (hls.ts), video copied as it is.
 */
const surroundOnChromecast = (target: Target, a: ProbeInfo['audio'][number] | undefined): boolean => target === 'chromecast' && (a?.channels ?? 2) > 2;

/** What each target plays as is. The old Chromecast: MP4, H.264, AAC or MP3 in stereo, nothing else. */
function directRule(target: Target, extra: string[]): { containers: string[]; video: string[]; audio: Set<string> } {
  if (target === 'browser') return { containers: ['mp4', 'mkv', 'webm'], video: ['h264', 'vp8', 'vp9', ...extra], audio: AUDIO_WEB };
  if (target === 'ios') return { containers: ['mp4'], video: ['h264', ...extra], audio: AUDIO_MP4 };
  return { containers: ['mp4'], video: ['h264'], audio: AUDIO_MP4 };
}

/** The first rule that keeps this file from playing as is, or undefined when none does. */
function directBlocker(p: ProbeInfo, target: Target, a: ProbeInfo['audio'][number] | undefined, extra: string[], opts: DecideOpts): string | undefined {
  if (opts.forceHls) return 'requested';
  if (opts.hdr) return 'HDR needs tone-mapping';
  const r = directRule(target, extra);
  const v = p.video?.codec || 'none'; const ac = a?.codec || 'none';
  if (!r.containers.includes(p.container) || (target === 'browser' && p.container === 'mkv' && opts.caps?.mkv === false)) return `${p.container} container not supported on ${target}`;
  if (!r.video.includes(v)) return `${v} video not supported on ${target}`;
  if (!r.audio.has(ac)) return `${ac} audio not supported on ${target}`;
  if (surroundOnChromecast(target, a)) return `${a?.channels}-channel ${ac} audio not supported on ${target}`;
  if (a && p.audio.indexOf(a) > 0) return 'only the first audio track plays directly';
  return undefined;
}

/** Nothing copied: H.264 and stereo AAC made here, in MPEG-TS. What a Chromecast gets once it could not play a stream. */
export const convertAll = (d: Decision, reason: string): Decision => ({ ...d, mode: 'hls-transcode', reason, videoCopy: false, audioCopy: false, segment: 'mpegts' });

/**
 * The next try for a Chromecast that could not play a stream (receiver ERROR right after the load): 1 converts everything
 * (convertAll), 2 also encodes in software, since the TV refused what the Mac's hardware encoder made (HEVC releases,
 * now and then, every try). 0: nothing safer is left. `sw`: that stream was software encoded; `hw`: the encoder this Mac has.
 */
export function saferStep(d: Decision, sw: boolean, hw: boolean): 0 | 1 | 2 {
  if (d.videoCopy || d.audioCopy) return 1;
  return hw && !sw ? 2 : 0;
}

export function decide(p: ProbeInfo, target: Target, opts: DecideOpts = {}): Decision {
  const v = p.video?.codec || 'none';
  const a = p.audio.find((x) => x.index === opts.audioIndex) || p.audio[0];
  const ac = a?.codec || 'none';
  const audioIndex = a?.index ?? -1;
  const extra = copyableVideo(target, opts.caps);
  const hdr = !!opts.hdr;

  const segment: Decision['segment'] = target === 'chromecast' ? 'mpegts' : 'fmp4';
  if (opts.transcode) return { mode: 'hls-transcode', reason: 'the player could not play it as it is', videoCopy: false, audioCopy: false, segment, audioIndex };

  const reason = directBlocker(p, target, a, extra, opts);
  if (!reason) return { mode: 'direct', videoCopy: true, audioCopy: true, segment: 'fmp4', audioIndex };

  const videoCopy = !hdr && (v === 'h264' || extra.includes(v));
  const audioCopy = ac === 'aac' && !surroundOnChromecast(target, a);
  return { mode: videoCopy ? 'hls-copy' : 'hls-transcode', reason, videoCopy, audioCopy, segment, audioIndex };
}
