/**
 * Curated registry of iconic mixtapes, sample-blocked releases, bootlegs, and
 * unreleased albums that do not exist on official Spotify/Deezer catalogs.
 * Shared verbatim by both Vite web/APK client and Vercel serverless endpoints.
 */

export function normalizeUnofficialKey(str = '') {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\$/g, 's')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const t = (name, durationSec = 200, extraArtists = []) => ({ name, durationSec, extraArtists });

export const UNOFFICIAL_RELEASES = [
  {
    id: 'alb-unrel-frank-ocean-nostalgia-ultra',
    slug: 'nostalgia-ultra',
    name: 'nostalgia, ULTRA.',
    artist: 'Frank Ocean',
    artistAliases: ['frank ocean'],
    year: '2011',
    releaseDate: '2011-02-16',
    recordType: 'album',
    fans: 580000,
    searchQuery: 'Frank Ocean nostalgia ultra',
    description: 'Mixtape debut de Frank Ocean (2011) no disponible en Spotify oficial. Incluye American Wedding, Strawberry Swing y Nature Feels.',
    tracks: [
      t('Strawberry Swing', 235),
      t('Novacane', 302),
      t('We All Try', 172),
      t("Bitches Talkin' (Metal Gear Solid)", 22),
      t('Songs for Women', 253),
      t('Lovecrimes', 240),
      t('Goldeneye', 34),
      t('There Will Be Tears', 195),
      t('Swim Good', 257),
      t('Dust', 154),
      t('American Wedding', 420),
      t('Soul Calibur', 42),
      t('Nature Feels', 223),
    ],
  },
  {
    id: 'alb-unrel-frank-ocean-endless',
    slug: 'endless',
    name: 'Endless',
    artist: 'Frank Ocean',
    artistAliases: ['frank ocean'],
    year: '2016',
    releaseDate: '2016-08-19',
    recordType: 'album',
    fans: 540000,
    searchQuery: 'Frank Ocean Endless full album',
    description: 'Álbum visual de Frank Ocean (2016) inédito en Spotify.',
    tracks: [
      t('Device Control (Intro)', 56),
      t('At Your Best (You Are Love)', 321),
      t('Alabama', 85),
      t('Mine', 32),
      t('U-N-I-T-Y', 174),
      t('Ambience 001: In a Certain Way', 12),
      t('Commes Des Garçons', 59),
      t('Ambience 002: Honeybaby', 9),
      t('Wither', 154),
      t('Hublots', 108),
      t('In Here Somewhere', 105),
      t('Slide On Me', 188),
      t('Sideways', 114),
      t('Florida', 75),
      t('Impietas / Deathwish (ASR)', 116),
      t('Rushes', 206),
      t('Rushes To', 132),
      t('Higgs', 219),
      t('Mitsubishi Sony', 146),
    ],
  },
  {
    id: 'alb-unrel-frank-ocean-unreleased-misc',
    slug: 'unreleased-misc',
    name: 'unreleased, MISC.',
    artist: 'Frank Ocean',
    artistAliases: ['frank ocean'],
    year: '2013',
    releaseDate: '2013-01-01',
    recordType: 'album',
    fans: 320000,
    searchQuery: 'Frank Ocean unreleased MISC Voodoo Blue Whale',
    description: 'Recopilación de temas inéditos y descartes de estudio de Frank Ocean.',
    tracks: [
      t('Voodoo', 97),
      t('Blue Whale', 194),
      t('Wiseman', 238),
      t('Summer Remains', 126),
      t("Pyrite (Fool's Gold)", 192),
      t('Golden Girl', 300, ['Tyler, the Creator']),
      t('Memrise', 116),
      t('Acura Integurl', 162),
    ],
  },
  {
    id: 'alb-unrel-kanye-west-yandhi',
    slug: 'yandhi',
    name: 'Yandhi',
    artist: 'Kanye West',
    artistAliases: ['kanye west', 'ye'],
    year: '2018',
    releaseDate: '2018-09-29',
    recordType: 'album',
    fans: 610000,
    searchQuery: 'Kanye West Yandhi full album',
    description: 'Álbum archivado de Kanye West (2018) reconstruido con sus filtraciones más famosas.',
    tracks: [
      t('Chakras', 228),
      t('The Storm', 196, ['XXXTENTACION', 'Kid Cudi']),
      t('Spread Your Wings', 182),
      t('New Body', 218, ['Nicki Minaj', 'Ty Dolla $ign']),
      t('80 Degrees (Hurricane)', 234, ['Ant Clemons']),
      t('Alien', 246, ['Kid Cudi', 'Young Thug']),
      t('Law of Attraction', 242),
      t('Sky City', 265, ['070 Shake', 'Desiigner']),
      t('Last Name (Slave Name)', 248),
      t('Cash to Burn', 192),
    ],
  },
  {
    id: 'alb-unrel-kanye-west-donda-2',
    slug: 'donda-2',
    name: 'Donda 2',
    artist: 'Kanye West',
    artistAliases: ['kanye west', 'ye'],
    year: '2022',
    releaseDate: '2022-02-23',
    recordType: 'album',
    fans: 410000,
    searchQuery: 'Kanye West Donda 2 full album',
    description: 'Edición Stem Player de Kanye West (2022) ausente de las plataformas tradicionales.',
    tracks: [
      t('True Love', 148, ['XXXTENTACION']),
      t('Broken Road', 100, ['Don Toliver']),
      t('Get Lost', 152),
      t('Too Easy', 178),
      t('Flowers', 171),
      t('Security', 136),
      t('We Did It Kid', 168, ['Baby Keem', 'Migos']),
      t('Pablo', 154, ['Travis Scott', 'Future']),
      t('Happy', 260, ['Future']),
      t('Selfish', 110, ['XXXTENTACION']),
      t('First Time in a Long Time', 184, ['Soulja Boy']),
    ],
  },
  {
    id: 'alb-unrel-kanye-west-good-fridays',
    slug: 'good-fridays',
    name: 'GOOD Fridays',
    artist: 'Kanye West',
    artistAliases: ['kanye west', 'ye'],
    year: '2010',
    releaseDate: '2010-12-15',
    recordType: 'album',
    fans: 370000,
    searchQuery: 'Kanye West GOOD Fridays Christian Dior Denim Flow',
    description: 'Serie semanal gratuita de Kanye West y GOOD Music de 2010.',
    tracks: [
      t('Christian Dior Denim Flow', 422, ['Kid Cudi', 'Pusha T', 'John Legend']),
      t('Good Friday', 310, ['Big Sean', 'Pusha T', 'Kid Cudi']),
      t('Lord Lord Lord', 360, ['Mos Def', 'Swizz Beatz', 'Raekwon']),
      t('Looking for Trouble', 284, ['Pusha T', 'CyHi the Prynce', 'Big Sean', 'J. Cole']),
      t("Don't Stop!", 222, ['Child Rebel Soldier']),
      t('Chain Heavy', 241),
      t('Take One for the Team', 238),
      t('Christmas in Harlem', 365, ['Teyana Taylor', 'Camron']),
    ],
  },
  {
    id: 'alb-unrel-travis-scott-owl-pharaoh',
    slug: 'owl-pharaoh',
    name: 'Owl Pharaoh',
    artist: 'Travis Scott',
    artistAliases: ['travis scott', 'travi$ scott'],
    year: '2013',
    releaseDate: '2013-05-21',
    recordType: 'album',
    fans: 520000,
    searchQuery: 'Travis Scott Owl Pharaoh mixtape',
    description: 'Mixtape debut de Travis Scott (2013) ausente en Spotify.',
    tracks: [
      t('Meadow Creek', 108),
      t('Bad Mood / Shit On You', 318),
      t('Upper Echelon', 244, ['T.I.', '2 Chainz']),
      t('Chaz Interlude', 98, ['Toro y Moi']),
      t('Uptown', 236, ['A$AP Ferg']),
      t('Hell of a Night', 194),
      t('Blocka La Flame', 218),
      t('Naked', 112),
      t('Dance on the Moon', 306, ['Theophilus London', 'Paul Wall']),
      t('16 Chapels', 180),
      t('Bandz', 240, ['Meek Mill']),
      t('MIA', 200),
      t('Drive', 312, ['James Fauntleroy']),
    ],
  },
  {
    id: 'alb-unrel-tyler-bastard',
    slug: 'bastard',
    name: 'Bastard',
    artist: 'Tyler, The Creator',
    artistAliases: ['tyler the creator', 'tyler, the creator'],
    year: '2009',
    releaseDate: '2009-12-25',
    recordType: 'album',
    fans: 510000,
    searchQuery: 'Tyler the Creator Bastard full album',
    description: 'Mixtape debut de Tyler, The Creator (2009) que originó Odd Future.',
    tracks: [
      t('Bastard', 369),
      t('Seven', 209),
      t('Odd Toddlers', 216, ['Casey Veggies']),
      t('French!', 243, ['Hodgy Beats']),
      t('Blow', 175),
      t('Pigs Fly', 215, ['Domo Genesis']),
      t('Parade', 143),
      t('Slow It Down', 188, ['Hodgy Beats']),
      t('AssMilk', 220, ['Earl Sweatshirt']),
      t('VCR / Wheels', 208),
      t('Session', 148, ['Hodgy Beats', 'Mike G', 'BrandUn DeShay']),
      t('Sarah', 287),
      t('Jack and the Beanstalk', 231),
      t('Tina', 187),
      t('Inglorious', 245),
    ],
  },
  {
    id: 'alb-unrel-death-grips-exmilitary',
    slug: 'exmilitary',
    name: 'Exmilitary',
    artist: 'Death Grips',
    artistAliases: ['death grips'],
    year: '2011',
    releaseDate: '2011-04-25',
    recordType: 'album',
    fans: 490000,
    searchQuery: 'Death Grips Exmilitary mixtape',
    description: 'Icónica mixtape de Death Grips (2011) bloqueada en Spotify por sus samples.',
    tracks: [
      t('Beware', 353),
      t('Guillotine', 223),
      t('Spread Eagle Cross the Block', 232),
      t('Lord of the Game', 210, ['Mexican Girl']),
      t('Takyon (Death Yon)', 168),
      t('Cut Throat (Instrumental)', 72),
      t('Klink', 202),
      t('Culture Shock', 261),
      t('5D', 43),
      t('Thru the Walls', 236),
      t('Known for It', 253),
      t('I Want It I Need It (Death Heated)', 371),
      t('Blood Creepin', 290),
    ],
  },
  {
    id: 'alb-unrel-earl-sweatshirt-earl',
    slug: 'earl',
    name: 'EARL',
    artist: 'Earl Sweatshirt',
    artistAliases: ['earl sweatshirt'],
    year: '2010',
    releaseDate: '2010-03-31',
    recordType: 'album',
    fans: 420000,
    searchQuery: 'Earl Sweatshirt EARL mixtape 2010',
    description: 'Mixtape debut de Earl Sweatshirt (2010).',
    tracks: [
      t('Thisniggaugly', 78),
      t('EARL', 146),
      t('Couch', 196, ['Ace Creator']),
      t('Kill', 140),
      t('Wakeupfaggot', 42),
      t('Luper', 119),
      t('epaR', 240, ['Vince Staples']),
      t('Moonlight', 148, ['Hodgy Beats']),
      t('Pigions', 213, ['Tyler, The Creator']),
      t('Stapleton', 256),
    ],
  },
  {
    id: 'alb-unrel-childish-gambino-royalty',
    slug: 'royalty',
    name: 'Royalty',
    artist: 'Childish Gambino',
    artistAliases: ['childish gambino', 'donald glover'],
    year: '2012',
    releaseDate: '2012-07-04',
    recordType: 'album',
    fans: 410000,
    searchQuery: 'Childish Gambino Royalty mixtape',
    description: 'Mixtape de Childish Gambino (2012) nunca publicada en Spotify.',
    tracks: [
      t('Royalty', 50),
      t("We Ain't Them", 184),
      t('One Up', 176, ['Steve G. Lover']),
      t('Black Faces', 222, ['Nipsey Hussle']),
      t('Unnecessary', 215, ['Schoolboy Q', 'Ab-Soul']),
      t('Shoulda Known', 228),
      t('R.I.P.', 256, ['Bun B']),
      t('American Royalty', 164, ['RZA', 'Hypnotic Brass Ensemble']),
      t('It May Be Glamour Life', 60),
      t('Toxic', 171, ['Danny Brown']),
      t('Silk Pillow', 258, ['Beck']),
      t("They Don't Like Me", 142, ['Chance the Rapper']),
      t('Real Estate', 310, ['Tina Fey']),
      t("Won't Stop", 242, ['Danielle Haim']),
    ],
  },
  {
    id: 'alb-unrel-mac-miller-delusional-thomas',
    slug: 'delusional-thomas',
    name: 'Delusional Thomas',
    artist: 'Mac Miller',
    artistAliases: ['mac miller', 'delusional thomas'],
    year: '2013',
    releaseDate: '2013-10-31',
    recordType: 'album',
    fans: 380000,
    searchQuery: 'Mac Miller Delusional Thomas mixtape',
    description: 'Mixtape de Halloween de Mac Miller bajo su alter ego Delusional Thomas (2013).',
    tracks: [
      t('Larry', 160),
      t('Halo', 143),
      t('Vertigo', 142),
      t('Bill', 238, ['Earl Sweatshirt', 'Bill']),
      t('72', 135),
      t('Dr. Thomas', 155),
      t('Labido', 152),
      t('Melvin', 139),
      t('Grandpa Used to Carry a Flask', 173, ['Mac Miller']),
      t('Jesters', 75),
    ],
  },
  {
    id: 'alb-unrel-lil-wayne-no-ceilings',
    slug: 'no-ceilings',
    name: 'No Ceilings (Full Mixtape)',
    artist: 'Lil Wayne',
    artistAliases: ['lil wayne'],
    year: '2009',
    releaseDate: '2009-10-31',
    recordType: 'album',
    fans: 530000,
    searchQuery: 'Lil Wayne No Ceilings mixtape 2009 Swag Surf',
    description: 'Edición completa original de No Ceilings (2009) con los freestyles omitidos en streaming.',
    tracks: [
      t('Swag Surf', 180),
      t('Ice Cream Paint Job', 172),
      t('D.O.A.', 166),
      t('Wasted', 214),
      t('Watch My Shoes', 208),
      t('Banned from TV', 240),
      t('Throw It in the Bag', 198),
      t('I Think I Love Her', 182, ['Tyga', 'Shanell']),
      t('Wetter', 165),
      t("I'm Single", 332),
      t('Poke Her Face', 194, ['Jae Millz']),
      t('Run This Town', 170),
      t('I Gotta Feeling', 212),
      t('Sweet Dreams', 178, ['Nicki Minaj']),
      t('No Ceilings', 146, ['Birdman']),
    ],
  },
  {
    id: 'alb-unrel-lil-wayne-da-drought-3',
    slug: 'da-drought-3',
    name: 'Da Drought 3',
    artist: 'Lil Wayne',
    artistAliases: ['lil wayne'],
    year: '2007',
    releaseDate: '2007-04-13',
    recordType: 'album',
    fans: 500000,
    searchQuery: 'Lil Wayne Da Drought 3 mixtape',
    description: 'Clásico mixtape doble de Lil Wayne (2007) fuera de Spotify.',
    tracks: [
      t('Intro', 88),
      t('Upgrade', 238),
      t('Back On My Grizzy', 246),
      t('Live From 504', 218),
      t('King Kong', 235),
      t('Dough Is What I Got', 190),
      t('Walk It Out', 176),
      t('Ride 4 My Niggas (Sky Is the Limit)', 242),
      t('Seat Down Low', 164),
      t('Crazy', 148),
    ],
  },
  {
    id: 'alb-unrel-the-weeknd-the-noise',
    slug: 'the-noise-ep',
    name: 'The Noise (Unreleased EP)',
    artist: 'The Weeknd',
    artistAliases: ['the weeknd'],
    year: '2011',
    releaseDate: '2011-01-01',
    recordType: 'ep',
    fans: 450000,
    searchQuery: 'The Weeknd The Noise EP unreleased',
    description: 'Demos previas a House of Balloons grabadas por Abel Tesfaye bajo The Noise.',
    tracks: [
      t('Do It', 194),
      t('Superhero', 182),
      t('Birthday Suit', 238),
      t('Material Girl', 210),
      t('X-Ray', 228),
      t('Appointment', 206),
      t('Cure', 196),
      t('Rescue You', 214),
      t('Love Through Her', 202),
      t('Our Love', 208),
    ],
  },
  {
    id: 'alb-unrel-playboi-carti-wlr-v1',
    slug: 'whole-lotta-red-v1',
    name: 'Whole Lotta Red V1 (Unreleased)',
    artist: 'Playboi Carti',
    artistAliases: ['playboi carti'],
    year: '2019',
    releaseDate: '2019-06-01',
    recordType: 'album',
    fans: 550000,
    searchQuery: 'Playboi Carti Whole Lotta Red V1 Molly Cancun Pissy Pamper',
    description: 'Compilación de la primera era inédita de Whole Lotta Red (2019).',
    tracks: [
      t('Pissy Pamper (Kid Cudi)', 166, ['Young Nudy']),
      t('Molly (No Stylist)', 182),
      t('Cancun', 148),
      t('Skeleton', 132),
      t('Goku (Asthma)', 154),
      t('Buffy the Body', 178),
      t('Red On Red', 162),
      t('Did It Again', 145),
      t('Bouldercrest (Piru)', 186, ['Offset']),
      t('Pop Bottles', 164),
    ],
  },
  {
    id: 'alb-unrel-playboi-carti-16-29',
    slug: '16-29',
    name: '16*29',
    artist: 'Playboi Carti',
    artistAliases: ['playboi carti', 'lil uzi vert'],
    year: '2017',
    releaseDate: '2017-10-01',
    recordType: 'album',
    fans: 480000,
    searchQuery: 'Playboi Carti Lil Uzi Vert 16*29',
    description: 'Álbum colaborativo archivado de Playboi Carti y Lil Uzi Vert.',
    tracks: [
      t('Throw It Up', 218, ['Lil Uzi Vert']),
      t('Break the Bank', 214, ['Lil Uzi Vert']),
      t('Big Bank', 190, ['Lil Uzi Vert']),
      t('Firearm', 184, ['Lil Uzi Vert']),
      t('Rocket (Shoota OG)', 248, ['Lil Uzi Vert']),
      t('Bankroll', 172, ['Lil Uzi Vert']),
      t('Squad (SRT)', 162, ['Lil Uzi Vert']),
    ],
  },
  {
    id: 'alb-unrel-juice-wrld-999-ep',
    slug: '999-ep',
    name: 'Juiced Up The EP (9 9 9)',
    artist: 'Juice WRLD',
    artistAliases: ['juice wrld', 'juicethekidd'],
    year: '2017',
    releaseDate: '2017-06-15',
    recordType: 'ep',
    fans: 500000,
    searchQuery: 'Juice WRLD 999 EP SoundCloud Moonlight',
    description: 'EP original de SoundCloud de Juice WRLD (2017).',
    tracks: [
      t('Moonlight', 172),
      t('Eye Contact (Look Me in My Eyes)', 136),
      t('Rainbow', 178),
      t('Lost Her', 168),
      t("Two Cups (Everything's Going My Way)", 134),
      t('Let Me Know (I Wonder Why Freestyle)', 215),
      t("Until It's Over (Closure)", 192),
      t('My X Was Poison', 164),
    ],
  },
  {
    id: 'alb-unrel-xxxtentacion-members-only-1',
    slug: 'members-only-vol-1',
    name: 'Members Only, Vol. 1',
    artist: 'XXXTENTACION',
    artistAliases: ['xxxtentacion', 'ski mask the slump god'],
    year: '2015',
    releaseDate: '2015-04-20',
    recordType: 'ep',
    fans: 470000,
    searchQuery: 'XXXTENTACION Members Only Vol 1 Freddy Vs Jason',
    description: 'EP clásico de SoundCloud junto a Ski Mask The Slump God (2015).',
    tracks: [
      t('RestInPussy', 124),
      t('Amy Winehouse', 118),
      t('Gxd Damn', 142, ['Ski Mask The Slump God']),
      t('Freddy Vs Jason', 112, ['Ski Mask The Slump God']),
      t('Fuxk', 158, ['Ski Mask The Slump God']),
      t('Planet Drool', 94, ['Ski Mask The Slump God']),
    ],
  },
  {
    id: 'alb-unrel-xxxtentacion-the-fall',
    slug: 'the-fall',
    name: 'The Fall',
    artist: 'XXXTENTACION',
    artistAliases: ['xxxtentacion'],
    year: '2014',
    releaseDate: '2014-11-21',
    recordType: 'ep',
    fans: 440000,
    searchQuery: 'XXXTENTACION The Fall EP NEVER ghost',
    description: 'EP debut de XXXTENTACION en SoundCloud (2014).',
    tracks: [
      t('NEVER', 220),
      t('ghost', 152),
      t('THE FALL', 156),
      t('WHITE GIRL', 148),
      t('FUCKABITCHFACE', 102),
    ],
  },
  {
    id: 'alb-unrel-joji-chloe-burbank',
    slug: 'chloe-burbank-vol-1',
    name: 'Chloe Burbank Vol. 1',
    artist: 'Joji',
    artistAliases: ['joji'],
    year: '2017',
    releaseDate: '2017-01-01',
    recordType: 'ep',
    fans: 460000,
    searchQuery: 'Joji Chloe Burbank Vol 1 Thom you suck charlie',
    description: 'Proyecto lo-fi temprano de Joji publicado fuera de Spotify.',
    tracks: [
      t('Thom', 145),
      t('you suck charlie', 132),
      t('Medicine', 162),
      t('Worldstar Money', 124),
      t('Plastic Taste', 120),
      t('Besidju', 175),
    ],
  },
  {
    id: 'alb-unrel-lana-del-rey-lizzy-grant',
    slug: 'lizzy-grant',
    name: 'Lana Del Ray A.K.A. Lizzy Grant',
    artist: 'Lana Del Rey',
    artistAliases: ['lana del rey', 'lana del ray', 'lizzy grant'],
    year: '2010',
    releaseDate: '2010-01-04',
    recordType: 'album',
    fans: 520000,
    searchQuery: 'Lana Del Ray Lizzy Grant 2010 full album',
    description: 'Primer álbum oficial de Lana Del Rey retirado de las tiendas digitales en 2010.',
    tracks: [
      t('Kill Kill', 238),
      t('Queen of the Gas Station', 186),
      t('Oh Say Can You See', 222),
      t('Gramma (Blue Ribbon Sparkler Trailer Heaven)', 230),
      t('For K, Pt. 2', 206),
      t('Jump', 173),
      t('Mermaid Motel', 240),
      t('Raise Me Up (Mississippi South)', 264),
      t('Pawn Shop Blues', 186),
      t('Brite Lites', 178),
      t('Put Me in a Movie', 195),
      t('Smarty', 169),
      t('Yayo', 345),
    ],
  },
  {
    id: 'alb-unrel-j-cole-truly-yours',
    slug: 'truly-yours',
    name: 'Truly Yours',
    artist: 'J. Cole',
    artistAliases: ['j cole', 'j. cole'],
    year: '2013',
    releaseDate: '2013-02-12',
    recordType: 'ep',
    fans: 410000,
    searchQuery: 'J Cole Truly Yours EP Can I Holla At Ya',
    description: 'Serie de EPs gratuitos de J. Cole previos a Born Sinner.',
    tracks: [
      t('Can I Holla At Ya', 240),
      t('Crunch Time', 204),
      t('Rise Above', 190),
      t('Tears for ODB', 226),
      t('Stay (2009)', 225),
      t('Cole Summer', 284),
      t('Kenny Lofton', 238, ['Young Jeezy']),
      t('Chris Tucker', 194, ['2 Chainz']),
      t('3 Wishes', 198),
      t('Cousins', 202, ['Bas']),
      t('Head Bussa', 216),
    ],
  },
  {
    id: 'alb-unrel-kendrick-lamar-ep',
    slug: 'kendrick-lamar-ep',
    name: 'The Kendrick Lamar EP',
    artist: 'Kendrick Lamar',
    artistAliases: ['kendrick lamar'],
    year: '2009',
    releaseDate: '2009-12-31',
    recordType: 'ep',
    fans: 430000,
    searchQuery: 'The Kendrick Lamar EP 2009',
    description: 'Primer EP de estudio de Kendrick Lamar tras adoptar su nombre artístico real.',
    tracks: [
      t('Is It Love', 244, ['Angela McCluskey']),
      t('Celebration', 245),
      t('P & P', 250, ['Ab-Soul']),
      t('She Needs Me', 221, ['Javonte']),
      t('I Am (Interlude)', 80),
      t('Wanna Be Heard', 274),
      t('I Do This', 244, ['Jay Rock']),
      t('Uncle Bobby & Jason Keaton', 246, ['Javonte']),
      t('Faith', 298, ['BJ the Chicago Kid']),
      t('Trip', 232),
      t('Vanity Slaves', 256),
      t('Far From Here', 234, ['Schoolboy Q']),
      t('Thanksgiving', 220, ['Big Pooh']),
      t('Let Me Be Me', 440),
      t('Determined', 270, ['Ash Riser']),
    ],
  },
  {
    id: 'alb-unrel-drake-comeback-season',
    slug: 'comeback-season',
    name: 'Comeback Season',
    artist: 'Drake',
    artistAliases: ['drake'],
    year: '2007',
    releaseDate: '2007-09-01',
    recordType: 'album',
    fans: 410000,
    searchQuery: 'Drake Comeback Season mixtape 2007',
    description: 'Segunda mixtape oficial de Drake (2007) fuera de plataformas de streaming.',
    tracks: [
      t('The Presentation', 208),
      t('Comeback Season', 166),
      t('Closer to My Dreams', 228),
      t('Barry Bonds Freestyle', 194),
      t('Going In for Life', 214),
      t('Where to Now', 226),
      t('Share', 180),
      t('Give Ya', 242, ['Trey Songz']),
      t("Don't U Have a Man", 235, ['Dwele']),
      t('Bitch Is Crazy', 165),
      t('The Last Hope', 210, ['Kardinal Offishall', 'Andreena Mill']),
      t('Replacement Girl', 224, ['Trey Songz']),
      t('City Is Mine', 236),
      t('Think Good Thoughts', 260, ['Phonte', 'Elzhi']),
    ],
  },
  {
    id: 'alb-unrel-flatbush-zombies-betteroffdead',
    slug: 'betteroffdead',
    name: 'BetterOffDEAD',
    artist: 'Flatbush Zombies',
    artistAliases: ['flatbush zombies'],
    year: '2013',
    releaseDate: '2013-09-11',
    recordType: 'album',
    fans: 390000,
    searchQuery: 'Flatbush Zombies BetterOffDEAD mixtape Palm Trees',
    description: 'Mixtape de culto de Flatbush Zombies (2013) bloqueada por samples.',
    tracks: [
      t('Amerikkkan Pie', 252),
      t('Nephilim', 190),
      t('Bliss', 208),
      t('Minephuck', 210),
      t('G Tearz', 236),
      t('Death', 198),
      t('Regular and Complex (GNB)', 212),
      t('Thugnificense', 218),
      t('Club Soda', 240, ['Action Bronson']),
      t('LiveFromHell', 188),
      t('Palm Trees', 266),
      t('222', 192),
      t('Drug Parade', 248, ['Danny Brown']),
      t('MRAZ', 298),
      t('My Team, Supreme', 226, ['Bodega Bamz']),
      t('The Results Are In', 258),
    ],
  },
  {
    id: 'alb-unrel-asap-rocky-live-love-asap',
    slug: 'live-love-asap-mixtape',
    name: 'Live.Love.A$AP (Mixtape Original)',
    artist: 'A$AP Rocky',
    artistAliases: ['asap rocky', 'a$ap rocky'],
    year: '2011',
    releaseDate: '2011-10-31',
    recordType: 'album',
    fans: 495000,
    searchQuery: "A$AP Rocky Live Love ASAP Kissin Pink Out of This World",
    description: "Edición original de 2011 con las pistas retiradas en streaming como Kissin' Pink y Out of This World.",
    tracks: [
      t('Palace', 162),
      t('Peso', 168),
      t('Bass', 197),
      t('Wassup', 158),
      t('Brand New Guy', 288, ['Schoolboy Q']),
      t('Purple Swag: Chapter 2', 174, ['SpaceGhostPurrp', 'A$AP Nast']),
      t('Get Lit', 270, ['Fat Tony']),
      t('Trilla', 244, ['A$AP Twelvyy', 'A$AP Nast']),
      t('Keep It G', 248, ['Chace Infinite', 'SpaceGhostPurrp']),
      t("Kissin' Pink", 214, ['A$AP Ferg']),
      t('Houston Old Head', 262),
      t('Acid Drip', 162),
      t('Leaf', 292, ['Main Attrakionz']),
      t('Roll One Up', 158),
      t('Demons', 180),
      t('Out of This World', 168),
    ],
  },
  {
    id: 'alb-unrel-kid-cudi-a-kid-named-cudi',
    slug: 'a-kid-named-cudi-mixtape',
    name: 'A Kid Named Cudi (Mixtape)',
    artist: 'Kid Cudi',
    artistAliases: ['kid cudi'],
    year: '2008',
    releaseDate: '2008-07-17',
    recordType: 'album',
    fans: 470000,
    searchQuery: 'Kid Cudi A Kid Named Cudi mixtape 2008',
    description: 'Edición mixtape original de Kid Cudi (2008).',
    tracks: [
      t('Down & Out', 249),
      t('Is There Any Love?', 211, ['Wale']),
      t('CuDi Get', 140),
      t('Man on the Moon (The Anthem)', 207),
      t('The Prayer', 219),
      t("Day 'n' Nite", 221),
      t('Embrace the Martian', 206),
      t('Maui Wowie', 144),
      t('50 Ways to Make a Record', 175),
      t('Whenever', 124),
      t('Pillow Talk', 204),
      t('Save My Soul (The Cudi Confession)', 123),
      t('T.G.I.F.', 143, ['Chip tha Ripper']),
      t('Cudi Spazzin', 186),
      t('Cleveland Is the Reason', 226),
      t('Heaven at Nite', 197),
    ],
  },
];

const RELEASE_BY_ID = new Map(UNOFFICIAL_RELEASES.map((r) => [r.id, r]));

export function resolveCanonicalUnofficialId(rawId = '') {
  const clean = String(rawId || '').trim();
  if (!clean) return '';
  if (RELEASE_BY_ID.has(clean)) return clean;
  const prefixed = clean.startsWith('unrel-') ? `alb-${clean}` : clean.replace(/^album-/, 'alb-');
  if (RELEASE_BY_ID.has(prefixed)) return prefixed;
  return '';
}

export function getUnofficialReleasesForArtist(artistName = '') {
  const norm = normalizeUnofficialKey(artistName);
  if (!norm) return [];
  return UNOFFICIAL_RELEASES.filter((r) => {
    if (normalizeUnofficialKey(r.artist) === norm) return true;
    return (r.artistAliases || []).some((a) => normalizeUnofficialKey(a) === norm);
  });
}

export function buildUnofficialTrackObject(release, trackDef, index, coverUrl = '') {
  const imgUrl = coverUrl || release._resolvedCover || '';
  const artists = [{ id: `art-${normalizeUnofficialKey(release.artist).replace(/\s+/g, '-')}`, name: release.artist }];
  for (const extra of trackDef.extraArtists || []) {
    artists.push({ id: `art-${normalizeUnofficialKey(extra).replace(/\s+/g, '-')}`, name: extra });
  }
  return {
    id: `${release.id}-tr-${index + 1}`,
    name: trackDef.name,
    duration_ms: (trackDef.durationSec || 200) * 1000,
    preview_url: null,
    artists,
    album: {
      id: release.id,
      name: release.name,
      images: imgUrl ? [{ url: imgUrl }] : [],
      release_date: release.releaseDate,
    },
    isUnofficial: true,
    added_at: release.year || 'Archivo',
  };
}

export function buildUnofficialPlaylistObject(release, resolvedCover = '') {
  if (!release) return null;
  const cover = resolvedCover || release._resolvedCover || '';
  const images = cover ? [{ url: cover }] : [];
  const items = (release.tracks || []).map((td, idx) => buildUnofficialTrackObject(release, td, idx, cover));
  return {
    id: release.id,
    name: release.name,
    description: release.description,
    type: 'album',
    record_type: release.recordType || 'album',
    release_date: release.releaseDate,
    isUnofficial: true,
    images,
    owner: {
      display_name: release.artist,
      id: `art-${normalizeUnofficialKey(release.artist).replace(/\s+/g, '-')}`,
    },
    color: '#181818',
    tracks: {
      total: items.length,
      items,
    },
  };
}

export function getUnofficialReleaseById(rawId = '') {
  const canonical = resolveCanonicalUnofficialId(rawId);
  if (!canonical) return null;
  const rel = RELEASE_BY_ID.get(canonical);
  return rel ? buildUnofficialPlaylistObject(rel) : null;
}

export function searchUnofficialCatalog(query = '') {
  const qNorm = normalizeUnofficialKey(query);
  if (!qNorm) return { albums: [], playlists: [], tracks: [], matchedReleases: [] };
  const tokens = qNorm.split(' ').filter((w) => w.length >= 2);
  if (tokens.length === 0) return { albums: [], playlists: [], tracks: [], matchedReleases: [] };

  const scoredReleases = [];
  const scoredTracks = [];

  for (const rel of UNOFFICIAL_RELEASES) {
    const albumNorm = normalizeUnofficialKey(rel.name);
    const artistNorm = normalizeUnofficialKey(rel.artist);
    const aliasesNorm = (rel.artistAliases || []).map(normalizeUnofficialKey);
    const fullText = `${artistNorm} ${aliasesNorm.join(' ')} ${albumNorm}`;

    let releaseScore = 0;
    if (albumNorm === qNorm) releaseScore += 160;
    else if (albumNorm.includes(qNorm) || qNorm.includes(albumNorm)) releaseScore += 110;
    if (artistNorm === qNorm || aliasesNorm.includes(qNorm)) releaseScore += 95;

    // Multi-token check: all significant tokens appear in album + artist or track match
    let hitAllInRelease = tokens.every((tk) => fullText.includes(tk));
    if (hitAllInRelease) releaseScore += 80 + tokens.length * 10;

    let bestTrackScore = 0;
    rel.tracks.forEach((td, idx) => {
      const trNorm = normalizeUnofficialKey(td.name);
      const trWithArtist = `${trNorm} ${artistNorm} ${albumNorm}`;
      let tScore = 0;
      if (trNorm === qNorm) tScore = 150;
      else if (tokens.every((tk) => trWithArtist.includes(tk)) && tokens.some((tk) => trNorm.includes(tk))) {
        tScore = 90 + tokens.length * 8;
      } else if (trNorm.includes(qNorm) && qNorm.length >= 4) {
        tScore = 75;
      }
      if (tScore > 0) {
        scoredTracks.push({ rel, td, idx, score: tScore });
        if (tScore > bestTrackScore) bestTrackScore = tScore;
      }
    });

    const totalReleaseScore = Math.max(releaseScore, bestTrackScore >= 85 ? bestTrackScore - 10 : 0);
    if (totalReleaseScore > 0) {
      scoredReleases.push({ rel, score: totalReleaseScore });
    }
  }

  scoredReleases.sort((a, b) => b.score - a.score);
  scoredTracks.sort((a, b) => b.score - a.score);

  const matchedReleases = scoredReleases.slice(0, 6).map((x) => x.rel);
  const albums = matchedReleases.map((rel) => ({
    id: rel.id,
    name: rel.name,
    artists: [{ name: rel.artist, id: `art-${normalizeUnofficialKey(rel.artist).replace(/\s+/g, '-')}` }],
    images: rel._resolvedCover ? [{ url: rel._resolvedCover }] : [],
    release_date: rel.releaseDate,
    record_type: rel.recordType,
    isUnofficial: true,
  }));

  const playlists = matchedReleases.map((rel) => ({
    id: rel.id,
    name: `${rel.name} (${rel.year})`,
    description: `Mixtape / Inédito • ${rel.artist}`,
    images: rel._resolvedCover ? [{ url: rel._resolvedCover }] : [],
    owner: { display_name: rel.artist, id: 'spotifree-archive' },
    tracks: { total: rel.tracks.length, items: [] },
    isUnofficial: true,
  }));

  const tracks = scoredTracks.slice(0, 12).map(({ rel, td, idx }) => buildUnofficialTrackObject(rel, td, idx));
  return { albums, playlists, tracks, matchedReleases };
}
