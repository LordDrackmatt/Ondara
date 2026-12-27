import { CapacitorHttp } from '@capacitor/core';
import {
  buildExpandedSearchQueries,
  getPrimaryArtist,
  isDurationWithinBounds,
  normalizeIsrc,
  normalizeTrackText,
  scoreTrackCandidate,
  SPOKEN_OR_NON_MUSIC_RE,
  stripVersionTags,
  type TrackMatchRequest,
} from '../utils/trackMatching';

export interface NativeMatchMeta {
  isrc?: string;
  mbid?: string;
  albumTitle?: string;
  alternateArtists?: string[];
}

export interface NativeResolvedStream {
  url: string;
  duration: number;
  title: string;
  uploader: string;
  isRemix: boolean;
  source: 'soundcloud' | 'hearthis' | 'dailymotion' | 'archive' | 'peertube' | 'ccmixter' | 'audius' | 'audiocom' | 'odysee';
  protocol: 'hls' | 'direct';
  bitrateKbps?: number;
  mimeHint?: string;
  score: number;
  confidence?: 'exact' | 'high' | 'medium';
  isrcMatch?: boolean;
}

const DM_BLOCKED_CHANNELS = new Set([
  'news',
  'tech',
  'school',
  'sport',
  'auto',
  'animals',
  'travel',
  'webcam',
]);

const PEER_BLOCKED_CATEGORIES = new Set([3, 5, 6, 7, 11, 12, 13, 15, 16, 18]);

function buildMatchRequest(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): TrackMatchRequest {
  return {
    artist,
    title,
    durationSec: targetDuration > 55 ? Math.round(targetDuration) : 0,
    allowLive,
    isrc: meta?.isrc,
    mbid: meta?.mbid,
    albumTitle: meta?.albumTitle,
    alternateArtists: meta?.alternateArtists,
  };
}

function parseArchiveDuration(raw?: string | number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (!raw) return 0;
  const s = String(raw).trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.round(Number(s));
  const parts = s.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function estimateDurationFromSize(sizeBytes: number, ext: string): number {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return 0;
  const assumedKbps =
    ext === 'opus' || ext === 'ogg'
      ? 128
      : ext === 'flac'
      ? 800
      : 160;
  return Math.round((sizeBytes * 8) / (assumedKbps * 1000));
}

let cachedClientId: { id: string; fetchedAt: number } | null = null;
let inflightClientId: Promise<string | null> | null = null;

async function nativeGetText(
  url: string,
  extraHeaders?: Record<string, string>
): Promise<{ status: number; text: string }> {
  const res = await CapacitorHttp.get({
    url,
    responseType: 'text',
    connectTimeout: 5000,
    readTimeout: 7000,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      ...(extraHeaders ?? {}),
    },
  });
  const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
  return { status: res.status, text };
}

async function nativeGetJson<T>(url: string): Promise<{ status: number; data: T | null }> {
  const res = await CapacitorHttp.get({
    url,
    connectTimeout: 5500,
    readTimeout: 7000,
    headers: {
      Accept: 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    },
  });
  let parsed: T | null = null;
  if (res.data && typeof res.data === 'object') {
    parsed = res.data as T;
  } else if (typeof res.data === 'string') {
    try {
      parsed = JSON.parse(res.data) as T;
    } catch {
      parsed = null;
    }
  }
  return { status: res.status, data: parsed };
}

async function nativePostJson<T>(
  url: string,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): Promise<{ status: number; data: T | null }> {
  const res = await CapacitorHttp.post({
    url,
    data: body,
    connectTimeout: 5500,
    readTimeout: 7500,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      ...(extraHeaders ?? {}),
    },
  });
  let parsed: T | null = null;
  if (res.data && typeof res.data === 'object') {
    parsed = res.data as T;
  } else if (typeof res.data === 'string') {
    try {
      parsed = JSON.parse(res.data) as T;
    } catch {
      parsed = null;
    }
  }
  return { status: res.status, data: parsed };
}

async function nativeHeadStatus(
  url: string,
  extraHeaders?: Record<string, string>
): Promise<number> {
  try {
    const res = await CapacitorHttp.request({
      method: 'HEAD',
      url,
      connectTimeout: 4000,
      readTimeout: 4500,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        ...(extraHeaders ?? {}),
      },
    });
    return res.status;
  } catch {
    return 0;
  }
}

async function getSoundCloudClientId(forceRefresh = false): Promise<string | null> {
  if (!forceRefresh && cachedClientId && Date.now() - cachedClientId.fetchedAt < 6 * 3600_000) {
    return cachedClientId.id;
  }
  if (inflightClientId) return inflightClientId;

  inflightClientId = (async () => {
    try {
      const page = await nativeGetText('https://soundcloud.com/discover');
      if (page.status < 200 || page.status >= 300) return null;
      const scripts = [...page.text.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(
        (m) => m[1]
      );
      const ordered = [...scripts.slice(-6).reverse(), ...scripts.slice(0, -6).reverse()].slice(0, 10);
      for (const sUrl of ordered) {
        try {
          const js = await nativeGetText(sUrl);
          const m = js.text.match(/client_id:"([A-Za-z0-9]{32})"/);
          if (m?.[1]) {
            cachedClientId = { id: m[1], fetchedAt: Date.now() };
            return m[1];
          }
        } catch {
          // try next bundle
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightClientId = null;
    }
  })();

  return inflightClientId;
}

interface ScTranscoding {
  url?: string;
  format?: { protocol?: string; mime_type?: string };
}

interface ScTrack {
  id?: number;
  title?: string;
  duration?: number;
  full_duration?: number;
  policy?: string;
  label_name?: string;
  tag_list?: string;
  genre?: string;
  description?: string;
  publisher_metadata?: { artist?: string; album_title?: string; isrc?: string };
  user?: { username?: string; verified?: boolean };
  media?: { transcodings?: ScTranscoding[] };
}

async function resolveNativeSoundCloud(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  let clientId = await getSoundCloudClientId(false);
  if (!clientId) return null;

  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const expanded = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);

  const fetchSearch = async (query: string, cid: string) =>
    nativeGetJson<{ collection?: ScTrack[] }>(
      `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(cid)}&limit=30`
    );

  const seenIds = new Set<number | string>();
  const ranked: Array<{
    score: number;
    track: ScTrack;
    tc: ScTranscoding;
    isRemix: boolean;
    confidence: 'exact' | 'high' | 'medium';
    isrcMatch: boolean;
  }> = [];

  const runBatch = async (queries: string[]) => {
    for (const q of queries) {
      let res = await fetchSearch(q, clientId!);
      if (res.status === 401 || res.status === 403) {
        clientId = await getSoundCloudClientId(true);
        if (!clientId) return;
        res = await fetchSearch(q, clientId);
      }
      const items = Array.isArray(res.data?.collection) ? res.data!.collection! : [];
      for (const item of items) {
        const itemKey = item.id ?? `${item.title}-${item.duration}`;
        if (seenIds.has(itemKey)) continue;
        seenIds.add(itemKey);

        const dur = Math.round((item.duration || 0) / 1000);
        const fullDur = Math.round((item.full_duration || 0) / 1000);
        if (item.policy === 'SNIP' || dur < 55 || (fullDur > 55 && dur < fullDur - 6)) continue;

        const tcs = (item.media?.transcodings || []).filter(
          (tc) => tc.url && (tc.format?.protocol === 'progressive' || tc.format?.protocol === 'hls')
        );
        if (tcs.length === 0) continue;

        const progressive = tcs.find((t) => t.format?.protocol === 'progressive');
        const hlsMp4 = tcs.find((t) => t.format?.protocol === 'hls' && /mp4|aac/i.test(t.format?.mime_type || ''));
        // Prefer progressive MP3 on native Android APK so <audio> plays natively with zero HLS/Base64 bridge overhead
        const chosenTc = progressive || hlsMp4 || tcs[0];
        const extraBonus = chosenTc === progressive ? 14 : chosenTc === hlsMp4 ? 10 : 2;

        const evalRes = scoreTrackCandidate(matchReq, {
          title: item.title || '',
          uploader: item.user?.username || '',
          publisherArtist: item.publisher_metadata?.artist || '',
          albumTitle: item.publisher_metadata?.album_title || '',
          labelName: item.label_name || '',
          tagList: item.tag_list || '',
          genre: item.genre || '',
          description: item.description || '',
          durationSec: dur,
          isrc: item.publisher_metadata?.isrc,
          verified: Boolean(item.user?.verified),
          extraBonus,
        });
        if (!evalRes.accepted || evalRes.confidence === 'rejected') continue;

        ranked.push({
          score: evalRes.score,
          track: item,
          tc: chosenTc,
          isRemix: evalRes.isAlt,
          confidence: evalRes.confidence,
          isrcMatch: evalRes.isIsrcMatch,
        });
      }
      if (ranked.some((c) => !c.isRemix && (c.isrcMatch || c.confidence === 'exact'))) break;
    }
  };

  await runBatch(expanded.primary);
  if (ranked.length === 0 && expanded.retry.length > 0 && clientId) {
    await runBatch(expanded.retry);
  }

  ranked.sort((a, b) => {
    if (a.isrcMatch !== b.isrcMatch) return a.isrcMatch ? -1 : 1;
    if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
    return b.score - a.score;
  });

  if (!clientId) return null;

  for (const cand of ranked.slice(0, 6)) {
    const tcOptions = [
      cand.tc,
      ...(cand.track.media?.transcodings || [])
        .filter(
          (t) =>
            t.url &&
            t.url !== cand.tc.url &&
            (t.format?.protocol === 'progressive' || t.format?.protocol === 'hls')
        )
        .sort((a, b) => {
          const scoreTc = (tc: ScTranscoding) => {
            if (tc.format?.protocol === 'progressive') return 3;
            if (tc.format?.protocol === 'hls' && /mp4|aac/i.test(tc.format?.mime_type || '')) return 2;
            return 1;
          };
          return scoreTc(b) - scoreTc(a);
        }),
    ].slice(0, 2);

    for (const tc of tcOptions) {
      if (!tc.url) continue;
      try {
        const sep = tc.url.includes('?') ? '&' : '?';
        const streamRes = await nativeGetJson<{ url?: string }>(
          `${tc.url}${sep}client_id=${encodeURIComponent(clientId)}`
        );
        const finalUrl = streamRes.data?.url;
        if (!finalUrl || !/^https:\/\//i.test(finalUrl)) continue;

        const isMp4 = /mp4|aac/i.test(tc.format?.mime_type || '');
        const dur = Math.round((cand.track.duration || 0) / 1000);
        return {
          url: finalUrl,
          duration: dur,
          title: cand.track.title || title,
          uploader: cand.track.user?.username || artist,
          isRemix: cand.isRemix,
          source: 'soundcloud',
          protocol: tc.format?.protocol === 'hls' ? 'hls' : 'direct',
          bitrateKbps: isMp4 ? 160 : 128,
          mimeHint: isMp4 ? 'audio/mp4' : tc.format?.mime_type || 'audio/mpeg',
          score: cand.score,
          confidence: cand.confidence,
          isrcMatch: cand.isrcMatch,
        };
      } catch {
        // try alternate transcoding or next candidate
      }
    }
  }
  return null;
}

async function resolveNativeDailymotion(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const expanded = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (expanded.primary.length === 0) return null;

  try {
    const seenIds = new Set<string>();
    const ranked: Array<{
      score: number;
      id: string;
      title: string;
      uploader: string;
      duration: number;
      isRemix: boolean;
      confidence: 'exact' | 'high' | 'medium';
    }> = [];

    const runDmBatch = async (batch: string[]) => {
      for (const query of batch) {
        const searchRes = await nativeGetJson<{
          list?: Array<{
            id?: string;
            title?: string;
            duration?: number;
            channel?: string;
            description?: string;
            tags?: string[];
            'owner.screenname'?: string;
          }>;
        }>(
          `https://api.dailymotion.com/videos?search=${encodeURIComponent(query)}&fields=id,title,duration,channel,owner.screenname,description,tags&limit=20`
        );
        const list = Array.isArray(searchRes.data?.list) ? searchRes.data!.list! : [];

        for (const item of list) {
          const id = item.id?.trim() || '';
          if (!/^[a-z0-9]{4,16}$/i.test(id) || seenIds.has(id)) continue;
          seenIds.add(id);

          const dmChannel = (item.channel || '').toLowerCase();
          if (dmChannel && DM_BLOCKED_CHANNELS.has(dmChannel)) continue;

          const dur = Math.round(Number(item.duration) || 0);
          const candTitle = item.title || '';
          const candOwner = item['owner.screenname'] || '';
          const tagList = Array.isArray(item.tags) ? item.tags.join(' ') : '';
          const evalRes = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candOwner,
            tagList,
            description: item.description || '',
            durationSec: dur,
            extraBonus: dmChannel === 'music' ? 18 : 0,
          });
          if (!evalRes.accepted || evalRes.confidence === 'rejected') continue;

          ranked.push({
            score: evalRes.score,
            id,
            title: candTitle.trim(),
            uploader: candOwner.trim() || artist || 'Catálogo global',
            duration: dur,
            isRemix: evalRes.isAlt,
            confidence: evalRes.confidence,
          });
        }
        if (ranked.some((c) => !c.isRemix && c.confidence === 'exact')) break;
      }
    };

    await runDmBatch(expanded.primary);
    if (ranked.length === 0 && expanded.retry.length > 0) {
      await runDmBatch(expanded.retry);
    }

    ranked.sort((a, b) => {
      if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
      return b.score - a.score;
    });

    for (const cand of ranked.slice(0, 4)) {
      try {
        const metaRes = await nativeGetJson<{
          qualities?: { auto?: Array<{ url?: string }> };
        }>(`https://www.dailymotion.com/player/metadata/video/${encodeURIComponent(cand.id)}`);
        let masterUrl = metaRes.data?.qualities?.auto?.[0]?.url || '';
        if (!masterUrl || !/^https:\/\//i.test(masterUrl)) continue;

        const dmCdnHeaders: Record<string, string> = {
          Accept: '*/*',
          Referer: `https://www.dailymotion.com/video/${encodeURIComponent(cand.id)}`,
          Origin: 'https://www.dailymotion.com',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Site': 'same-site',
        };

        // Pick a compact variant (240p–480p) so audio stays crisp while .ts chunks load fast on Android bridge.
        // cdndirector.dailymotion.com intermittently returns 403 (X-Error-Code: E005) on ~40-50% of single requests;
        // retrying quickly (plus 1 fresh metadata token) turns reliability from ~50% to ~99%+.
        let playbackUrl = '';
        let estBitrate = 128;
        let m1: { status: number; text: string } = { status: 0, text: '' };
        for (let attempt = 0; attempt < 6; attempt++) {
          if (attempt === 3) {
            try {
              const refreshed = await nativeGetJson<{
                qualities?: { auto?: Array<{ url?: string }> };
              }>(`https://www.dailymotion.com/player/metadata/video/${encodeURIComponent(cand.id)}`);
              const freshMaster = refreshed.data?.qualities?.auto?.[0]?.url || '';
              if (freshMaster && /^https:\/\//i.test(freshMaster)) {
                masterUrl = freshMaster;
              }
            } catch {
              // keep previous masterUrl
            }
          }
          m1 = await nativeGetText(masterUrl, dmCdnHeaders);
          if (m1.status >= 200 && m1.status < 300 && m1.text.includes('#EXTM3U')) {
            break;
          }
          if (m1.status !== 403 && m1.status < 500 && m1.status !== 0) {
            break;
          }
          await new Promise((r) => setTimeout(r, 90 + attempt * 40));
        }
        if (m1.status < 200 || m1.status >= 300 || !m1.text) continue;
        const lines = m1.text.split(/\r?\n/).map((l) => l.trim());
        const variants: Array<{ url: string; bandwidth: number; height: number }> = [];
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
            const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/i);
            const resMatch = lines[i].match(/RESOLUTION=\d+x(\d+)/i);
            const rawNext = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
            if (rawNext) {
              try {
                const absNext = new URL(rawNext, masterUrl).href;
                if (/^https:\/\//i.test(absNext)) {
                  variants.push({
                    url: absNext.split('#')[0],
                    bandwidth: bwMatch ? Number(bwMatch[1]) : 0,
                    height: resMatch ? Number(resMatch[1]) : 0,
                  });
                }
              } catch {
                // ignore malformed line
              }
            }
          }
        }
        if (variants.length > 0) {
          // Sort lowest usable resolution >= 240p first so audio starts nearly instantly
          const rankVariant = (h: number) => {
            if (h >= 240 && h <= 480) return h;
            if (h > 480) return 1000 + h;
            return 2000 + (240 - h);
          };
          variants.sort((a, b) => rankVariant(a.height) - rankVariant(b.height));
          const dmVariantHeaders: Record<string, string> = {
            ...dmCdnHeaders,
            'Sec-Fetch-Site': 'cross-site',
          };
          for (const variant of variants.slice(0, 3)) {
            let verified = false;
            for (let vAttempt = 0; vAttempt < 2; vAttempt++) {
              try {
                const m2 = await nativeGetText(variant.url, dmVariantHeaders);
                if (m2.status >= 200 && m2.status < 300 && m2.text.includes('#EXTINF')) {
                  verified = true;
                  break;
                }
              } catch {
                // retry once
              }
              if (vAttempt === 0) {
                await new Promise((r) => setTimeout(r, 120));
              }
            }
            if (verified) {
              playbackUrl = variant.url;
              if (variant.height >= 360) estBitrate = 128;
              break;
            }
          }
        } else {
          const fallback = lines.find((l) => l.startsWith('https://'));
          if (fallback) {
            playbackUrl = fallback.split('#')[0];
          } else if (m1.text.includes('#EXTM3U') && m1.text.includes('#EXTINF')) {
            playbackUrl = masterUrl.split('#')[0];
          }
        }
        if (!playbackUrl) continue;

        return {
          url: playbackUrl,
          duration: cand.duration,
          title: cand.title,
          uploader: cand.uploader || artist || 'Catálogo global',
          isRemix: cand.isRemix,
          source: 'dailymotion',
          protocol: 'hls',
          mimeHint: 'application/vnd.apple.mpegurl',
          bitrateKbps: estBitrate,
          score: Math.round(cand.score),
          confidence: cand.confidence,
          isrcMatch: false,
        };
      } catch {
        // try next candidate
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveNativeHearthis(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const { primary, retry } = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (primary.length === 0) return null;

  try {
    let best: NativeResolvedStream | null = null;
    const seenUrls = new Set<string>();

    const runQueries = async (queries: string[]) => {
      for (const query of queries) {
        const res = await nativeGetJson<
          Array<{
            title?: string;
            duration?: string | number;
            genre?: string;
            description?: string;
            stream_url?: string;
            user?: { username?: string };
          }>
        >(`https://api-v2.hearthis.at/search/?t=${encodeURIComponent(query)}&count=20`);

        if (!Array.isArray(res.data)) continue;

        for (const item of res.data) {
          if (!item.stream_url || seenUrls.has(item.stream_url)) continue;
          seenUrls.add(item.stream_url);
          const dur = Math.round(Number(item.duration) || 0);
          const candTitle = item.title || '';
          const candUser = item.user?.username || '';
          const evaluation = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUser,
            genre: item.genre || '',
            description: item.description || '',
            durationSec: dur,
          });
          if (!evaluation.accepted) continue;

          if (
            !best ||
            (evaluation.isAlt === best.isRemix
              ? evaluation.score > best.score
              : !evaluation.isAlt)
          ) {
            best = {
              url: item.stream_url,
              duration: dur,
              title: candTitle || title,
              uploader: candUser || artist,
              isRemix: evaluation.isAlt,
              source: 'hearthis',
              protocol: 'direct',
              mimeHint: 'audio/mpeg',
              bitrateKbps: 128,
              score: evaluation.score,
              confidence: evaluation.confidence === 'rejected' ? undefined : evaluation.confidence,
              isrcMatch: evaluation.isIsrcMatch,
            };
          }
        }
        if (best && !best.isRemix && best.confidence === 'exact') break;
      }
    };

    await runQueries(primary);
    if (!best) await runQueries(retry);
    return best;
  } catch {
    return null;
  }
}

async function resolveNativeArchive(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const cleaned = stripVersionTags(title) || title;
  const primaryArtist = getPrimaryArtist(artist);
  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;

  const safeArtist = primaryArtist.replace(/["'()]/g, ' ').trim();
  const safeTitle = cleaned.replace(/["'()]/g, ' ').trim();
  if (!safeTitle) return null;

  const plainArtist = normalizeTrackText(safeArtist);
  const plainTitle = normalizeTrackText(safeTitle);
  const exclusions = allowLive
    ? '-collection:(librivox OR audio_bookspoetry OR oldtimeradio OR podcasts OR radioshow OR radioprograms OR radioshowarchive OR radiostationarchives)'
    : '-collection:(librivox OR audio_bookspoetry OR oldtimeradio OR podcasts OR radioshow OR radioprograms OR radioshowarchive OR radiostationarchives OR etree)';
  const queries = Array.from(
    new Set(
      [
        `mediatype:(audio) ${exclusions} AND ("${safeArtist || artist}" "${safeTitle}")`,
        `mediatype:(audio) ${exclusions} AND (${safeArtist} ${safeTitle})`,
        plainTitle
          ? `mediatype:(audio) ${exclusions} AND (${plainArtist} ${plainTitle})`.trim()
          : '',
      ].filter(Boolean)
    )
  );
  try {
    const seenIds = new Set<string>();
    const docs: Array<{
      identifier?: string;
      title?: string;
      creator?: string | string[];
      collection?: string | string[];
      downloads?: number;
    }> = [];
    for (const q of queries) {
      const sRes = await nativeGetJson<{
        response?: {
          docs?: Array<{
            identifier?: string;
            title?: string;
            creator?: string | string[];
            collection?: string | string[];
            downloads?: number;
          }>;
        };
      }>(
        `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier,title,creator,collection,downloads&sort[]=downloads+desc&rows=8&output=json`
      );
      for (const d of sRes.data?.response?.docs ?? []) {
        const colList = Array.isArray(d.collection) ? d.collection : d.collection ? [d.collection] : [];
        const isLiveArchiveCol = colList.some((c) => /^(etree|radioprograms|radioshowarchive|radiostationarchives|radioshow|live_music_archive)$/i.test(String(c)));
        if (
          !d.identifier ||
          seenIds.has(d.identifier) ||
          (!allowLive && isLiveArchiveCol) ||
          SPOKEN_OR_NON_MUSIC_RE.test(d.title ?? '') ||
          (!/\b(instrumental|karaoke)\b/i.test(title) &&
            /\b(instrumentalstv|karaoke|instrumental\s+album)\b/i.test(`${d.identifier} ${d.title ?? ''}`))
        ) {
          continue;
        }
        seenIds.add(d.identifier);
        docs.push(d);
      }
      if (docs.length >= 5) break;
    }
    if (docs.length === 0) return null;

    const metaList = await Promise.allSettled(
      docs.slice(0, 5).map((d) =>
        nativeGetJson<{
          metadata?: {
            title?: string;
            creator?: string | string[];
            description?: string | string[];
            subject?: string | string[];
            collection?: string | string[];
          };
          files?: Array<{ name?: string; title?: string; length?: string | number; size?: string | number }>;
        }>(`https://archive.org/metadata/${encodeURIComponent(d.identifier!)}`).then((m) => ({
          doc: d,
          meta: m.data,
        }))
      )
    );

    let best: NativeResolvedStream | null = null;
    for (const settled of metaList) {
      if (settled.status !== 'fulfilled' || !settled.value.meta) continue;
      const { doc, meta: itemMeta } = settled.value;
      const metaCols = Array.isArray(itemMeta.metadata?.collection)
        ? itemMeta.metadata!.collection
        : itemMeta.metadata?.collection
        ? [itemMeta.metadata.collection]
        : [];
      if (
        !allowLive &&
        metaCols.some((c) => /^(etree|radioprograms|radioshowarchive|radiostationarchives|radioshow|live_music_archive)$/i.test(String(c)))
      ) {
        continue;
      }
      const itemTitle = String(itemMeta.metadata?.title ?? doc.title ?? '');
      const creatorRaw = itemMeta.metadata?.creator ?? doc.creator ?? '';
      const itemCreator = Array.isArray(creatorRaw) ? creatorRaw.join(' ') : String(creatorRaw);
      const descRaw = itemMeta.metadata?.description ?? '';
      const itemDesc = Array.isArray(descRaw) ? descRaw.join(' ') : String(descRaw);
      const subjRaw = itemMeta.metadata?.subject ?? '';
      const itemSubj = Array.isArray(subjRaw) ? subjRaw.join(' ') : String(subjRaw);
      const files = itemMeta.files ?? [];

      for (const file of files) {
        if (!file.name) continue;
        const extMatch = file.name.match(/\.(mp3|m4a|ogg|opus|flac)$/i);
        if (!extMatch) continue;
        const ext = extMatch[1].toLowerCase();
        if (/\b(sample|preview|snippet|48kb|64kb|teaser)\b/i.test(file.name)) continue;

        const sizeBytes = Number(file.size || 0);
        const parsedDur = parseArchiveDuration(file.length);
        const dur = parsedDur > 0 ? parsedDur : estimateDurationFromSize(sizeBytes, ext);
        if (!isDurationWithinBounds(dur, targetDur)) continue;

        const bitrateKbps = sizeBytes > 0 && dur > 0 ? Math.round((sizeBytes * 8) / dur / 1000) : 0;
        if (ext === 'mp3' && bitrateKbps > 0 && bitrateKbps < 96) continue;

        const fileTitle = (file.title || file.name.replace(/\.[^.]+$/, '')).replace(/^\d+[\s._-]+/, '').trim();
        const extraBonus =
          ext === 'mp3'
            ? bitrateKbps >= 256 ? 16 : bitrateKbps >= 180 ? 10 : 4
            : ext === 'm4a' ? 12 : ext === 'opus' || ext === 'ogg' ? 8 : sizeBytes <= 45_000_000 ? 8 : -8;

        const evalRes = scoreTrackCandidate(matchReq, {
          title: fileTitle || itemTitle,
          uploader: itemCreator,
          albumTitle: itemTitle,
          tagList: itemSubj,
          description: itemDesc,
          durationSec: dur,
          extraBonus,
        });
        if (!evalRes.accepted || evalRes.confidence === 'rejected') continue;

        const encodedPath = file.name.split('/').map(encodeURIComponent).join('/');
        const url = `https://archive.org/download/${encodeURIComponent(doc.identifier!)}/${encodedPath}`;
        const mimeHint =
          ext === 'mp3'
            ? 'audio/mpeg'
            : ext === 'm4a'
            ? 'audio/mp4'
            : ext === 'opus'
            ? 'audio/ogg; codecs=opus'
            : ext === 'flac'
            ? 'audio/flac'
            : 'audio/ogg';

        if (!best || (evalRes.isAlt === best.isRemix ? evalRes.score > best.score : !evalRes.isAlt)) {
          best = {
            url,
            duration: dur,
            title: fileTitle || itemTitle,
            uploader: itemCreator || 'Comunidad',
            isRemix: evalRes.isAlt,
            source: 'archive',
            protocol: 'direct',
            bitrateKbps: bitrateKbps > 0 ? bitrateKbps : undefined,
            mimeHint,
            score: evalRes.score,
            confidence: evalRes.confidence,
          };
        }
      }
    }
    return best;
  } catch {
    return null;
  }
}

function isSafePublicHost(host: string): boolean {
  const h = host.toLowerCase();
  if (!h || !h.includes('.') || h === 'localhost' || h.endsWith('.local')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false;
  if (h.includes(':')) return false;
  return true;
}

async function resolveNativePeerTube(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const expanded = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (expanded.primary.length === 0) return null;

  try {
    const seenUuids = new Set<string>();
    const ranked: Array<{
      score: number;
      uuid: string;
      host: string;
      title: string;
      uploader: string;
      duration: number;
      isRemix: boolean;
      confidence: 'exact' | 'high' | 'medium';
    }> = [];

    const runPt = async (queries: string[]) => {
      for (const query of queries) {
        const res = await nativeGetJson<{
          data?: Array<{
            uuid?: string;
            name?: string;
            duration?: number;
            description?: string;
            category?: { id?: number };
            channel?: { displayName?: string; name?: string; host?: string };
            account?: { displayName?: string; name?: string; host?: string };
            url?: string;
          }>;
        }>(
          `https://sepiasearch.org/api/v1/search/videos?search=${encodeURIComponent(query)}&count=20&nsfw=false&sort=-match`
        );
        const items = Array.isArray(res.data?.data) ? res.data!.data! : [];

        for (const item of items) {
          const uuid = item.uuid?.trim() || '';
          if (!uuid || seenUuids.has(uuid)) continue;
          let host = item.channel?.host || item.account?.host || '';
          if (!host && item.url) {
            try {
              host = new URL(item.url).hostname;
            } catch {
              host = '';
            }
          }
          if (!/^[a-z0-9-]{8,64}$/i.test(uuid) || !isSafePublicHost(host)) continue;
          seenUuids.add(uuid);

          const peerCat = item.category?.id;
          if (typeof peerCat === 'number' && PEER_BLOCKED_CATEGORIES.has(peerCat)) continue;

          const dur = Math.round(Number(item.duration) || 0);
          const candTitle = item.name || '';
          const candUploader =
            item.channel?.displayName || item.account?.displayName || item.channel?.name || '';
          const evalRes = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUploader,
            description: item.description || '',
            durationSec: dur,
            extraBonus: peerCat === 1 ? 14 : 0,
          });
          if (!evalRes.accepted || evalRes.confidence === 'rejected') continue;

          ranked.push({
            score: evalRes.score,
            uuid,
            host,
            title: candTitle.trim(),
            uploader: candUploader.trim() || artist || 'PeerTube',
            duration: dur,
            isRemix: evalRes.isAlt,
            confidence: evalRes.confidence,
          });
        }
        if (ranked.some((c) => !c.isRemix && c.confidence === 'exact')) break;
      }
    };

    await runPt(expanded.primary);
    if (ranked.length === 0 && expanded.retry.length > 0) {
      await runPt(expanded.retry.slice(0, 1));
    }

    ranked.sort((a, b) => {
      if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
      return b.score - a.score;
    });

    for (const cand of ranked.slice(0, 3)) {
      try {
        const detailRes = await nativeGetJson<{
          files?: Array<{ fileUrl?: string; resolution?: { id?: number } }>;
          streamingPlaylists?: Array<{
            playlistUrl?: string;
            files?: Array<{ fileUrl?: string; resolution?: { id?: number } }>;
          }>;
        }>(`https://${cand.host}/api/v1/videos/${encodeURIComponent(cand.uuid)}`);
        const detail = detailRes.data;
        if (!detail) continue;

        const rankResolution = (resId = 0) => {
          if (resId >= 360 && resId <= 720) return Math.abs(resId - 480);
          if (resId > 720) return 500 + (resId - 720);
          if (resId > 0) return 1000 + (360 - resId);
          return 900;
        };

        const directFiles = [
          ...(Array.isArray(detail.files) ? detail.files : []),
          ...(Array.isArray(detail.streamingPlaylists)
            ? detail.streamingPlaylists.flatMap((pl) => (Array.isArray(pl.files) ? pl.files : []))
            : []),
        ]
          .filter(
            (f): f is { fileUrl: string; resolution?: { id?: number } } =>
              Boolean(f.fileUrl && /^https:\/\//i.test(f.fileUrl) && /\.mp4(\?|$)/i.test(f.fileUrl))
          )
          .sort((a, b) => rankResolution(a.resolution?.id) - rankResolution(b.resolution?.id));

        if (directFiles.length > 0) {
          const resId = directFiles[0].resolution?.id || 0;
          return {
            url: directFiles[0].fileUrl,
            duration: cand.duration,
            title: cand.title,
            uploader: cand.uploader,
            isRemix: cand.isRemix,
            source: 'peertube',
            protocol: 'direct',
            mimeHint: 'video/mp4',
            bitrateKbps: resId >= 480 ? 160 : 128,
            score: Math.round(cand.score),
            confidence: cand.confidence,
            isrcMatch: false,
          };
        }

        const hlsUrl = detail.streamingPlaylists?.find(
          (pl) => pl.playlistUrl && /^https:\/\//i.test(pl.playlistUrl)
        )?.playlistUrl;
        if (hlsUrl) {
          return {
            url: hlsUrl,
            duration: cand.duration,
            title: cand.title,
            uploader: cand.uploader,
            isRemix: cand.isRemix,
            source: 'peertube',
            protocol: 'hls',
            mimeHint: 'application/vnd.apple.mpegurl',
            bitrateKbps: 128,
            score: Math.round(cand.score),
            confidence: cand.confidence,
            isrcMatch: false,
          };
        }
      } catch {
        // try next PeerTube instance
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveNativeCcMixter(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const expanded = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (expanded.primary.length === 0) return null;

  try {
    let best: NativeResolvedStream | null = null;
    for (const query of expanded.primary.slice(0, 1)) {
      const res = await nativeGetJson<
        Array<{
          upload_name?: string;
          user_real_name?: string;
          user_name?: string;
          files?: Array<{
            download_url?: string;
            file_format_info?: { ps?: string; br?: string };
          }>;
        }>
      >(`https://ccmixter.org/api/query?search=${encodeURIComponent(query)}&f=json&limit=20`);
      if (!Array.isArray(res.data)) continue;

      for (const item of res.data) {
        const candTitle = item.upload_name || '';
        const candUser = item.user_real_name || item.user_name || '';
        if (!candTitle) continue;

        const mp3File = (item.files || []).find(
          (f) => f.download_url && /^https?:\/\//i.test(f.download_url) && /\.mp3(\?|$)/i.test(f.download_url)
        );
        if (!mp3File?.download_url) continue;

        const ps = mp3File.file_format_info?.ps || '';
        const mmss = ps.match(/(\d+):(\d{2})/);
        const dur = mmss ? Number(mmss[1]) * 60 + Number(mmss[2]) : 0;
        const brNum = Number(String(mp3File.file_format_info?.br || '').replace(/[^\d]/g, '')) || 128;
        if (brNum < 96) continue;

        const evalRes = scoreTrackCandidate(matchReq, {
          title: candTitle,
          uploader: candUser,
          durationSec: dur,
          extraBonus: brNum >= 192 ? 10 : brNum >= 160 ? 5 : 0,
        });
        if (!evalRes.accepted || evalRes.confidence === 'rejected') continue;

        if (!best || (evalRes.isAlt === best.isRemix ? evalRes.score > best.score : !evalRes.isAlt)) {
          best = {
            url: mp3File.download_url.replace(/^http:\/\//i, 'https://'),
            duration: dur,
            title: candTitle.trim(),
            uploader: candUser.trim() || artist || 'ccMixter',
            isRemix: evalRes.isAlt,
            source: 'ccmixter',
            protocol: 'direct',
            mimeHint: 'audio/mpeg',
            bitrateKbps: brNum,
            score: evalRes.score,
            confidence: evalRes.confidence,
          };
        }
      }
    }
    return best;
  } catch {
    return null;
  }
}

async function resolveNativeAudius(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const expanded = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (expanded.primary.length === 0) return null;

  try {
    let best: NativeResolvedStream | null = null;
    const seenIds = new Set<string>();
    const runAudius = async (queries: string[]) => {
      for (const q of queries) {
        const res = await nativeGetJson<{
          data?: Array<{
            id?: string;
            title?: string;
            duration?: number;
            genre?: string;
            description?: string;
            is_streamable?: boolean;
            isrc?: string;
            user?: { name?: string; handle?: string; is_verified?: boolean };
          }>;
        }>(
          `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&limit=30&app_name=ondara`
        );
        const items = Array.isArray(res.data?.data) ? res.data!.data! : [];

        for (const item of items) {
          if (!item.id || seenIds.has(item.id) || item.is_streamable === false) continue;
          seenIds.add(item.id);
          const dur = Math.round(Number(item.duration) || 0);
          const candTitle = item.title || '';
          const candUser = item.user?.name || item.user?.handle || '';
          const evalRes = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUser,
            genre: item.genre || '',
            description: item.description || '',
            durationSec: dur,
            isrc: normalizeIsrc(item.isrc),
            verified: Boolean(item.user?.is_verified),
          });
          if (!evalRes.accepted || evalRes.confidence === 'rejected') continue;

          if (
            !best ||
            (evalRes.isIsrcMatch !== Boolean(best.isrcMatch)
              ? evalRes.isIsrcMatch
              : evalRes.isAlt === best.isRemix
              ? evalRes.score > best.score
              : !evalRes.isAlt)
          ) {
            best = {
              url: `https://api.audius.co/v1/tracks/${encodeURIComponent(item.id)}/stream?app_name=ondara`,
              duration: dur,
              title: candTitle.trim(),
              uploader: candUser.trim() || artist || 'Audius',
              isRemix: evalRes.isAlt,
              source: 'audius',
              protocol: 'direct',
              mimeHint: 'audio/mpeg',
              bitrateKbps: 320,
              score: evalRes.score,
              confidence: evalRes.confidence,
              isrcMatch: evalRes.isIsrcMatch,
            };
          }
        }
        if (best && !best.isRemix && (best.isrcMatch || best.confidence === 'exact')) break;
      }
    };
    await runAudius(expanded.primary);
    if (!best && expanded.retry.length > 0) await runAudius(expanded.retry);
    return best;
  } catch {
    return null;
  }
}

const AUDIOCOM_BLOCKED_CATEGORIES_RE =
  /\b(podcast|voice\s*over|audiobook|audiolibro|sound\s*effect|sfx|speech|radio|interview|entrevista|comedy|asmr|meditation|lecture|sermon|news|noticias|story|historia|tutorial|lesson)\b/i;

function isAllowedAudioComUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase();
    return h === 's3.ustatik.com' || h.endsWith('.ustatik.com') || h.endsWith('.audio.com');
  } catch {
    return false;
  }
}

async function resolveNativeAudioCom(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;
  const expanded = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (expanded.primary.length === 0) return null;

  try {
    let best: NativeResolvedStream | null = null;
    const seenIds = new Set<string>();

    const runAudioCom = async (queries: string[]) => {
      for (const query of queries) {
        const res = await nativeGetJson<{
          items?: Array<{
            id?: string;
            type?: string;
            model?: {
              id?: string;
              title?: string;
              author?: string;
              username?: string;
              category_name?: string;
              description?: string;
              tags?: string[];
              play?: { duration?: number; url?: string };
            };
          }>;
        }>(`https://api.audio.com/search?query=${encodeURIComponent(query)}&limit=25`);

        const items = Array.isArray(res.data?.items) ? res.data!.items! : [];
        for (const entry of items) {
          const m = entry?.model;
          const id = String(m?.id || entry?.id || '');
          const streamUrl = m?.play?.url || '';
          const candTitle = (m?.title || '').trim();
          if (!id || seenIds.has(id) || !candTitle || !streamUrl || !isAllowedAudioComUrl(streamUrl)) {
            continue;
          }
          seenIds.add(id);

          const categoryName = (m?.category_name || '').trim();
          if (categoryName && AUDIOCOM_BLOCKED_CATEGORIES_RE.test(categoryName)) continue;
          if (!allowLive && /\b(cover|tribute|tributo|karaoke|live|directo|en vivo)\b/i.test(categoryName)) {
            continue;
          }

          const dur = Math.round((Number(m?.play?.duration) || 0) / 1000);
          if (!isDurationWithinBounds(dur, targetDur)) continue;

          const candUser = (m?.author || m?.username || '').trim();
          const tagList = Array.isArray(m?.tags) ? m!.tags!.join(' ') : '';
          const desc = (m?.description || '').trim();
          if (SPOKEN_OR_NON_MUSIC_RE.test(`${candTitle} ${categoryName}`)) continue;

          const evalRes = scoreTrackCandidate(matchReq, {
            title: candTitle,
            uploader: candUser,
            genre: categoryName,
            tagList,
            description: desc,
            durationSec: dur,
            extraBonus: /\bmusic\b/i.test(categoryName) ? 6 : 0,
          });
          if (!evalRes.accepted || evalRes.confidence === 'rejected') continue;

          if (
            !best ||
            (evalRes.isAlt === best.isRemix ? evalRes.score > best.score : !evalRes.isAlt)
          ) {
            best = {
              url: streamUrl,
              duration: dur,
              title: candTitle,
              uploader: candUser || artist || 'Audio.com',
              isRemix: evalRes.isAlt,
              source: 'audiocom',
              protocol: 'direct',
              mimeHint: 'audio/mpeg',
              bitrateKbps: 192,
              score: evalRes.score,
              confidence: evalRes.confidence,
            };
          }
        }
        if (best && !best.isRemix && best.confidence === 'exact') break;
      }
    };

    await runAudioCom(expanded.primary.slice(0, 2));
    if (!best && expanded.retry.length > 0) await runAudioCom(expanded.retry.slice(0, 1));
    return best;
  } catch {
    return null;
  }
}

function isAllowedOdyseeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase();
    return h === 'player.odycdn.com' || h.endsWith('.odycdn.com');
  } catch {
    return false;
  }
}

async function resolveNativeOdysee(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive: boolean,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const matchReq = buildMatchRequest(artist, title, targetDuration, allowLive, meta);
  const targetDur = targetDuration > 55 ? Math.round(targetDuration) : 0;
  const expanded = buildExpandedSearchQueries(artist, title, meta?.alternateArtists);
  if (expanded.primary.length === 0) return null;

  try {
    const uris: string[] = [];
    const seenUri = new Set<string>();
    for (const query of expanded.primary.slice(0, 2)) {
      const sRes = await nativeGetJson<Array<{ name?: string; claimId?: string }>>(
        `https://lighthouse.odysee.tv/search?s=${encodeURIComponent(query)}&size=10&mediaType=audio,video`
      );
      if (!Array.isArray(sRes.data)) continue;
      for (const hit of sRes.data) {
        if (!hit?.name || !hit?.claimId) continue;
        const uri = `lbry://${hit.name}#${hit.claimId}`;
        if (!seenUri.has(uri)) {
          seenUri.add(uri);
          uris.push(uri);
        }
      }
      if (uris.length >= 12) break;
    }
    if (uris.length === 0) return null;

    const batchUris = uris.slice(0, 12);
    const odyHeaders = { Origin: 'https://odysee.com', Referer: 'https://odysee.com/' };
    const rRes = await nativePostJson<{
      result?: Record<
        string,
        {
          error?: unknown;
          signing_channel?: { name?: string; value?: { title?: string } };
          value?: {
            title?: string;
            description?: string;
            tags?: string[];
            fee?: { amount?: string | number };
            source?: { media_type?: string; sd_hash?: string };
            video?: { duration?: number };
            audio?: { duration?: number };
          };
        }
      >;
    }>('https://api.na-backend.odysee.com/api/v1/proxy', {
      method: 'resolve',
      params: { urls: batchUris },
    }, odyHeaders);

    const claims = rRes.data?.result;
    if (!claims || typeof claims !== 'object') return null;

    interface OdyCandidate {
      uri: string;
      title: string;
      uploader: string;
      duration: number;
      isAlt: boolean;
      score: number;
      confidence: 'exact' | 'high' | 'medium';
      mediaType: string;
    }
    const candidates: OdyCandidate[] = [];
    for (const uri of batchUris) {
      const claim = claims[uri];
      if (!claim || claim.error || !claim.value?.source?.sd_hash) continue;
      const feeAmt = Number(claim.value.fee?.amount || 0);
      if (Number.isFinite(feeAmt) && feeAmt > 0) continue;
      const mediaType = String(claim.value.source.media_type || '').toLowerCase();
      if (!mediaType.startsWith('audio/') && mediaType !== 'video/mp4') continue;
      const candTitle = String(claim.value.title || '').trim();
      if (!candTitle) continue;
      const dur = Math.round(Number(claim.value.video?.duration || claim.value.audio?.duration || 0));
      if (!isDurationWithinBounds(dur, targetDur)) continue;
      const candUser = String(claim.signing_channel?.value?.title || claim.signing_channel?.name || '').trim();
      const tagList = Array.isArray(claim.value.tags) ? claim.value.tags.join(' ') : '';
      const desc = String(claim.value.description || '').trim();
      if (SPOKEN_OR_NON_MUSIC_RE.test(candTitle)) continue;

      const isAv1 = /\bav1\b/i.test(uri);
      const evalRes = scoreTrackCandidate(matchReq, {
        title: candTitle,
        uploader: candUser,
        tagList,
        description: desc,
        durationSec: dur,
        extraBonus: mediaType.startsWith('audio/') ? 2 : isAv1 ? -14 : -10,
      });
      if (!evalRes.accepted || evalRes.confidence === 'rejected') continue;
      candidates.push({
        uri,
        title: candTitle,
        uploader: candUser || artist || 'Odysee',
        duration: dur,
        isAlt: evalRes.isAlt,
        score: evalRes.score,
        confidence: evalRes.confidence,
        mediaType,
      });
    }

    candidates.sort((a, b) => {
      if (a.isAlt !== b.isAlt) return a.isAlt ? 1 : -1;
      return b.score - a.score;
    });

    for (const cand of candidates.slice(0, 2)) {
      const gRes = await nativePostJson<{ result?: { streaming_url?: string } }>(
        'https://api.na-backend.odysee.com/api/v1/proxy',
        { method: 'get', params: { uri: cand.uri, save_file: false } },
        odyHeaders
      );
      const streamUrl = gRes.data?.result?.streaming_url || '';
      if (!streamUrl || !isAllowedOdyseeUrl(streamUrl)) continue;
      const status = await nativeHeadStatus(streamUrl, { Referer: 'https://odysee.com/' });
      if (status < 200 || status >= 400) continue;

      return {
        url: streamUrl,
        duration: cand.duration,
        title: cand.title,
        uploader: cand.uploader,
        isRemix: cand.isAlt,
        source: 'odysee',
        protocol: 'direct',
        mimeHint: cand.mediaType.startsWith('audio/') ? cand.mediaType : 'video/mp4',
        bitrateKbps: 128,
        score: cand.score,
        confidence: cand.confidence,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function compareResolvedStreams(a: NativeResolvedStream, b: NativeResolvedStream): number {
  if (Boolean(a.isrcMatch) !== Boolean(b.isrcMatch)) return a.isrcMatch ? -1 : 1;
  if (a.isRemix !== b.isRemix) return a.isRemix ? 1 : -1;
  const confRank = (c?: NativeResolvedStream['confidence']) =>
    c === 'exact' ? 3 : c === 'high' ? 2 : 1;
  const cd = confRank(b.confidence) - confRank(a.confidence);
  if (cd !== 0) return cd;
  if (b.score !== a.score) return b.score - a.score;
  return (b.bitrateKbps || 0) - (a.bitrateKbps || 0);
}

export async function nativeResolveFullTrack(
  artist: string,
  title: string,
  targetDuration: number,
  allowLive = false,
  excludeSource?: string,
  meta?: NativeMatchMeta
): Promise<NativeResolvedStream | null> {
  const skip = (src: string) => Boolean(excludeSource && excludeSource === src);

  // Evaluate ALL fast sources (SoundCloud + Dailymotion + Hearthis + PeerTube + Audius + Audio.com)
  // within a 5.5s soft deadline on mobile networks (1.8s early exit once an exact studio match arrives).
  const collected: NativeResolvedStream[] = [];
  const fastResult = await new Promise<NativeResolvedStream | null>((resolve) => {
    let settled = 0;
    let done = false;
    const totalSources = 6;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(softTimer);
      clearTimeout(exactTimer);
      if (collected.length === 0) {
        resolve(null);
        return;
      }
      collected.sort(compareResolvedStreams);
      resolve(collected[0]);
    };

    let exactGraceElapsed = false;

    const softTimer = setTimeout(() => {
      if (collected.length > 0) finish();
    }, 5500);

    const exactTimer = setTimeout(() => {
      exactGraceElapsed = true;
      if (collected.some((c) => !c.isRemix && c.confidence === 'exact')) {
        finish();
      }
    }, 1800);

    const handle = (cand: NativeResolvedStream | null) => {
      if (done) return;
      settled += 1;
      if (cand && !skip(cand.source)) {
        collected.push(cand);
        // Short-circuit immediately on verified ISRC/MBID exact match, or exact studio match after 1.8s grace
        if ((cand.isrcMatch && !cand.isRemix) || (exactGraceElapsed && !cand.isRemix && cand.confidence === 'exact')) {
          finish();
          return;
        }
      }
      if (settled >= totalSources) {
        finish();
      }
    };

    void (skip('soundcloud')
      ? Promise.resolve(null)
      : resolveNativeSoundCloud(artist, title, targetDuration, allowLive, meta)
    ).then(handle, () => handle(null));
    void (skip('dailymotion')
      ? Promise.resolve(null)
      : resolveNativeDailymotion(artist, title, targetDuration, allowLive, meta)
    ).then(handle, () => handle(null));
    void (skip('hearthis')
      ? Promise.resolve(null)
      : resolveNativeHearthis(artist, title, targetDuration, allowLive, meta)
    ).then(handle, () => handle(null));
    void (skip('peertube')
      ? Promise.resolve(null)
      : resolveNativePeerTube(artist, title, targetDuration, allowLive, meta)
    ).then(handle, () => handle(null));
    void (skip('audius')
      ? Promise.resolve(null)
      : resolveNativeAudius(artist, title, targetDuration, allowLive, meta)
    ).then(handle, () => handle(null));
    void (skip('audiocom')
      ? Promise.resolve(null)
      : resolveNativeAudioCom(artist, title, targetDuration, allowLive, meta)
    ).then(handle, () => handle(null));
  });

  if (fastResult) return fastResult;

  // Fallback: Odysee/LBRY (MP4/audio) + Archive.org (MP3/M4A/OGG/Opus/FLAC) + ccMixter (direct MP3) in parallel
  const [odySettled, archSettled, cmSettled] = await Promise.allSettled([
    skip('odysee') ? Promise.resolve(null) : resolveNativeOdysee(artist, title, targetDuration, allowLive, meta),
    skip('archive') ? Promise.resolve(null) : resolveNativeArchive(artist, title, targetDuration, allowLive, meta),
    skip('ccmixter') ? Promise.resolve(null) : resolveNativeCcMixter(artist, title, targetDuration, allowLive, meta),
  ]);
  const fallback = [
    odySettled.status === 'fulfilled' ? odySettled.value : null,
    archSettled.status === 'fulfilled' ? archSettled.value : null,
    cmSettled.status === 'fulfilled' ? cmSettled.value : null,
  ].filter((x): x is NativeResolvedStream => Boolean(x && !skip(x.source)));

  if (fallback.length === 0) return null;
  fallback.sort(compareResolvedStreams);
  return fallback[0];
}
