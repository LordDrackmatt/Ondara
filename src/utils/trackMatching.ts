/**
 * Shared isomorphic normalization, query expansion, version detection,
 * identifier matching (ISRC / MBID / album / duration), and strict candidate scoring
 * used across native Android resolution, web catalog search, and server resolution.
 */

export type VersionKind =
  | 'studio'
  | 'remaster'
  | 'live'
  | 'remix'
  | 'acoustic'
  | 'instrumental'
  | 'cover'
  | 'demo';

export interface VersionFlags {
  isLive: boolean;
  isRemix: boolean;
  isAcoustic: boolean;
  isInstrumental: boolean;
  isCover: boolean;
  isDemo: boolean;
  isRemaster: boolean;
  kind: VersionKind;
}

export interface TrackMatchRequest {
  artist: string;
  title: string;
  albumTitle?: string;
  durationSec?: number;
  allowLive?: boolean;
  isrc?: string;
  mbid?: string;
  alternateArtists?: string[];
}

export interface TrackMatchCandidate {
  title: string;
  uploader?: string;
  publisherArtist?: string;
  albumTitle?: string;
  labelName?: string;
  tagList?: string;
  durationSec: number;
  isrc?: string;
  mbid?: string;
  verified?: boolean;
  extraBonus?: number;
}

export interface TrackMatchEvaluation {
  accepted: boolean;
  score: number;
  confidence: 'exact' | 'high' | 'medium' | 'rejected';
  artistScore: number;
  titleScore: number;
  isExactArtist: boolean;
  isExactTitle: boolean;
  isIsrcMatch: boolean;
  isAlt: boolean;
  isCoverOrInst: boolean;
  isLive: boolean;
  reason?: string;
}

const SPECIAL_CHAR_MAP: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ł: 'l',
  þ: 'th',
  ð: 'd',
};

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'feat', 'ft', 'featuring',
  'of', 'in', 'on', 'to', 'at', 'by', 'is', 'it', 'be', 'as', 'or', 'an',
  'del', 'las', 'los', 'una', 'uno', 'con', 'por', 'para', 'de', 'la', 'el',
]);

export const LIVE_VERSION_RE =
  /(?:^|[^a-z])live(?:$|[^a-z]|(?=\d{2,4}\b))|\b(en\s+vivo|en\s+directo|al\s+vivo|ao\s+vivo|in\s+concert|concert|concierto|unplugged|dvd|tiny\s+desk|soundcheck|gira|world\s+tour|live\s+tour|tour\s+(?:19|20)\d{2}|dead\s+to\s+the\s+world|bootleg|direto|directo|festival|wembley|madison\s+square\s+garden|ozzfest|rock\s+am\s+ring|rock\s+im\s+park|download\s+festival|reading\s+festival|leeds\s+festival|sonisphere|summer\s+sonic|fuji\s+rock|sziget|resurrection\s+fest|primavera\s+sound|wacken|woodstock|glastonbury|pinkpop|lollapalooza|coachella|bizarre\s+festival|hellfest|graspop|rock\s+in\s+rio|rockpalast|monsters\s+of\s+rock|donington|hammersmith|brixton\s+academy|budokan|soundboard|bbc\s+session|peel\s+session|mtv\s+(?:unplugged|awards|vma|europe|music)|on\s+mtv|at\s+mtv|tv\s+performance|on\s+stage|performed\s+live|audience\s+recording|camrip)\b|\b(?:london|paris|berlin|munich|germany|tokyo|new\s+york|los\s+angeles|chicago|boston|detroit|sydney|madrid|barcelona|buenos\s+aires|mexico\s+city|sao\s+paulo|toronto|montreal|amsterdam|milan|rome|vienna|zurich|stockholm|oslo|copenhagen|prague|warsaw|dublin|glasgow|manchester)\s+(?:19|20)\d{2}\b/i;

export const EXPLICIT_LIVE_REQUEST_RE =
  /(\(|\[|[-–—]\s*)(?:live(?:\s|\d|$|\)|\])|en\s+vivo|en\s+directo|al\s+vivo|ao\s+vivo|in\s+concert|concierto|unplugged|dvd|tiny\s+desk|live\s+at|live\s+in|live\s+from)\b|\b(en\s+vivo|en\s+directo|in\s+concert|live\s+at|live\s+in|live\s+from|unplugged|tiny\s+desk)\b/i;

export const REMIX_VERSION_RE =
  /\b(remix|rmx|mashup|mushup|re-?stylized|bootleg|flip|rework|re-?edit|fan\s+edit|club\s+edit|extended\s+mix|dub\s+mix|vip\s+mix|remake|tecnomelody|techno|hardstyle|speed\s*garage|breakbeat|house\s+tribal|rumbaton|orchestral|improvisation|slowed|reverb|sped\s*up|nightcore|8d|chipmunk|megamix|non\s*stop|mixtape|dj\s+set)\b|\b(?<!radio\s)(?<!single\s)(?<!album\s)(?<!clean\s)(?<!explicit\s)(?<!video\s)edit\b/i;

export const ACOUSTIC_VERSION_RE =
  /\b(acoustic|ac[uú]stico|ac[uú]stica|piano\s+version|stripped|unplugged)\b/i;

export const DEMO_VERSION_RE =
  /\b(demo|rehearsal|ensayo|snippet|snip|preview|teaser|rough\s+mix|work\s+in\s+progress)\b/i;

export const REMASTER_VERSION_RE =
  /\b(remaster(?:ed|izado|izada)?|anniversary(?:\s+edition)?|deluxe(?:\s+edition)?|expanded(?:\s+edition)?|(?:19|20)\d{2}\s+mix|re-?recorded)\b/i;

export const COVER_OR_INST_RE =
  /\b(karaoke|instrumental|instrumentals|instrumentalstv|backing\s+track|minus\s+one|sin\s+voz|acapella|a\s+cappella|drum\s+cover|guitar\s+cover|bass\s+cover|vocal\s+cover|piano\s+cover|acoustic\s+cover|synth\s+cover|cover\s+by|\bcover\b|tribute|parody|8[\s-]?bit|chiptune|midi|stems?|play\s*along|gachi)\b/i;

export const ALT_VERSION_RE =
  /(?:^|[^a-z])live(?:$|[^a-z]|(?=\d{2,4}\b))|\b(remix|rmx|mashup|mushup|re-?stylized|bootleg|flip|rework|re-?edit|remake|tecnomelody|techno|hardstyle|speed\s*garage|breakbeat|house\s+tribal|rumbaton|orchestral|improvisation|play\s*along|gachi|slowed|reverb|sped\s*up|nightcore|8d|bass\s*boosted|earrape|chipmunk|8[\s-]?bit|chiptune|midi|karaoke|instrumental|instrumentals|inst|minus\s+one|sin\s+voz|backing\s+track|acapella|a\s+cappella|cover|drum\s+cover|guitar\s+cover|bass\s+cover|vocal\s+cover|piano\s+cover|tribute|parody|acoustic|ac[uú]stico|piano\s+version|en\s+vivo|en\s+directo|concert|demo|rehearsal|ensayo|snippet|snip|preview|teaser|intro|outro|dj\s+set|interpretation|48k|64k|full\s+album|album\s+completo|disco\s+completo|megamix|non\s*stop|mixtape)\b/i;

export const SPOKEN_OR_NON_MUSIC_RE =
  /\b(podcast|podcasts|episode|episodio|ep\s*\.?\s*\d{2,}|talk\s+show|radio\s+show|interview|entrevista|charla|debate|commentary|comentario|reaction|reacci[oó]n|reacts\s+to|first\s+listen|review|rese[nñ]a|unboxing|documentary|documental|audiobook|audiolibro|dramatic\s+reading|lecture|conferencia|sermon|discurso|speech|keynote|press\s+conference|rueda\s+de\s+prensa|official\s+address|minister\s+of\s+state|mon[oó]logo|stand\s*up|noticia|noticias|breaking\s+news|news\s+update|daily\s+news|tutorial|lesson|lecci[oó]n|how\s+to\s+play|guitar\s+tab|drum\s+tab|bass\s+tab|guitar\s+demo|amp\s+demo|tone\s+test|gear\s+demo|playthrough|gameplay|walkthrough|full\s+album|album\s+completo|disco\s+completo|phone\s+recording|audience\s+recording|camrip|earrape|ear\s+rape|bass\s*boost(?:ed)?|bass\s*busted|bassboosted|chipmunk|shitpost|meme\s+version|but\s+it\s*s)\b/i;

export const UPLOADER_BLOCKED_RE =
  /\b(podcast|podcasts|audiobook|audiolibro|breaking\s+news|news\s+update|daily\s+news|talk\s+show|unboxing)\b/i;

/**
 * Common normalization handling diacritics, special characters, case, quotes, dashes,
 * collaborations, and whitespace consistently across all matching layers.
 */
export function normalizeTrackText(input: string): string {
  if (!input) return '';
  let out = input.toLowerCase();
  out = out.replace(/[ßæœøđłþð]/g, (ch) => SPECIAL_CHAR_MAP[ch] ?? ch);
  out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  out = out
    .replace(/['’`´]/g, '')
    .replace(/\b(?:feat\.?|ft\.?|featuring)\b/g, ' ')
    .replace(/[&+]/g, ' ')
    .replace(/[-–—_/\\|:;,.!?()[\]{}"«»“”*#@~^]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

export function normalizeIsrc(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(cleaned) ? cleaned : '';
}

export function stripVersionTags(title: string): string {
  if (!title) return '';
  return title
    .replace(
      /\((?:remaster(?:ed|izado|izada)?|bonus\s+track|album\s+version|radio\s+edit|single\s+version|explicit|clean|deluxe(?:\s+edition)?|expanded(?:\s+edition)?|edici[oó]n[^)]*|versi[oó]n[^)]*|version|bso|soundtrack|original\s+mix|anniversary[^)]*|mono|stereo|(?:19|20)\d{2}|feat\.?[^)]*|ft\.?[^)]*|featuring[^)]*|with\s+[^)]*|official\s+(?:audio|video|music\s+video|lyric\s+video)|audio\s+oficial|video\s+oficial|hq|hd|lyrics?|letra)[^)]*\)/gi,
      ' '
    )
    .replace(
      /\[(?:remaster(?:ed|izado|izada)?|bonus\s+track|album\s+version|explicit|clean|deluxe|bso|soundtrack|(?:19|20)\d{2}|feat\.?[^\]]*|ft\.?[^\]]*|official\s+(?:audio|video|music\s+video)|audio\s+oficial|video\s+oficial|hq|hd|lyrics?|letra)[^\]]*\]/gi,
      ' '
    )
    .replace(
      /\s+[-–—]\s+(?:remaster(?:ed|izado|izada)?|single\s+version|album\s+version|radio\s+edit|bso.*|soundtrack.*|versi[oó]n.*|edici[oó]n.*|mono|stereo|official\s+(?:audio|video).*|audio\s+oficial.*|lyrics?.*).*$/i,
      ''
    )
    .replace(/\s+\b(?:feat\.?|ft\.?|featuring)\s+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectVersionFlags(title: string, extraMeta = ''): VersionFlags {
  const full = `${title} ${extraMeta}`;
  const isCover = COVER_OR_INST_RE.test(title) && /\b(cover|tribute|parody|karaoke)\b/i.test(title);
  const isInstrumental = /\b(instrumental|instrumentals|instrumentalstv|backing\s+track|minus\s+one|sin\s+voz|karaoke|midi|stems?)\b/i.test(title);
  const isLive = LIVE_VERSION_RE.test(full);
  const isRemix = REMIX_VERSION_RE.test(title);
  const isAcoustic = ACOUSTIC_VERSION_RE.test(title);
  const isDemo = DEMO_VERSION_RE.test(title);
  const isRemaster = REMASTER_VERSION_RE.test(full);

  let kind: VersionKind = 'studio';
  if (isCover) kind = 'cover';
  else if (isInstrumental) kind = 'instrumental';
  else if (isRemix) kind = 'remix';
  else if (isLive) kind = 'live';
  else if (isAcoustic) kind = 'acoustic';
  else if (isDemo) kind = 'demo';
  else if (isRemaster) kind = 'remaster';

  return { isLive, isRemix, isAcoustic, isInstrumental, isCover, isDemo, isRemaster, kind };
}

export function hasWholeToken(normHaystack: string, token: string): boolean {
  if (!normHaystack || !token) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(normHaystack);
}

export function hasWholePhrase(normHaystack: string, normPhrase: string): boolean {
  if (!normHaystack || !normPhrase) return false;
  if (normHaystack === normPhrase) return true;
  const escaped = normPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(normHaystack);
}

export function significantMatchTokens(input: string): string[] {
  const all = normalizeTrackText(input).split(' ').filter((w) => w.length >= 2);
  const filtered = all.filter((w) => !STOPWORDS.has(w));
  return filtered.length > 0 ? filtered : all;
}

/**
 * Splits multi-artist / collaboration strings (feat., ft., with, &, x, commas, slashes)
 * into clean individual artist names, keeping primary artist first.
 */
export function splitArtistNames(raw: string): string[] {
  if (!raw) return [];
  const parts = raw
    .split(/\s*(?:,|;|\/|&|\+|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bwith\b|\bvs\.?\b|\bx\b)\s*/i)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 1);
  return Array.from(new Set(parts));
}

export function getPrimaryArtist(raw: string): string {
  const parts = splitArtistNames(raw);
  return parts[0] || raw.trim();
}

export function getArtistVariants(raw: string, extraAliases?: string[]): string[] {
  const out = new Set<string>();
  const add = (val: string) => {
    const t = val.replace(/\s+/g, ' ').trim();
    if (t.length >= 1) out.add(t);
    const noThe = t.replace(/^the\s+/i, '').trim();
    if (noThe.length >= 2 && noThe !== t) out.add(noThe);
  };
  add(raw);
  for (const part of splitArtistNames(raw)) add(part);
  if (extraAliases) {
    for (const alias of extraAliases) add(alias);
  }
  return Array.from(out);
}

export function getNormalizedArtistVariants(raw: string, extraAliases?: string[]): string[] {
  const seen = new Set<string>();
  for (const v of getArtistVariants(raw, extraAliases)) {
    const n = normalizeTrackText(v);
    if (n) seen.add(n);
  }
  return Array.from(seen);
}

/**
 * Parses candidate titles formatted as "Artist - Title" (or ":" separator)
 * so homonymous songs by a DIFFERENT artist can be detected reliably.
 */
export function parseCandidateArtistTitle(
  candTitle: string
): { parsedArtist: string; parsedTitle: string } | null {
  if (!candTitle) return null;
  const cleaned = candTitle
    .replace(/\s*\((?:official|audio|video|lyrics?|hd|hq|remaster)[^)]*\)\s*$/i, '')
    .trim();
  const dashMatch = cleaned.match(/^([^-–—]{2,48}?)\s+[-–—]\s+(.{2,})$/);
  if (dashMatch) {
    return {
      parsedArtist: dashMatch[1].trim(),
      parsedTitle: dashMatch[2].trim(),
    };
  }
  const colonMatch = cleaned.match(/^([^:]{2,40}):\s+(.{2,})$/);
  if (colonMatch && !/\b(?:pt|part|vol|ep)\.?$/i.test(colonMatch[1].trim())) {
    return {
      parsedArtist: colonMatch[1].trim(),
      parsedTitle: colonMatch[2].trim(),
    };
  }
  return null;
}

/**
 * Builds deduplicated search queries:
 *  - Exact artist + title
 *  - ASCII / accent-stripped artist + title (when different)
 *  - Alternate artist name (e.g. without "The" or collab partner) + title
 *  - Simplified cleaned title-only retry query
 */
export function buildExpandedSearchQueries(
  artist: string,
  title: string,
  alternateArtists?: string[]
): { primary: string[]; retry: string[] } {
  const clean = stripVersionTags(title) || title.trim();
  const primaryArtist = getPrimaryArtist(artist);
  const rawArtist = artist.trim();
  const primarySet = new Set<string>();
  const retrySet = new Set<string>();

  const add = (set: Set<string>, q: string) => {
    const t = q.replace(/\s+/g, ' ').trim();
    if (t.length >= 2) set.add(t);
  };

  add(primarySet, `${primaryArtist} ${clean}`);
  const asciiQ = normalizeTrackText(`${primaryArtist} ${clean}`);
  if (asciiQ && asciiQ !== `${primaryArtist} ${clean}`.toLowerCase()) {
    add(primarySet, asciiQ);
  }
  if (rawArtist && rawArtist.toLowerCase() !== primaryArtist.toLowerCase()) {
    add(retrySet, `${rawArtist} ${clean}`);
  }
  for (const alt of getArtistVariants(artist, alternateArtists).slice(1, 3)) {
    add(retrySet, `${alt} ${clean}`);
  }
  const noThe = primaryArtist.replace(/^the\s+/i, '').trim();
  if (noThe && noThe.toLowerCase() !== primaryArtist.toLowerCase()) {
    add(retrySet, `${noThe} ${clean}`);
  }
  if (clean.length >= 3) {
    add(retrySet, `${clean} ${primaryArtist} audio`);
  }

  // Ensure retry doesn't duplicate primary
  for (const p of primarySet) retrySet.delete(p);

  return {
    primary: Array.from(primarySet).slice(0, 2),
    retry: Array.from(retrySet).slice(0, 2),
  };
}

export function isCandidateCoverOrInstClean(candTitle: string, cleanedRequested: string): boolean {
  const reqNorm = normalizeTrackText(cleanedRequested);
  let remainder = normalizeTrackText(candTitle);
  if (reqNorm && remainder.includes(reqNorm)) {
    remainder = remainder.replace(reqNorm, ' ');
  }
  return COVER_OR_INST_RE.test(remainder);
}

export function isCandidateSpokenOrNonMusicClean(
  candTitle: string,
  cleanedRequested: string,
  extraMeta = ''
): boolean {
  const reqNorm = normalizeTrackText(cleanedRequested);
  let remainder = normalizeTrackText(candTitle);
  if (reqNorm && remainder.includes(reqNorm)) {
    remainder = remainder.replace(reqNorm, ' ');
  }
  if (SPOKEN_OR_NON_MUSIC_RE.test(remainder)) return true;
  if (extraMeta && UPLOADER_BLOCKED_RE.test(normalizeTrackText(extraMeta))) return true;
  return false;
}

export function isCandidateLiveClean(
  candTitle: string,
  cleanedRequested: string,
  extraMeta = ''
): boolean {
  const reqNorm = normalizeTrackText(cleanedRequested);
  let remainder = normalizeTrackText(candTitle);
  if (reqNorm && remainder.includes(reqNorm)) {
    remainder = remainder.replace(reqNorm, ' ');
  }
  if (LIVE_VERSION_RE.test(remainder)) return true;
  if (extraMeta && LIVE_VERSION_RE.test(normalizeTrackText(extraMeta))) return true;
  return false;
}

export function isDurationWithinBounds(dur: number, targetDur: number): boolean {
  if (!Number.isFinite(dur) || dur < 55) return false;
  if (targetDur > 55) {
    if (dur < targetDur * 0.58) return false;
    const maxDur = Math.max(targetDur * 1.45, targetDur + 90);
    if (dur > maxDur) return false;
    return true;
  }
  return dur <= 780;
}

/**
 * Evaluates a candidate strictly using full normalized artist/title matching,
 * homonym/wrong-artist detection, version matching, duration closeness, and ISRC/album IDs.
 */
export function scoreTrackCandidate(
  req: TrackMatchRequest,
  cand: TrackMatchCandidate,
  opts?: { minScore?: number }
): TrackMatchEvaluation {
  const reject = (reason: string): TrackMatchEvaluation => ({
    accepted: false,
    score: -999,
    confidence: 'rejected',
    artistScore: 0,
    titleScore: 0,
    isExactArtist: false,
    isExactTitle: false,
    isIsrcMatch: false,
    isAlt: false,
    isCoverOrInst: false,
    isLive: false,
    reason,
  });

  const targetDur = req.durationSec && req.durationSec > 55 ? Math.round(req.durationSec) : 0;
  const dur = Math.round(Number(cand.durationSec) || 0);
  if (!isDurationWithinBounds(dur, targetDur)) return reject('duration_out_of_bounds');

  const cleanedReqTitle = stripVersionTags(req.title) || req.title.trim();
  const reqTitleNorm = normalizeTrackText(cleanedReqTitle);
  const reqTitleToks = significantMatchTokens(cleanedReqTitle);
  const reqArtistVariants = getNormalizedArtistVariants(req.artist, req.alternateArtists);
  const primaryArtistNorm = reqArtistVariants[0] || normalizeTrackText(req.artist);
  const reqArtistToks = significantMatchTokens(getPrimaryArtist(req.artist));

  const requestedIsLive = Boolean(req.allowLive || EXPLICIT_LIVE_REQUEST_RE.test(req.title));
  const reqVersion = detectVersionFlags(req.title, req.albumTitle);
  const requestedIsAlt =
    reqVersion.isRemix || reqVersion.isAcoustic || reqVersion.isInstrumental || reqVersion.isCover || reqVersion.isDemo;

  // Reject live recordings / live albums unless explicitly requested
  if (
    !requestedIsLive &&
    isCandidateLiveClean(cand.title, cleanedReqTitle, `${cand.albumTitle || ''} ${cand.tagList || ''}`)
  ) {
    return reject('live_version');
  }
  // Reject spoken word, podcasts, reactions, tabs, unboxings, full albums
  if (
    isCandidateSpokenOrNonMusicClean(
      cand.title,
      cleanedReqTitle,
      `${cand.uploader || ''} ${cand.albumTitle || ''} ${cand.labelName || ''}`
    )
  ) {
    return reject('spoken_or_non_music');
  }

  // Identifier matching (Step 6): ISRC & MBID
  const reqIsrc = normalizeIsrc(req.isrc);
  const candIsrc = normalizeIsrc(cand.isrc);
  const isIsrcMatch = Boolean(reqIsrc && candIsrc && reqIsrc === candIsrc);
  const isIsrcConflict = Boolean(reqIsrc && candIsrc && reqIsrc !== candIsrc);
  const isMbidMatch = Boolean(req.mbid && cand.mbid && req.mbid.toLowerCase() === cand.mbid.toLowerCase());

  // Parse "Artist - Title" from candidate title when present (homonym detection)
  const parsed = parseCandidateArtistTitle(cand.title);
  const candRawTitleNorm = normalizeTrackText(cand.title);
  const candStrippedTitle = stripVersionTags(parsed ? parsed.parsedTitle : cand.title) || cand.title;
  const candTitleNorm = normalizeTrackText(candStrippedTitle);
  const parsedArtistNorm = parsed ? normalizeTrackText(parsed.parsedArtist) : '';

  const ownerMetaNorm = normalizeTrackText(
    `${cand.uploader || ''} ${cand.publisherArtist || ''} ${cand.albumTitle || ''} ${cand.labelName || ''}`
  );
  const pubArtistNorm = normalizeTrackText(cand.publisherArtist || '');
  const fullIdentityNorm = `${ownerMetaNorm} ${candRawTitleNorm}`.trim();

  // --- Structured publisher_metadata.artist mismatch guard ---
  if (reqArtistVariants.length > 0 && pubArtistNorm) {
    const pubMatchesAnyVariant = reqArtistVariants.some(
      (v) => pubArtistNorm === v || hasWholePhrase(pubArtistNorm, v)
    );
    const pubHasAnyToken = reqArtistToks.some((t) => hasWholeToken(pubArtistNorm, t));
    if (!pubMatchesAnyVariant && !pubHasAnyToken && !isIsrcMatch && !isMbidMatch) {
      return reject('publisher_artist_mismatch');
    }
  }

  // --- Exact & token title scoring ---
  let titleHits = 0;
  for (const tok of reqTitleToks) {
    if (tok.length <= 3 ? hasWholeToken(candRawTitleNorm, tok) : candRawTitleNorm.includes(tok)) {
      titleHits += 1;
    }
  }
  const titleRatio = reqTitleToks.length > 0 ? titleHits / reqTitleToks.length : 1;
  if (reqTitleToks.length > 0 && titleRatio < 0.7) {
    return reject('title_mismatch');
  }

  const isExactTitleRaw = Boolean(
    reqTitleNorm &&
      (candTitleNorm === reqTitleNorm ||
        candRawTitleNorm === reqTitleNorm ||
        hasWholePhrase(candTitleNorm, reqTitleNorm) ||
        hasWholePhrase(candRawTitleNorm, reqTitleNorm))
  );

  // Compute title remainder with artist name stripped so "Biohazard - Authority" has 0 extra words
  // while "B3coz I think of u in a way u won't believe" clearly shows 8 unrelated words!
  let candTitleWithoutArtist = candTitleNorm;
  for (const v of reqArtistVariants) {
    if (v && hasWholePhrase(candTitleWithoutArtist, v)) {
      candTitleWithoutArtist = candTitleWithoutArtist
        .replace(new RegExp(`(?:^|\\s)${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s)`, 'g'), ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }
  const candWords = candTitleWithoutArtist ? candTitleWithoutArtist.split(' ').filter(Boolean) : [];
  const reqWords = reqTitleNorm ? reqTitleNorm.split(' ').filter(Boolean) : [];
  const extraTitleWords = Math.max(0, candWords.length - reqWords.length);

  // Reject short titles (<= 2 words, 1 significant token) buried inside a completely different long song title
  if (
    !isIsrcMatch &&
    !isMbidMatch &&
    reqTitleToks.length <= 1 &&
    extraTitleWords >= 3 &&
    candTitleWithoutArtist !== reqTitleNorm
  ) {
    return reject('title_embedded_in_different_song');
  }

  // Reject titles stuffed with far more words than the requested song (even for longer titles)
  if (
    !isIsrcMatch &&
    !isMbidMatch &&
    reqWords.length > 0 &&
    extraTitleWords >= 5 &&
    candWords.length > reqWords.length * 2.5
  ) {
    return reject('title_too_noisy');
  }

  // Treat as exact title ONLY when there aren't many unrelated extra words wrapped around it
  const isExactTitle = Boolean(
    isExactTitleRaw &&
      (candTitleWithoutArtist === reqTitleNorm ||
        extraTitleWords <= 2)
  );

  let titleScore = titleRatio * 55;
  if ((candTitleNorm === reqTitleNorm || candTitleWithoutArtist === reqTitleNorm) && reqTitleNorm) {
    titleScore += 35; // perfect normalized title equality
  } else if (isExactTitle) {
    titleScore += 22; // exact full phrase with minimal extra qualifier
  } else if (isExactTitleRaw) {
    titleScore += 4;
  }
  // Penalize noisy titles stuffed with extra unrelated words
  if (extraTitleWords >= 3) {
    titleScore -= Math.min(35, extraTitleWords * 6);
  }

  // --- Exact & token artist scoring + Homonym detection ---
  let ownerFullArtistMatch = false;
  let titleFullArtistMatch = false;
  let ownerTokenHits = 0;
  let identityTokenHits = 0;

  if (reqArtistVariants.length > 0) {
    ownerFullArtistMatch = reqArtistVariants.some(
      (v) =>
        (pubArtistNorm && (pubArtistNorm === v || hasWholePhrase(pubArtistNorm, v))) ||
        hasWholePhrase(ownerMetaNorm, v)
    );
    titleFullArtistMatch = reqArtistVariants.some(
      (v) =>
        (parsedArtistNorm && (parsedArtistNorm === v || hasWholePhrase(parsedArtistNorm, v))) ||
        hasWholePhrase(candRawTitleNorm, v)
    );
    for (const tok of reqArtistToks) {
      if (hasWholeToken(ownerMetaNorm, tok)) ownerTokenHits += 1;
      if (hasWholeToken(fullIdentityNorm, tok)) identityTokenHits += 1;
    }
  }

  const isExactArtist = Boolean(
    reqArtistVariants.length === 0 ||
      ownerFullArtistMatch ||
      (parsedArtistNorm && reqArtistVariants.some((v) => parsedArtistNorm === v || hasWholePhrase(parsedArtistNorm, v)))
  );

  const artistRatio = reqArtistToks.length > 0 ? identityTokenHits / reqArtistToks.length : 1;

  // Reject homonyms: candidate has explicit "OtherArtist - SameTitle" prefix with no match to requested artist
  if (
    reqArtistVariants.length > 0 &&
    parsed &&
    parsedArtistNorm &&
    !ownerFullArtistMatch &&
    !titleFullArtistMatch &&
    !isIsrcMatch &&
    !isMbidMatch
  ) {
    const parsedArtistMatchesTitle =
      reqTitleNorm && hasWholePhrase(parsedArtistNorm, reqTitleNorm);
    const parsedHasAnyArtistTok = reqArtistToks.some((t) => hasWholeToken(parsedArtistNorm, t));
    if (!parsedArtistMatchesTitle && !parsedHasAnyArtistTok) {
      return reject('homonym_different_artist');
    }
  }

  if (reqArtistToks.length > 0 && identityTokenHits === 0 && !isIsrcMatch && !isMbidMatch) {
    return reject('artist_missing');
  }

  // If uploader/publisher does not mention the artist, require VERY strong artist+title match in title itself
  if (reqArtistToks.length > 0 && ownerTokenHits === 0 && !isIsrcMatch && !isMbidMatch) {
    if (!isExactTitle || titleRatio < 0.9 || !titleFullArtistMatch) {
      return reject('weak_artist_match');
    }
    if (targetDur > 55 && Math.abs(dur - targetDur) > 25) {
      return reject('duration_drift_unverified_uploader');
    }
  }

  let artistScore = artistRatio * 45;
  if (pubArtistNorm && reqArtistVariants.some((v) => pubArtistNorm === v)) artistScore += 32;
  else if (ownerFullArtistMatch) artistScore += 24;
  else if (isExactArtist) artistScore += 18;
  if (reqArtistToks.length > 0 && artistRatio < 1 && !ownerFullArtistMatch) {
    artistScore -= 30; // strong penalty for partial/missing artist tokens
  }
  if (cand.verified) artistScore += 10;

  // --- Version & non-original penalties ---
  const candIsCoverOrInst = !requestedIsAlt && isCandidateCoverOrInstClean(cand.title, cleanedReqTitle);
  const candIsLive = !requestedIsLive && isCandidateLiveClean(cand.title, cleanedReqTitle);
  const tagAlt =
    !requestedIsAlt &&
    candTitleWithoutArtist !== reqTitleNorm &&
    Boolean(cand.tagList && /\b(flip|mashup|bootleg|remix|karaoke|instrumental|drum\s+cover|guitar\s+cover)\b/i.test(cand.tagList));
  let candAltRemainder = normalizeTrackText(
    candStrippedTitle === cand.title ? cand.title : `${parsed?.parsedTitle || cand.title}`
  );
  if (reqTitleNorm && candAltRemainder.includes(reqTitleNorm)) {
    candAltRemainder = candAltRemainder.replace(reqTitleNorm, ' ').replace(/\s+/g, ' ').trim();
  }
  const candIsAlt =
    tagAlt ||
    (!requestedIsAlt && Boolean(candAltRemainder) && ALT_VERSION_RE.test(candAltRemainder));

  let score = titleScore + artistScore + (cand.extraBonus || 0);

  // Identifiers boost / conflict
  if (isIsrcMatch) score += 160;
  if (isMbidMatch) score += 150;
  if (isIsrcConflict && !isExactArtist) score -= 45;
  else if (isIsrcConflict) score -= 12;

  // Album title match bonus
  if (req.albumTitle && cand.albumTitle) {
    const reqAlbNorm = normalizeTrackText(stripVersionTags(req.albumTitle));
    const candAlbNorm = normalizeTrackText(stripVersionTags(cand.albumTitle));
    if (reqAlbNorm.length >= 3 && candAlbNorm.length >= 3 && (candAlbNorm === reqAlbNorm || candAlbNorm.includes(reqAlbNorm))) {
      score += 18;
    }
  }

  // Exact full-artist + full-title combo bonus
  if (isExactArtist && isExactTitle && primaryArtistNorm) {
    score += 24;
  }
  if (/\b(official\s+audio|audio\s+oficial|original\s+mix|original|master|remaster)\b/i.test(candRawTitleNorm)) {
    score += 6;
  }

  // Duration closeness
  if (targetDur > 0) {
    const diff = Math.abs(dur - targetDur);
    if (diff <= 4) score += 55;
    else if (diff <= 12) score += 38;
    else if (diff <= 25) score += 18;
    else if (diff <= 45) score += 0;
    else if (diff > 60) score -= 35;
  }

  // Strong penalties for unsolicited alternate versions
  if (candIsCoverOrInst) score -= 95;
  else if (candIsLive) score -= 85;
  else if (candIsAlt) score -= 50;
  else score += 18;

  // Strict minimum acceptance threshold
  const minScore = opts?.minScore ?? (ownerTokenHits > 0 || isIsrcMatch || isMbidMatch ? 98 : 118);
  const finalScore = Math.round(score);
  if (finalScore < minScore) {
    return reject('below_min_threshold');
  }

  const confidence: TrackMatchEvaluation['confidence'] =
    isIsrcMatch || isMbidMatch || (isExactArtist && isExactTitle && finalScore >= 165)
      ? 'exact'
      : finalScore >= 135
      ? 'high'
      : 'medium';

  return {
    accepted: true,
    score: finalScore,
    confidence,
    artistScore: Math.round(artistScore),
    titleScore: Math.round(titleScore),
    isExactArtist,
    isExactTitle,
    isIsrcMatch,
    isAlt: candIsAlt || candIsCoverOrInst || candIsLive,
    isCoverOrInst: candIsCoverOrInst,
    isLive: candIsLive,
  };
}

/**
 * Generates a canonical deduplication key prioritizing ISRC -> MBID -> normalized artist+title+versionKind+duration bucket.
 */
export function buildTrackDedupeKey(track: {
  artistName: string;
  title: string;
  duration?: number;
  albumTitle?: string;
  isrc?: string;
  mbid?: string;
}): string {
  const isrc = normalizeIsrc(track.isrc);
  if (isrc) return `isrc:${isrc}`;
  if (track.mbid) return `mbid:${track.mbid.toLowerCase()}`;
  const artistNorm = normalizeTrackText(getPrimaryArtist(track.artistName));
  const titleNorm = normalizeTrackText(stripVersionTags(track.title) || track.title);
  const version = detectVersionFlags(track.title, track.albumTitle);
  const durBucket = track.duration && track.duration > 30 ? Math.round(track.duration / 12) : 0;
  return `txt:${artistNorm}|${titleNorm}|${version.kind}|${durBucket}`;
}
