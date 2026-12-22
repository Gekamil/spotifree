import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('v209: Sequential (off) and Normal Shuffle (all) Never Refill Playlist Queue', () => {
  const playerStoreSrc = fs.readFileSync(path.join(ROOT, 'src/store/usePlayerStore.ts'), 'utf8');
  const mobileModalSrc = fs.readFileSync(path.join(ROOT, 'src/components/mobile/MobileNowPlayingModal.tsx'), 'utf8');

  it('nextTrack only triggers recommendation refill in smart shuffle and stops cleanly at playlist end for off/all', () => {
    const nextTrackStart = playerStoreSrc.indexOf('nextTrack: () => {');
    const nextTrackEnd = playerStoreSrc.indexOf('triggerAutoplaySimilar:', nextTrackStart);
    assert.ok(nextTrackStart >= 0 && nextTrackEnd > nextTrackStart);

    const nextTrackBody = playerStoreSrc.slice(nextTrackStart, nextTrackEnd);
    assert.ok(
      nextTrackBody.includes("activeShuffleMode === 'smart' && currentTrack && isActuallyAtEndOfQueue"),
      'nextTrack must gate triggerAutoplaySimilar strictly to shuffleMode === smart'
    );
    assert.equal(
      nextTrackBody.includes('playlists.findIndex'),
      false,
      'nextTrack must not jump across unrelated user playlists at playlist end'
    );
    assert.ok(
      nextTrackBody.includes('set({ isPlaying: false, progressMs: 0 });'),
      'nextTrack must stop playback cleanly at end of playlist when repeat is off and shuffleMode !== smart'
    );
  });

  it('async recommendation injectors abort when shuffleMode !== smart or context switches during fetch', () => {
    for (const [startToken, endToken] of [
      ['triggerAutoplaySimilar: async (', 'triggerSmartShuffleRecommendation: async ('],
      ['triggerSmartShuffleRecommendation: async (', 'populateSmartShuffleRecommendations: async ('],
      ['populateSmartShuffleRecommendations: async (', 'getNextTrack: (): Track | null => {'],
    ]) {
      const startIdx = playerStoreSrc.indexOf(startToken);
      const endIdx = playerStoreSrc.indexOf(endToken, startIdx);
      assert.ok(startIdx >= 0 && endIdx > startIdx, `Missing ${startToken}`);
      const slice = playerStoreSrc.slice(startIdx, endIdx);
      assert.ok(
        slice.includes("if (get().shuffleMode !== 'smart') return;"),
        `${startToken} must abort immediately when shuffleMode !== smart`
      );
      assert.ok(
        slice.includes("if (get().shuffleMode !== 'smart' || get().currentContextId !== startContextId) return;") ||
          (slice.includes("get().shuffleMode === 'smart'") && slice.includes('get().currentContextId === startContextId') && slice.includes('if (!stillActive()) return;')),
        `${startToken} must re-check shuffleMode and currentContextId after async calls`
      );
    }
  });

  it('playTrack and hydratePlaybackSession strip injected tracks whenever shuffleMode !== smart', () => {
    const playTrackIdx = playerStoreSrc.lastIndexOf('  playTrack: (');
    const hydrateIdx = playerStoreSrc.lastIndexOf('  hydratePlaybackSession: (');
    const nextIdx = playerStoreSrc.lastIndexOf('  nextTrack: () => {');
    assert.ok(playTrackIdx >= 0 && hydrateIdx > playTrackIdx && nextIdx > hydrateIdx);

    const playTrackSlice = playerStoreSrc.slice(playTrackIdx, hydrateIdx);
    assert.ok(
      playTrackSlice.includes("state.shuffleMode === 'smart' || !isSmartOrInjectedTrack(t)"),
      'playTrack must strip leftover smart/autoplay tracks when shuffleMode !== smart'
    );

    const hydrateSlice = playerStoreSrc.slice(hydrateIdx, nextIdx);
    assert.ok(
      hydrateSlice.includes("shuffleMode === 'smart' || !isSmartOrInjectedTrack(t)"),
      'hydratePlaybackSession must strip injected tracks when restoring off/all mode'
    );
  });

  it('MobileNowPlayingModal distinguishes smart shuffle recommendations from normal playlist end', () => {
    assert.ok(
      mobileModalSrc.includes('Has llegado al final de las canciones de esta lista.'),
      'Queue modal must accurately report end of playlist when shuffleMode !== smart'
    );
  });

  it('maintains strict Zero-Emoji rule in v209 test and usePlayerStore', () => {
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    const testSrc = fs.readFileSync(path.join(ROOT, 'tests/v209_shuffle_off_no_refill.test.mjs'), 'utf8');
    assert.equal(emojiRe.test(testSrc), false, 'v209 test must contain zero emojis');
    assert.equal(emojiRe.test(playerStoreSrc), false, 'usePlayerStore.ts must contain zero emojis');
  });
});
