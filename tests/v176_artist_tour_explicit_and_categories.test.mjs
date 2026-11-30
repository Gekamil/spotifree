import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('v176: Artist Tour Dates, Explicit Badge, Non-Shrinking Cards and Full Categories', () => {
  const explicitBadgeSource = fs.readFileSync(path.resolve('src/components/common/ExplicitBadge.tsx'), 'utf8');
  const artistTourSectionSource = fs.readFileSync(path.resolve('src/components/common/ArtistTourSection.tsx'), 'utf8');
  const artistTourServiceSource = fs.readFileSync(path.resolve('src/services/artistTourService.ts'), 'utf8');
  const browseCategoriesSource = fs.readFileSync(path.resolve('src/data/browseCategories.ts'), 'utf8');
  const dailyCategoryHubSource = fs.readFileSync(path.resolve('src/services/dailyCategoryHub.ts'), 'utf8');
  const storeSource = fs.readFileSync(path.resolve('src/store/useSpotifyDataStore.ts'), 'utf8');
  const artistSectionsSource = fs.readFileSync(path.resolve('src/components/common/ArtistDiscoverySections.tsx'), 'utf8');
  const desktopPlaylistViewSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopPlaylistView.tsx'), 'utf8');
  const desktopShelfCarouselSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopShelfCarousel.tsx'), 'utf8');
  const desktopSearchViewSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopSearchView.tsx'), 'utf8');
  const desktopPlayerSource = fs.readFileSync(path.resolve('src/components/desktop/DesktopPlayer.tsx'), 'utf8');
  const mobilePlaylistViewSource = fs.readFileSync(path.resolve('src/components/mobile/MobilePlaylistView.tsx'), 'utf8');
  const mobileSearchViewSource = fs.readFileSync(path.resolve('src/components/mobile/MobileSearchView.tsx'), 'utf8');
  const mobileMiniPlayerSource = fs.readFileSync(path.resolve('src/components/mobile/MobileMiniPlayer.tsx'), 'utf8');
  const mobileNowPlayingModalSource = fs.readFileSync(path.resolve('src/components/mobile/MobileNowPlayingModal.tsx'), 'utf8');
  const audioControllerSource = fs.readFileSync(path.resolve('src/components/common/AudioController.tsx'), 'utf8');

  it('1. Strict Zero-Emoji Rule: No emojis anywhere in code or comments', () => {
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{1F1E6}-\u{1F1FF}\u{1FA70}-\u{1FAFF}]/u;
    const files = [
      explicitBadgeSource,
      artistTourSectionSource,
      artistTourServiceSource,
      browseCategoriesSource,
      dailyCategoryHubSource,
      storeSource,
      artistSectionsSource,
      desktopPlaylistViewSource,
      desktopShelfCarouselSource,
      desktopSearchViewSource,
      desktopPlayerSource,
      mobilePlaylistViewSource,
      mobileSearchViewSource,
      mobileMiniPlayerSource,
      mobileNowPlayingModalSource,
      audioControllerSource,
    ];

    files.forEach((fileContent, index) => {
      assert.strictEqual(emojiRegex.test(fileContent), false, `File index ${index} must not contain emojis`);
    });
  });

  it('2. Explicit Badge: Component and detection utility', () => {
    assert.ok(explicitBadgeSource.includes('export const ExplicitBadge'), 'Must export ExplicitBadge');
    assert.ok(explicitBadgeSource.includes('export function isExplicitTrack'), 'Must export isExplicitTrack');
    assert.ok(explicitBadgeSource.includes("bg-white/20"), 'Must use Spotify dark pill styling');

    // Integration in desktop and mobile components
    assert.ok(desktopShelfCarouselSource.includes('<ExplicitBadge'), 'Desktop shelf carousel must use ExplicitBadge');
    assert.ok(desktopPlaylistViewSource.includes('<ExplicitBadge'), 'Desktop playlist view must use ExplicitBadge');
    assert.ok(desktopPlayerSource.includes('<ExplicitBadge'), 'Desktop player must use ExplicitBadge');
    assert.ok(desktopSearchViewSource.includes('<ExplicitBadge'), 'Desktop search view must use ExplicitBadge');
    assert.ok(mobilePlaylistViewSource.includes('<ExplicitBadge'), 'Mobile playlist view must use ExplicitBadge');
    assert.ok(mobileSearchViewSource.includes('<ExplicitBadge'), 'Mobile search view must use ExplicitBadge');
    assert.ok(mobileMiniPlayerSource.includes('<ExplicitBadge'), 'Mobile mini player must use ExplicitBadge');
    assert.ok(mobileNowPlayingModalSource.includes('<ExplicitBadge'), 'Mobile now playing modal must use ExplicitBadge');
  });

  it('3. Artist Tour Dates ("De gira"): Authentic upcoming concert schedule', () => {
    assert.ok(artistTourServiceSource.includes('fetchArtistConcerts'), 'Must export fetchArtistConcerts');
    assert.ok(artistTourServiceSource.includes('Santo Domingo'), 'Milo J tour dates must include Santo Domingo');
    assert.ok(artistTourServiceSource.includes('Miami Beach'), 'Milo J tour dates must include Miami Beach');
    assert.ok(artistTourServiceSource.includes('Brooklyn'), 'Milo J tour dates must include Brooklyn');
    assert.ok(artistTourSectionSource.includes('Ver los próximos conciertos'), 'Must include view all concerts trigger');
    assert.ok(desktopPlaylistViewSource.includes('<ArtistTourSection'), 'Desktop playlist view must embed ArtistTourSection');
    assert.ok(artistSectionsSource.includes('<ArtistTourSection'), 'Mobile artist discovery must embed ArtistTourSection');
  });

  it('4. Artist Profile Responsive Sizing: Fixed-width non-shrinking horizontal shelves', () => {
    // Discography section must use w-[180px] min-w-[180px] shrink-0
    assert.ok(artistSectionsSource.includes('w-[180px] min-w-[180px] shrink-0'), 'Artist discography cards must not shrink');
    assert.ok(artistSectionsSource.includes('overflow-x-auto'), 'Artist discography must scroll horizontally');

    // "Fans también escuchan" must also be a horizontal scroll container with fixed size
    assert.ok(desktopPlaylistViewSource.includes('w-[180px] min-w-[180px] shrink-0'), 'Artist similar cards must not shrink');
    assert.ok(desktopPlaylistViewSource.includes('overflow-x-auto'), 'Artist similar row must scroll horizontally');
  });

  it('5. Multilingual Guest Mode: Rich international shelves and playlists', () => {
    assert.ok(storeSource.includes('Éxitos internacionales'), 'Store must contain international hits shelf');
    assert.ok(storeSource.includes('Top listas y rankings mundiales'), 'Store must contain worldwide rankings shelf');
    assert.ok(storeSource.includes('Hits francophones & Europe'), 'Store must contain francophone & European shelf');
    assert.ok(storeSource.includes("title: 'Top 50: USA'") || storeSource.includes("name: 'Top 50: USA'"), 'Store must contain Top 50 USA');
    assert.ok(storeSource.includes("title: 'Top 50: France'") || storeSource.includes("name: 'Top 50: France'"), 'Store must contain Top 50 France');
    assert.ok(storeSource.includes("Top 50: United Kingdom"), 'Store must contain Top 50 United Kingdom');
  });

  it('6. Full Browse Categories Catalogue: All 38 Spotify categories supported with dynamic contents', () => {
    assert.ok(browseCategoriesSource.includes("id: 'cat-latina'"), 'Categories must include latina');
    assert.ok(browseCategoriesSource.includes("id: 'cat-pop'"), 'Categories must include pop');
    assert.ok(browseCategoriesSource.includes("id: 'cat-rock'"), 'Categories must include rock');
    assert.ok(browseCategoriesSource.includes("id: 'cat-hiphop'"), 'Categories must include hiphop');
    assert.ok(browseCategoriesSource.includes("id: 'cat-rnb'"), 'Categories must include rnb');
    assert.ok(browseCategoriesSource.includes("id: 'cat-dormir'"), 'Categories must include dormir');
    assert.ok(browseCategoriesSource.includes("id: 'cat-chill'"), 'Categories must include chill');
    assert.ok(browseCategoriesSource.includes("id: 'cat-concentracion'"), 'Categories must include concentracion');
    assert.ok(browseCategoriesSource.includes("id: 'cat-entrenar'"), 'Categories must include entrenar');
    assert.ok(browseCategoriesSource.includes("id: 'cat-fiesta'"), 'Categories must include fiesta');
    assert.ok(browseCategoriesSource.includes("id: 'cat-coche'"), 'Categories must include coche');
    assert.ok(browseCategoriesSource.includes("id: 'cat-clasica'"), 'Categories must include clasica');
    assert.ok(browseCategoriesSource.includes("id: 'cat-jazz'"), 'Categories must include jazz');
    assert.ok(browseCategoriesSource.includes("id: 'cat-metal'"), 'Categories must include metal');
    assert.ok(browseCategoriesSource.includes("id: 'cat-gaming'"), 'Categories must include gaming');

    assert.ok(dailyCategoryHubSource.includes("'cat-hiphop':"), 'dailyCategoryHub must have hiphop searches');
    assert.ok(dailyCategoryHubSource.includes("'cat-rnb':"), 'dailyCategoryHub must have rnb searches');
    assert.ok(dailyCategoryHubSource.includes("'cat-dormir':"), 'dailyCategoryHub must have dormir searches');
    assert.ok(dailyCategoryHubSource.includes("'cat-coche':"), 'dailyCategoryHub must have coche searches');

    assert.ok(desktopSearchViewSource.includes('officialCategories = BROWSE_CATEGORIES') && desktopSearchViewSource.includes('officialCategories.map'), 'Desktop search view must map over full BROWSE_CATEGORIES');
  });

  it('7. Native Continuous Background Playback: Music does not pause when exiting app', () => {
    // When minimizing the app, do NOT call markInterruptedBySystem
    assert.strictEqual(
      audioControllerSource.includes("if (!isActive) {\n            if (usePlayerStore.getState().isPlaying) {\n              audioEngine.markInterruptedBySystem();"),
      false,
      'Must not pause playback when app goes to background'
    );
    assert.ok(
      audioControllerSource.includes('// When !isActive (app minimized/backgrounded), do NOT pause audio.'),
      'Must maintain background playback comment'
    );
  });
});
