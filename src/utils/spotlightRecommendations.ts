import { getListeningHistory } from '../services/listeningHistory';

export interface SpotlightShelfLike<TCard = any> {
  id: string;
  prefix?: string;
  title: string;
  type?: string;
  cards: TCard[];
}

export interface DynamicSpotlightPick<TCard = any> {
  label: string;
  card: TCard;
  sourceShelfId: string;
}

export interface SelectSpotlightOptions {
  maxPicks: number;
  minCarouselRemainder?: number;
  sessionSeed?: number;
  dateKey?: string;
  recentArtists?: string[];
  defaultLabel?: string;
  primaryLabel?: string;
  skipArtistShelves?: boolean;
}

const PERSONALIZED_SHELF_WEIGHTS: Record<string, number> = {
  'sf-algo-daily': 90,
  'sf-recent-radios': 85,
  'sf-inspired-shelves': 80,
  'sf-top-mixes': 78,
  'made_for': 75,
  'discover': 70,
  'recs': 68,
};

function normalizeText(value?: string | null): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createSpotlightSessionSeed(): number {
  if (typeof window !== 'undefined') {
    const existing = (window as any).__spotifreeSpotlightSeed;
    if (typeof existing === 'number' && Number.isFinite(existing)) {
      return existing;
    }
    const seed = ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || 1337;
    (window as any).__spotifreeSpotlightSeed = seed;
    return seed;
  }
  return 1337;
}

function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function scoreShelfForSpotlight(shelf: SpotlightShelfLike): number {
  const idLower = normalizeText(shelf.id);
  const fullTitle = normalizeText(`${shelf.prefix || ''} ${shelf.title || ''}`);
  let score = PERSONALIZED_SHELF_WEIGHTS[idLower] || 0;

  if (score === 0) {
    if (fullTitle.includes('para ti') || fullTitle.includes('for you')) score += 65;
    if (fullTitle.includes('basad') || fullTitle.includes('escuchado') || fullTitle.includes('listening')) score += 60;
    if (fullTitle.includes('recomend') || fullTitle.includes('descubr') || fullTitle.includes('discover')) score += 55;
    if (fullTitle.includes('radio') || fullTitle.includes('mix')) score += 45;
    if (fullTitle.includes('favorit') || fullTitle.includes('tu gusto')) score += 40;
  }

  // Slight natural boost for shorter curated recommendation sections (3-10 cards)
  if (shelf.cards.length >= 1 && shelf.cards.length <= 2) score += 25;
  else if (shelf.cards.length <= 12) score += 10;

  return score;
}

function collectRecentArtistTokens(overrideArtists?: string[]): string[] {
  const tokens = new Set<string>();
  for (const name of overrideArtists || []) {
    const norm = normalizeText(name);
    if (norm.length >= 2) tokens.add(norm);
  }
  if (tokens.size === 0 && typeof window !== 'undefined') {
    try {
      const history = getListeningHistory();
      for (const item of history.slice(0, 20)) {
        const artistName =
          item.track?.artists?.[0]?.name ||
          (item.subtitle?.includes('•') ? item.subtitle.split('•').pop() : item.subtitle) ||
          item.name;
        const norm = normalizeText(artistName);
        if (norm.length >= 2 && norm !== 'playlist' && norm !== 'spotify') {
          tokens.add(norm);
        }
      }
    } catch {}
  }
  return Array.from(tokens).slice(0, 16);
}

/**
 * Dynamically selects personalized Spotlight ("Especialmente para ti") cards from
 * recommendation shelves instead of slicing a fixed deterministic index.
 * Returns both the selected picks and updated shelves with promoted cards removed
 * (when enough cards remain) so Home never renders duplicate cards.
 */
export function selectDynamicSpotlightPicks<TCard extends { id?: string; title?: string; subtitle?: string }>(
  shelves: SpotlightShelfLike<TCard>[],
  options: SelectSpotlightOptions
): {
  picks: DynamicSpotlightPick<TCard>[];
  updatedShelves: SpotlightShelfLike<TCard>[];
} {
  const {
    maxPicks,
    minCarouselRemainder = 3,
    sessionSeed = createSpotlightSessionSeed(),
    dateKey = getTodayDateKey(),
    recentArtists,
    defaultLabel = 'Especialmente para ti',
    primaryLabel = 'Basadas en lo escuchado recientemente',
    skipArtistShelves = true,
  } = options;

  const cloned: SpotlightShelfLike<TCard>[] = shelves.map((s) => ({
    ...s,
    cards: Array.isArray(s.cards) ? [...s.cards] : [],
  }));

  if (maxPicks <= 0 || cloned.length === 0) {
    return { picks: [], updatedShelves: cloned };
  }

  const artistTokens = collectRecentArtistTokens(recentArtists);
  const usedIds = new Set<string>();
  const picks: DynamicSpotlightPick<TCard>[] = [];

  // 1. Always promote existing short (1-2 card) dedicated spotlight shelves first
  const consumedIndices = new Set<number>();
  for (let i = 0; i < cloned.length && picks.length < maxPicks; i++) {
    const sh = cloned[i];
    if (!sh || sh.cards.length === 0 || sh.cards.length > 2) continue;
    if (skipArtistShelves && (sh.id.includes('artist') || sh.type === 'artist')) continue;
    const shelfLabel = [sh.prefix, sh.title].filter(Boolean).join(' ') || defaultLabel;
    for (const card of sh.cards) {
      if (!card?.id || usedIds.has(card.id)) continue;
      usedIds.add(card.id);
      picks.push({ label: shelfLabel, card, sourceShelfId: sh.id });
      if (picks.length >= maxPicks) break;
    }
    consumedIndices.add(i);
  }

  // 2. Dynamically rank & rotate recommendation candidates from multi-card shelves
  interface Candidate {
    shelfIndex: number;
    shelf: SpotlightShelfLike<TCard>;
    card: TCard;
    score: number;
  }

  const candidates: Candidate[] = [];
  for (let i = 0; i < cloned.length; i++) {
    if (consumedIndices.has(i)) continue;
    const sh = cloned[i];
    if (!sh || sh.cards.length < Math.max(4, minCarouselRemainder + 1)) continue;
    if (skipArtistShelves && (sh.id.includes('artist') || sh.type === 'artist')) continue;

    const shelfBaseScore = scoreShelfForSpotlight(sh);
    for (let cIdx = 0; cIdx < sh.cards.length; cIdx++) {
      const card = sh.cards[cIdx];
      if (!card?.id || !card?.title || usedIds.has(card.id)) continue;

      const cardText = normalizeText(`${card.title} ${card.subtitle || ''}`);
      let personalBoost = 0;
      for (const tok of artistTokens) {
        if (tok.length >= 3 && cardText.includes(tok)) {
          personalBoost += 35;
          break;
        }
      }

      // Dynamic pseudo-random rotation jitter driven by sessionSeed + dateKey + card id
      const jitter = (hashString(`${sessionSeed}:${dateKey}:${sh.id}:${card.id}:${cIdx}`) % 1000) / 1000;
      const totalScore = shelfBaseScore + personalBoost + jitter * 48;
      candidates.push({ shelfIndex: i, shelf: sh, card, score: totalScore });
    }
  }

  // Sort highest recommendation+rotation score first, while avoiding taking all picks from one shelf unless needed
  candidates.sort((a, b) => b.score - a.score);

  const picksPerShelf = new Map<number, number>();
  const removedByShelf = new Map<number, Set<string>>();

  const tryPickCandidate = (cand: Candidate, allowSameShelf: boolean) => {
    if (picks.length >= maxPicks) return;
    if (!cand.card.id || usedIds.has(cand.card.id)) return;
    const sh = cloned[cand.shelfIndex];
    if (!sh) return;
    const removedSet = removedByShelf.get(cand.shelfIndex) || new Set<string>();
    const remainingCount = sh.cards.length - removedSet.size;
    if (remainingCount <= minCarouselRemainder) return;

    const alreadyFromShelf = picksPerShelf.get(cand.shelfIndex) || 0;
    if (!allowSameShelf && alreadyFromShelf >= 1) return;

    usedIds.add(cand.card.id);
    removedSet.add(cand.card.id);
    removedByShelf.set(cand.shelfIndex, removedSet);
    picksPerShelf.set(cand.shelfIndex, alreadyFromShelf + 1);

    const originText = [sh.prefix, sh.title].filter(Boolean).join(' ').trim();
    const label =
      picks.length === 0 && (normalizeText(originText).includes('escuchado') || normalizeText(originText).includes('basad') || artistTokens.length > 0)
        ? primaryLabel
        : defaultLabel;

    picks.push({
      label,
      card: cand.card,
      sourceShelfId: sh.id,
    });
  };

  // First pass: diversify across distinct recommended shelves
  for (const cand of candidates) {
    if (picks.length >= maxPicks) break;
    tryPickCandidate(cand, false);
  }
  // Second pass: fill remaining slots if fewer than maxPicks distinct shelves qualified
  for (const cand of candidates) {
    if (picks.length >= maxPicks) break;
    tryPickCandidate(cand, true);
  }

  const updatedShelves: SpotlightShelfLike<TCard>[] = [];
  for (let idx = 0; idx < cloned.length; idx++) {
    if (consumedIndices.has(idx)) continue;
    const sh = cloned[idx];
    const removed = removedByShelf.get(idx);
    if (!removed || removed.size === 0) {
      updatedShelves.push(sh);
    } else {
      updatedShelves.push({
        ...sh,
        cards: sh.cards.filter((c) => !c?.id || !removed.has(c.id)),
      });
    }
  }

  return { picks, updatedShelves };
}
