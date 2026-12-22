import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('v172: Karaoke Validation, Exit Continuity & Community Audio Sources', () => {
  const audioEngineSource = fs.readFileSync(path.resolve('src/services/audioEngine.ts'), 'utf8');
  const useKaraokeSource = fs.readFileSync(path.resolve('src/utils/useKaraokeMode.ts'), 'utf8');
  const musicFallbackSource = fs.readFileSync(path.resolve('api/_lib/musicFallback.js'), 'utf8');
  const audioApiSource = fs.readFileSync(path.resolve('api/audio.js'), 'utf8');
  const audioSheetSource = fs.readFileSync(path.resolve('src/components/common/AudioSourceSheet.tsx'), 'utf8');

  it('1. Strict Zero-Emoji Rule: No emojis anywhere in modified code, tests or comments', () => {
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
    assert.strictEqual(emojiRegex.test(audioEngineSource), false, 'audioEngine must not contain emojis');
    assert.strictEqual(emojiRegex.test(useKaraokeSource), false, 'useKaraokeMode must not contain emojis');
    assert.strictEqual(emojiRegex.test(musicFallbackSource), false, 'musicFallback must not contain emojis');
    assert.strictEqual(emojiRegex.test(audioApiSource), false, 'audioApi must not contain emojis');
    assert.strictEqual(emojiRegex.test(audioSheetSource), false, 'AudioSourceSheet must not contain emojis');
  });

  it('2. Karaoke Visibility Guard: Microphone button only appears when authentic instrumental source exists', () => {
    assert.ok(
      useKaraokeSource.includes('const hasInstrumental = Boolean(state.instrumental?.sourceId);'),
      'useKaraokeMode must check instrumental existence via sourceId'
    );
    assert.ok(
      useKaraokeSource.includes('available: hasInstrumental,'),
      'useKaraokeMode available flag must strictly equal hasInstrumental'
    );
    assert.ok(
      !useKaraokeSource.includes('available: true, // Always available'),
      'useKaraokeMode must never force available to true unconditionally'
    );
  });

  it('3. Instrumental Candidate Scoring: Enforces artist matching and avoids mismatch tracks', () => {
    assert.ok(
      musicFallbackSource.includes('const significantArtistTokens = artistTokens.filter((tok) => tok.length >= 2);'),
      'musicFallback must filter significant artist tokens'
    );
    assert.ok(
      musicFallbackSource.includes('if (titleTokens.length <= 3) {'),
      'musicFallback must disqualify artist-mismatched candidates on short song titles'
    );
    assert.ok(
      musicFallbackSource.includes('return { matched: false, score: -999 };'),
      'musicFallback must reject mismatched candidates'
    );
  });

  it('4. Karaoke Exit Continuity: Resumes primary deck volume and playback without silence', () => {
    assert.ok(
      audioEngineSource.includes('if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused && typeof activeYt.playVideo === \'function\')'),
      'setKaraokeLevel must ensure active YouTube player is playing when returning to 100 percent'
    );
    assert.ok(
      audioEngineSource.includes('if (usePlayerStore.getState().isPlaying && !this.isExplicitlyPaused && this.audio.paused)'),
      'setKaraokeLevel must ensure HTML5 audio resumes when returning to 100 percent'
    );
    assert.ok(
      audioEngineSource.includes('activeYt.setVolume(Math.round(masterVol * 100));'),
      'setKaraokeLevel must restore primary YouTube deck to full master volume'
    );
  });

  it('5. Resilient Audio Source Switching: Supports HTML5 targets and prevents silence in vehicles', () => {
    assert.ok(
      audioEngineSource.includes('const isHtml5Target ='),
      'switchSource must detect HTML5 audio targets'
    );
    assert.ok(
      audioEngineSource.includes('const shouldPlay = !this.isExplicitlyPaused;'),
      'switchSource must automatically trigger playback upon source change'
    );
    assert.ok(
      audioEngineSource.includes('this.retrySameVideo(target)') &&
        audioEngineSource.includes('this.ytPlayer.loadVideoById({videoId:id, startSeconds:start})'),
      'A stalled manual selection must keep the requested video and timestamp'
    );
  });

  it('6. Community Audio Source Persistence: Saves overrides and serves them globally', () => {
    assert.ok(
      audioEngineSource.includes('export async function saveCommunitySource('),
      'audioEngine must export saveCommunitySource for community-wide sharing'
    );
    assert.ok(
      audioApiSource.includes('action === \'override\' || action === \'set-override\''),
      'audio API must expose override endpoint'
    );
    assert.ok(
      audioApiSource.includes('getCommunitySource(reqTrackId, q)'),
      'audio API resolve must prioritize community-saved sources for all users'
    );
    assert.ok(
      audioApiSource.includes('src/data/communityAudioSources.json'),
      'audio API must persist community sources to communityAudioSources.json'
    );
  });
});
