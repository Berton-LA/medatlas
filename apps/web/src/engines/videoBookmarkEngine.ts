import { wholeSeconds } from './wholeSeconds';
import type {
  BookmarkTag,
  TranscriptSegment,
  VideoBookmark,
} from '../types/models';
import { generateEventId } from './syncEngine';

/**
 * Format seconds into HH:MM:SS (supports lectures exceeding 1 hour).
 */
export function formatTimestamp(totalSeconds: number): string {
  const safe = wholeSeconds(totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/**
 * Parse timestamps including >1 hour formats: "01:12:34.500", "01:12:34,500", "42:18", or "125".
 */
export function parseTimestampToSeconds(raw: string): number {
  const trimmed = raw.trim().replace(',', '.');
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.floor(parseFloat(trimmed)));
  }
  const parts = trimmed.split(':').map((p) => parseFloat(p));
  if (parts.some((p) => Number.isNaN(p))) {
    throw new Error(`無法解析時間戳格式：${raw}`);
  }
  if (parts.length === 3) {
    return Math.max(0, Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]));
  }
  if (parts.length === 2) {
    return Math.max(0, Math.floor(parts[0] * 60 + parts[1]));
  }
  throw new Error(`無法解析時間戳格式：${raw}`);
}

/**
 * Compute replay jump-back start time from a bookmark.
 * Spec: default rewind 10 seconds, minimum 0.
 */
export function computeBookmarkReplayStartSec(timestampSec: number, rewindSec = 10): number {
  return Math.max(0, Math.floor(timestampSec) - rewindSec);
}

/**
 * Create a one-hand "記下此刻" video bookmark without requiring typing first.
 */
export function createQuickBookmark(params: {
  videoId: string;
  timestampSec: number;
  tag: BookmarkTag;
  materialId?: string;
  pageNum?: number;
  knowledgePointIds?: string[];
  note?: string;
  inkSnapshotNote?: string;
}): VideoBookmark {
  return {
    id: generateEventId('bmk'),
    eventId: generateEventId('evt_bmk'),
    videoId: params.videoId,
    timestampSec: Math.max(0, Math.floor(params.timestampSec)),
    materialId: params.materialId,
    pageNum: params.pageNum,
    knowledgePointIds: params.knowledgePointIds ?? [],
    tag: params.tag,
    note: params.note?.trim() ?? '',
    inkSnapshotNote: params.inkSnapshotNote,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Parse authorized user-imported VTT or SRT subtitles preserving Traditional Chinese,
 * English medical terms, abbreviations, and >1 hour timestamps.
 */
export function parseAuthorizedVttOrSrt(rawText: string): TranscriptSegment[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const segments: TranscriptSegment[] = [];
  const timeRangeRegex =
    /^(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}|\d{1,2}:\d{2}(?::\d{2})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}|\d{1,2}:\d{2}(?::\d{2})?)/;

  let i = 0;
  let seq = 1;
  while (i < lines.length) {
    const line = lines[i].trim();
    const match = line.match(timeRangeRegex);
    if (match) {
      const exact=(t:string)=>parseTimestampToSeconds(t)+Number('0.'+(t.split(/[.,]/)[1]||0));
      const startSec = exact(match[1]);
      const endSec = exact(match[2]);
      const textLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== '') {
        // Strip VTT tags like <c> while preserving medical terms & symbols
        textLines.push(lines[i].trim().replace(/<[^>]+>/g, ''));
        i += 1;
      }
      const joined = textLines.join(' ').trim();
      if (joined) {
        segments.push({
          id: `seg_${seq++}`,
          startSec,
          endSec,
          textOriginal: joined,
          source: 'manual_vtt_srt',
          needsReview: false,
        });
      }
    } else {
      i += 1;
    }
  }
  return segments;
}
