export function matchesMashupDuration(seconds: number, expectedMs: number): boolean {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 600) return false;
  if (!expectedMs) return true;
  const expected = expectedMs / 1000;
  // Allow minor extra padding on full recordings. Keep the strict cutoff for short reads.
  const extra = Math.min(4, Math.max(1.5, expected * 0.02));
  return seconds >= expected - 1.5 && seconds <= expected + extra;
}

type Candidate = { videoId: string; match: boolean; kind: string; durationSec: number; score: number };

export function rankMashupSources<T extends Candidate>(items: T[], ms: number, excluded?: string): T[] {
  const distance = (item: T) => Math.abs(item.durationSec - ms / 1000);
  return items.filter(item => item.match && item.kind === 'audio' && item.videoId &&
    item.videoId !== excluded && ms > 0 && matchesMashupDuration(item.durationSec, ms))
    .sort((a,b) => distance(a) - distance(b) || b.score - a.score);
}

export function plausibleFullEdition(seconds: number, ms: number) {
  const expected = ms / 1000;
  return seconds >= 45 && seconds <= 600 && expected >= 90 &&
    Math.abs(seconds - expected) <= Math.min(16, expected * 0.065);
}
