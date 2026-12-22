package com.spotifree.music;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.media.AudioRecordingConfiguration;
import android.net.wifi.WifiManager;
import android.os.PowerManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.support.v4.media.MediaBrowserCompat;
import android.support.v4.media.MediaDescriptionCompat;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.media.MediaBrowserServiceCompat;
import androidx.media.session.MediaButtonReceiver;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Media session of the app: Android Auto (Spotify-like car UI), playback notification, lock
 * screen and Bluetooth/car controls. Playback happens in the app's web layer; this service
 * mirrors its state and forwards the user's commands to it (SpotifreeMediaPlugin "command"
 * events). Everything shown in the car has its cover (SpotifreeArtProvider).
 *
 * Browse tree (tabs):
 *   home    "Inicio"           sections (recent, favourites, shelves) -> pl:<id>
 *   recents "Recientes"        recently played playlists/albums & tracks -> pl:<id> / rec:<index>
 *   lib     "Tu biblioteca"    Liked Songs + playlists                 -> pl:<id>
 *   explore "Explorar"         categories (same as the phone's)        -> ex:<id> -> pl:<id>
 *   pl:<id> -> shuf:<id> ("Reproducir en aleatorio") + tr:<id>:<index>
 *   search  -> st:<requestId>:<index> songs, pl:<id> playlists
 *   The queue ("A continuación") is the session queue: the queue button of the car's player.
 *
 * Declared once per app icon (the Icon* subclasses below, see scripts/setup-android-native.mjs):
 * Android Auto shows the icon of the media service, and only the one matching the icon chosen
 * in Ajustes is enabled. activeClass() is the one to start.
 */
public class SpotifreeMediaService extends MediaBrowserServiceCompat {

    // Keep in sync with ICON_IDS in SpotifreeAppIconPlugin.java / setup-android-native.mjs
    public static class IconDefault extends SpotifreeMediaService {}
    public static class IconDisco2026 extends SpotifreeMediaService {}
    public static class IconAnniversary20 extends SpotifreeMediaService {}
    public static class IconBlack2024 extends SpotifreeMediaService {}
    public static class IconClassic2015 extends SpotifreeMediaService {}
    public static class IconRetro2013 extends SpotifreeMediaService {}
    public static class IconOriginal2008 extends SpotifreeMediaService {}

    private static final Class<?>[] VARIANTS = {
        SpotifreeMediaService.class, IconDefault.class, IconDisco2026.class, IconAnniversary20.class, IconBlack2024.class,
        IconClassic2015.class, IconRetro2013.class, IconOriginal2008.class
    };

    private static Class<?> variantFor(String iconId) {
        return SpotifreeMediaService.class;
    }

    /** The enabled media service (the one for the current app icon) */
    static Class<?> activeClass(Context ctx) {
        return SpotifreeMediaService.class; // Canonical MediaBrowserService always enabled
    }

    /** The app icon changed: refresh media session without disabling components */
    static void useIcon(Context ctx, String iconId) {
        if (current != null) {
            current.refresh();
            return;
        }
        if (playing && title != null && !title.isEmpty()) {
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                try {
                    if (current != null) {
                        current.refresh();
                    } else if (playing && title != null && !title.isEmpty()) {
                        Intent i = new Intent(ctx, SpotifreeMediaService.class).setAction(ACTION_UPDATE);
                        androidx.core.content.ContextCompat.startForegroundService(ctx, i);
                    }
                } catch (Exception ignored) {}
            }, 500);
        }
    }

    /**
     * Keep the page running as if on screen, with no time limit: from the first song until the
     * user closes the player (swipes the notification away, or closes the app). A pause keeps it
     * ready, so play from the car / Bluetooth / lock screen works hours later.
     */
    static volatile boolean sessionOpen = false;
    static boolean keepAlive() {
        return playing || sessionOpen;
    }

    /** The user closed the player: back to a normal app in the background */
    static void closeSession() {
        sessionOpen = false;
        SpotifreeWebView.sync();
        if (current != null) {
            current.exitForeground();
        }
    }

    void exitForeground() {
        if (foreground) {
            try {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH);
            } catch (Exception ignored) {}
            foreground = false;
        }
    }

    public static final String ACTION_UPDATE = "com.spotifree.music.MEDIA_UPDATE";
    private static final String CHANNEL_ID = "spotifree_playback";
    private static final int NOTIF_ID = 4711;
    private static final String PREFS = "spotifree_media";
    private static final String GROUP_TITLE = "android.media.browse.CONTENT_STYLE_GROUP_TITLE_HINT";
    private static final String BROWSABLE_HINT = "android.media.browse.CONTENT_STYLE_BROWSABLE_HINT";
    private static final String PLAYABLE_HINT = "android.media.browse.CONTENT_STYLE_PLAYABLE_HINT";
    private static final String SINGLE_ITEM_STYLE = "android.media.browse.CONTENT_STYLE_SINGLE_ITEM_HINT";
    private static final int STYLE_LIST = 1;
    private static final int STYLE_GRID = 2;

    static final String ACT_LIKE = "toggleLike";
    static final String ACT_DISLIKE = "dislike";
    static final String ACT_SHUFFLE = "toggleShuffle";
    static final String ACT_REPEAT = "cycleRepeat";

    // Android Auto "browse custom actions" (buttons on each song of a list) and other extras
    // (androidx.media.utils.MediaConstants)
    private static final String CBA_ROOT_LIST = "androidx.media.utils.extras.CUSTOM_BROWSER_ACTION_ROOT_LIST";
    private static final String CBA_ID = "androidx.media.utils.extras.KEY_CUSTOM_BROWSER_ACTION_ID";
    private static final String CBA_LABEL = "androidx.media.utils.extras.KEY_CUSTOM_BROWSER_ACTION_LABEL";
    private static final String CBA_ICON = "androidx.media.utils.extras.KEY_CUSTOM_BROWSER_ACTION_ICON_URI";
    private static final String CBA_ITEM_IDS = "androidx.media.utils.extras.KEY_CUSTOM_BROWSER_ACTION_ID_LIST";
    private static final String CBA_MEDIA_ID = "androidx.media.utils.extras.KEY_CUSTOM_BROWSER_ACTION_MEDIA_ITEM_ID";
    private static final String CBA_RESULT_MESSAGE = "androidx.media.utils.extras.KEY_CUSTOM_BROWSER_ACTION_RESULT_MESSAGE";
    private static final String IS_EXPLICIT = "android.media.IS_EXPLICIT";
    private static final String DOWNLOAD_STATUS = "android.media.extra.DOWNLOAD_STATUS";
    private static final long STATUS_DOWNLOADED = 2L;
    private static final String PLAYBACK_MEDIA_ID_EXTRA = "androidx.media.PlaybackStateCompat.Extras.KEY_MEDIA_ID";
    private static final String ERROR_ACTION_LABEL = "android.media.extras.ERROR_RESOLUTION_ACTION_LABEL";
    private static final String ERROR_ACTION_INTENT = "android.media.extras.ERROR_RESOLUTION_ACTION_INTENT";
    static final String CBA_QUEUE = "spotifree.addToQueue";
    static final String CBA_LIKE = "spotifree.likeItem";
    static final String CBA_SHUFFLE = "spotifree.shufflePlaylist";

    static volatile JSONArray explore = null;   // [{id,name,image}] genre tiles
    static final Map<String, JSONArray> categoryItems = new ConcurrentHashMap<>(); // ex id -> playlists
    static volatile boolean explicit = false;

    // ---- state pushed by the web layer (SpotifreeMediaPlugin)
    static volatile JSONArray library = null;      // [{id,name,subtitle,image}]
    static volatile JSONArray home = null;         // [{title, items:[{id,name,subtitle,image}]}]
    static volatile JSONArray recent = null;       // [{id,name,subtitle,image}] recently played playlists/albums
    static volatile JSONArray recentTracks = null; // [{id,title,artist,image,explicit}] recently played tracks
    static final Map<String, JSONArray> playlistTracks = new ConcurrentHashMap<>(); // id -> [{id,title,artist,image}]
    static volatile JSONArray queue = new JSONArray();
    static volatile String trackId = "";
    static volatile String activeBrowseMediaId = "";
    static volatile String activeBrowseForTrackId = "";
    static volatile String title = "";
    static volatile String artist = "";
    static volatile String album = "";
    static volatile String artworkUrl = "";
    static volatile String lyricLine = "";
    static volatile long durationMs = 0;
    static volatile long positionMs = 0;
    static volatile boolean playing = false;
    static volatile boolean liked = false;
    static volatile boolean useStar = false;
    static volatile boolean dislikeEnabled = true;
    static volatile boolean disliked = false;
    static volatile boolean shuffle = false;
    static volatile String shuffleMode = "off";
    static volatile String repeat = "off";
    static volatile boolean loggedIn = true;
    static volatile String language = "es";
    static volatile boolean interruptedBySystem = false;
    static volatile boolean djSpeaking = false;
    static volatile boolean restoredOnly = false;

    @Nullable static SpotifreeMediaService current;

    private MediaSessionCompat session;
    private final ExecutorService io = Executors.newFixedThreadPool(2);
    private final Handler main = new Handler(Looper.getMainLooper());
    private AudioManager audioManager;
    private AudioManager.AudioPlaybackCallback audioPlaybackCallback;
    private Object audioRecordingCallback;
    private Object modeChangedListener;
    private BroadcastReceiver audioInterruptionReceiver;
    private volatile boolean pausedForExternalAudio = false;
    private volatile boolean bluetoothScoActive = false;
    private volatile long interruptionStartedAtMs = 0L;
    private final Runnable activePlaybackWatchdog = new Runnable() {
        @Override public void run() {
            if (!playing) return;
            evaluateExternalAudio(false);
            if (playing) {
                main.postDelayed(this, 1000L);
            }
        }
    };
    private final Runnable pollInterruptionEndTask = new Runnable() {
        @Override public void run() {
            if (!pausedForExternalAudio && !interruptedBySystem) return;
            // evaluateExternalAudio schedules either another poll or the settle check.
            evaluateExternalAudio(false);
        }
    };
    private final Runnable resumeAfterSettleTask = () -> {
        if (!pausedForExternalAudio && !interruptedBySystem) return;
        if (!isExternalAudioBlockingNow(true)) {
            pausedForExternalAudio = false;
            interruptedBySystem = false;
            main.removeCallbacks(pollInterruptionEndTask);
            JSONObject payload = new JSONObject();
            try {
                payload.put("state", "resume");
                payload.put("reason", "external_finished");
            } catch (Exception ignored) {}
            SpotifreeMediaPlugin.emit("audioInterruption", payload);
        } else {
            main.postDelayed(pollInterruptionEndTask, 500L);
        }
    };
    private String loadedArtUrl = null;
    private String lastAppliedQueueSig = "";
    private Bitmap art = null;
    private int artRetries = 0;
    private boolean foreground = false;
    private final Map<String, List<Result<List<MediaBrowserCompat.MediaItem>>>> pendingChildren = new ConcurrentHashMap<>();
    private final Map<String, Result<List<MediaBrowserCompat.MediaItem>>> pendingSearch = new ConcurrentHashMap<>();
    private int searchSeq = 0;
    private final Runnable pendingOpenTimeoutTask = () -> {
        if (!playing && !SpotifreeMediaPlugin.isAppRunning() && session != null) {
            setError(tr("Toca para abrir Spotifree", "Tap to open Spotifree"), PlaybackStateCompat.ERROR_CODE_APP_ERROR);
        }
    };

    // Screen off: keep the CPU and Wi-Fi awake while music plays (and between songs)
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private final Runnable releaseLocks = this::releaseLocksNow;

    @SuppressWarnings("deprecation")
    private void holdLocks(boolean on) {
        if (!on) {
            // A pause, or the gap between two songs: release a bit later
            main.removeCallbacks(releaseLocks);
            if ((wakeLock != null && wakeLock.isHeld()) || (wifiLock != null && wifiLock.isHeld())) {
                main.postDelayed(releaseLocks, 3 * 60 * 1000L);
            }
            return;
        }
        main.removeCallbacks(releaseLocks);
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Spotifree:playback");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null) wakeLock.acquire(6 * 60 * 60 * 1000L);
        } catch (Exception ignored) {}
        try {
            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
                if (wm != null) {
                    wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "Spotifree:stream");
                    wifiLock.setReferenceCounted(false);
                }
            }
            if (wifiLock != null && !wifiLock.isHeld()) wifiLock.acquire();
        } catch (Exception ignored) {}
    }

    private void releaseLocksNow() {
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Exception ignored) {}
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) {}
    }

    private boolean en() { return "en".equals(language); }
    private String tr(String es, String enText) { return en() ? enText : es; }

    // ------------------------------------------------------------------ persistence

    static void saveLibrary(Context ctx, JSONArray lib, JSONArray homeSections, JSONArray recentItems, JSONArray recentSongs) {
        library = lib;
        if (homeSections != null) home = homeSections;
        if (recentItems != null) recent = recentItems;
        if (recentSongs != null) recentTracks = recentSongs;
        try {
            SharedPreferences.Editor e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
            e.putString("library", lib.toString());
            if (homeSections != null) e.putString("home", homeSections.toString());
            if (recentItems != null) e.putString("recent", recentItems.toString());
            if (recentSongs != null) e.putString("recentTracks", recentSongs.toString());
            if (explore != null) e.putString("explore", explore.toString());
            e.putString("language", language != null ? language : "es");
            e.putBoolean("loggedIn", loggedIn);
            e.apply();
        } catch (Exception ignored) {}
    }

    static void savePlaylistTracksSnapshot(Context ctx, String id, JSONArray tracks) {
        if (ctx == null || id == null || id.isEmpty() || tracks == null) return;
        playlistTracks.put(id, tracks);
        try {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String raw = p.getString("savedPlaylistTracks", "{}");
            JSONObject map = new JSONObject(raw);
            JSONArray sliced = new JSONArray();
            for (int i = 0; i < tracks.length() && i < 60; i++) {
                sliced.put(tracks.opt(i));
            }
            map.put(id, sliced);
            while (map.length() > 16) {
                java.util.Iterator<String> keys = map.keys();
                if (!keys.hasNext()) break;
                String oldest = keys.next();
                if (!"liked-songs".equals(oldest)) {
                    map.remove(oldest);
                } else if (keys.hasNext()) {
                    map.remove(keys.next());
                } else {
                    break;
                }
            }
            p.edit().putString("savedPlaylistTracks", map.toString()).apply();
        } catch (Exception ignored) {}
    }

    static void saveLastPlaybackState(Context ctx, @Nullable JSONArray q) {
        if (ctx == null) return;
        try {
            SharedPreferences.Editor e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
            if (trackId != null && !trackId.isEmpty()) e.putString("lastTrackId", trackId);
            if (title != null && !title.isEmpty()) e.putString("lastTitle", title);
            if (artist != null) e.putString("lastArtist", artist);
            if (album != null) e.putString("lastAlbum", album);
            if (artworkUrl != null) e.putString("lastArtworkUrl", artworkUrl);
            e.putLong("lastDurationMs", durationMs);
            e.putLong("lastPositionMs", positionMs);
            if (q != null) e.putString("savedQueue", q.toString());
            else if (queue != null) e.putString("savedQueue", queue.toString());
            e.apply();
        } catch (Exception ignored) {}
    }

    private void loadSaved() {
        try {
            SharedPreferences p = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            if (library == null) {
                String raw = p.getString("library", null);
                if (raw != null) library = new JSONArray(raw);
            }
            if (home == null) {
                String raw = p.getString("home", null);
                if (raw != null) home = new JSONArray(raw);
            }
            if (recent == null) {
                String raw = p.getString("recent", null);
                if (raw != null) recent = new JSONArray(raw);
            }
            if (recentTracks == null) {
                String raw = p.getString("recentTracks", null);
                if (raw != null) recentTracks = new JSONArray(raw);
            }
            if (explore == null) {
                String raw = p.getString("explore", null);
                if (raw != null) explore = new JSONArray(raw);
            }
            String savedLang = p.getString("language", null);
            if (savedLang != null && !savedLang.isEmpty()) language = savedLang;
            loggedIn = p.getBoolean("loggedIn", true);
            if (playlistTracks.isEmpty()) {
                String rawPl = p.getString("savedPlaylistTracks", null);
                if (rawPl != null && !rawPl.isEmpty()) {
                    JSONObject map = new JSONObject(rawPl);
                    java.util.Iterator<String> keys = map.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        JSONArray arr = map.optJSONArray(k);
                        if (arr != null && arr.length() > 0) {
                            playlistTracks.put(k, arr);
                        }
                    }
                }
            }
            if ((title == null || title.isEmpty()) && p.contains("lastTitle")) {
                String savedTitle = p.getString("lastTitle", "");
                if (savedTitle != null && !savedTitle.isEmpty()) {
                    trackId = p.getString("lastTrackId", "");
                    title = savedTitle;
                    artist = p.getString("lastArtist", "");
                    album = p.getString("lastAlbum", "");
                    artworkUrl = p.getString("lastArtworkUrl", "");
                    durationMs = p.getLong("lastDurationMs", 0L);
                    positionMs = p.getLong("lastPositionMs", 0L);
                    restoredOnly = true;
                }
            }
            if (queue == null || queue.length() == 0) {
                String rawQ = p.getString("savedQueue", null);
                if (rawQ != null && !rawQ.isEmpty()) {
                    JSONArray parsedQ = new JSONArray(rawQ);
                    if (parsedQ.length() > 0) queue = parsedQ;
                }
            }
        } catch (Exception ignored) {}
        if (home == null || home.length() == 0) {
            home = createDefaultStarterHome();
        }
        if (library == null || library.length() == 0) {
            library = createDefaultStarterLibrary();
        }
        if (explore == null || explore.length() == 0) {
            explore = createDefaultStarterExplore();
        }
    }

    private JSONArray createDefaultStarterExplore() {
        JSONArray arr = new JSONArray();
        try {
            String[][] cats = {
                {"cat-musica", en() ? "Music" : "Música"},
                {"cat-para-ti", en() ? "Made For You" : "Especialmente para ti"},
                {"cat-novedades", en() ? "New Releases" : "Novedades"},
                {"cat-latina", en() ? "Latin" : "Latina"},
                {"cat-urbano", en() ? "Urban" : "Urbano"},
                {"cat-pop", "Pop"},
                {"cat-rock", "Rock"},
                {"cat-dance", en() ? "Dance / Electronic" : "Dance y electrónica"},
            };
            for (String[] pair : cats) {
                JSONObject o = new JSONObject();
                o.put("id", pair[0]);
                o.put("name", pair[1]);
                arr.put(o);
            }
        } catch (Exception ignored) {}
        return arr;
    }

    private JSONArray createDefaultStarterHome() {
        JSONArray arr = new JSONArray();
        try {
            JSONObject s1 = new JSONObject();
            s1.put("title", tr("Recomendados para ti", "Recommended for you"));
            JSONArray i1 = new JSONArray();

            JSONObject dj = new JSONObject();
            dj.put("id", "spotify-dj");
            dj.put("name", tr("Tu DJ Personal", "Your Personal DJ"));
            dj.put("subtitle", tr("Sesión personalizada con voz", "Personalized session with voice"));
            dj.put("is_dj", true);
            i1.put(dj);

            JSONObject liked = new JSONObject();
            liked.put("id", "liked-songs");
            liked.put("name", tr("Canciones que te gustan", "Liked Songs"));
            liked.put("subtitle", tr("Tus favoritas guardadas", "Your saved favorites"));
            i1.put(liked);

            JSONObject topHits = new JSONObject();
            topHits.put("id", "sf-trending-global");
            topHits.put("name", tr("Top Éxitos Global", "Top Hits Global"));
            topHits.put("subtitle", tr("Lo más escuchado ahora", "Most played right now"));
            i1.put(topHits);

            JSONObject urbano = new JSONObject();
            urbano.put("id", "sf-genre-urbano");
            urbano.put("name", "Mix Urbano");
            urbano.put("subtitle", "Reggaetón, trap & ritmos latinos");
            i1.put(urbano);

            JSONObject rock = new JSONObject();
            rock.put("id", "sf-genre-rock");
            rock.put("name", "Mix Rock");
            rock.put("subtitle", "Grandes clásicos y guitarras");
            i1.put(rock);

            JSONObject pop = new JSONObject();
            pop.put("id", "sf-genre-pop");
            pop.put("name", "Mix Pop");
            pop.put("subtitle", "Hits contagiosos y novedades");
            i1.put(pop);

            JSONObject retro = new JSONObject();
            retro.put("id", "sf-decade-2000s");
            retro.put("name", "Mix 2000s");
            retro.put("subtitle", "Nostalgia y temazos de los 2000");
            i1.put(retro);

            s1.put("items", i1);
            arr.put(s1);
        } catch (Exception ignored) {}
        return arr;
    }

    private JSONArray createDefaultStarterLibrary() {
        JSONArray arr = new JSONArray();
        try {
            JSONObject liked = new JSONObject();
            liked.put("id", "liked-songs");
            liked.put("name", tr("Canciones que te gustan", "Liked Songs"));
            liked.put("subtitle", tr("Tus favoritas guardadas", "Your saved favorites"));
            arr.put(liked);

            JSONObject dj = new JSONObject();
            dj.put("id", "spotify-dj");
            dj.put("name", tr("Tu DJ Personal", "Your Personal DJ"));
            dj.put("subtitle", tr("Sesión personalizada con voz", "Personalized session with voice"));
            dj.put("is_dj", true);
            arr.put(dj);

            JSONObject topHits = new JSONObject();
            topHits.put("id", "sf-trending-global");
            topHits.put("name", tr("Top Éxitos Global", "Top Hits Global"));
            topHits.put("subtitle", tr("Lo más escuchado ahora", "Most played right now"));
            arr.put(topHits);

            JSONObject urbano = new JSONObject();
            urbano.put("id", "sf-genre-urbano");
            urbano.put("name", "Mix Urbano");
            urbano.put("subtitle", "Reggaetón, trap & ritmos latinos");
            arr.put(urbano);
        } catch (Exception ignored) {}
        return arr;
    }

    // ------------------------------------------------------------------ lifecycle

    private Intent buildLaunchIntent() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch == null) {
            launch = new Intent();
            launch.setComponent(new ComponentName(this, "com.spotifree.music.MainActivity"));
        }
        return launch;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        current = this;
        loadSaved();
        session = new MediaSessionCompat(this, "Spotifree");
        session.setFlags(MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS);
        Intent launch = buildLaunchIntent();
        session.setSessionActivity(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        session.setCallback(new MediaSessionCompat.Callback() {
            @Override public void onPlay() { sendOrOpen("play", null); }
            @Override public void onPause() { send("pause", null); }
            // Notification swiped away (or "stop" from the car): pause and close the player
            @Override public void onStop() {
                send("pause", null);
                closeSession();
            }
            @Override public void onSkipToNext() { send("next", null); }
            @Override public void onSkipToPrevious() { send("previous", null); }
            @Override public void onSeekTo(long pos) { send("seek", obj("positionMs", pos)); }
            @Override public void onSkipToQueueItem(long id) { if (id >= 999) { pickSource(id); return; } if (!showingSources()) send("playQueueIndex", obj("index", id)); }
            @Override public void onSetShuffleMode(int mode) { send(ACT_SHUFFLE, null); }
            @Override public void onSetRepeatMode(int mode) { send(ACT_REPEAT, null); }
            @Override public boolean onMediaButtonEvent(Intent mediaButtonEvent) {
                if (mediaButtonEvent != null && Intent.ACTION_MEDIA_BUTTON.equals(mediaButtonEvent.getAction())) {
                    android.view.KeyEvent ke = mediaButtonEvent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                    if (ke != null && ke.getAction() == android.view.KeyEvent.ACTION_DOWN) {
                        int code = ke.getKeyCode();
                        if (code == android.view.KeyEvent.KEYCODE_MEDIA_PLAY) {
                            sendOrOpen("play", null);
                            return true;
                        } else if (code == android.view.KeyEvent.KEYCODE_MEDIA_PAUSE) {
                            send("pause", null);
                            return true;
                        } else if (code == android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || code == android.view.KeyEvent.KEYCODE_HEADSETHOOK) {
                            if (playing) send("pause", null); else sendOrOpen("play", null);
                            return true;
                        } else if (code == android.view.KeyEvent.KEYCODE_MEDIA_NEXT) {
                            send("next", null);
                            return true;
                        } else if (code == android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS) {
                            send("previous", null);
                            return true;
                        }
                    }
                }
                return super.onMediaButtonEvent(mediaButtonEvent);
            }
            // "toggleShuffle:on" -> "toggleShuffle" (one id per state, see refresh())
            @Override public void onCustomAction(String action, Bundle extras) {
                if (action != null && action.startsWith("sources:")) { toggleSources(); return; }
                int cut = action == null ? -1 : action.indexOf(':');
                send(cut > 0 ? action.substring(0, cut) : action, null);
            }
            @Override public void onPlayFromMediaId(String mediaId, Bundle extras) {
                if (mediaId != null && mediaId.startsWith("source:")) {
                    try { pickSource(Long.parseLong(mediaId.substring(7))); } catch (NumberFormatException ignored) {}
                    return;
                }
                if ("noop".equals(mediaId)) { sendOrOpen("play", null); return; }
                activeBrowseMediaId = mediaId != null ? mediaId : "";
                activeBrowseForTrackId = "";
                sendOrOpen("playFromMediaId", obj("mediaId", mediaId));
            }
            @Override public void onPlayFromSearch(String query, Bundle extras) {
                sendOrOpen("playFromSearch", obj("query", query == null ? "" : query));
            }
            @Override public void onPrepare() { /* the app keeps the session ready */ }
        });
        session.setActive(true);
        setSessionToken(session.getSessionToken());
        createChannel();
        startExternalAudioMonitoring();
        refresh();
        if (queue != null && queue.length() > 0) {
            refreshQueue();
        }
    }

    @SuppressWarnings("deprecation")
    private volatile int baselineRecordings;

    private int recordingCount() {
        if (audioManager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return 0;
        try {
            List<AudioRecordingConfiguration> configs = audioManager.getActiveRecordingConfigurations();
            int count = 0;
            if (configs != null) for (AudioRecordingConfiguration config : configs) {
                if (Build.VERSION.SDK_INT >= 29 && config.isClientSilenced()) continue;
                count++;
            }
            return count;
        } catch (RuntimeException ignored) { return 0; }
    }

    // Some devices keep a microphone open while idle. Only a new recording interrupts play.
    void capturePlaybackBaseline() {
        baselineRecordings = recordingCount();
    }

    boolean isExternalAudioBlockingNow(boolean includeAnyMediaWhilePaused) {
        if (audioManager == null) return false;
        try {
            int mode = audioManager.getMode();
            if (mode == AudioManager.MODE_IN_COMMUNICATION
                || mode == AudioManager.MODE_IN_CALL
                || mode == AudioManager.MODE_RINGTONE) return true;
            // A Bluetooth SCO route alone is not a call.
            int recordings = recordingCount();
            baselineRecordings = Math.min(baselineRecordings, recordings);
            if (recordings > baselineRecordings) return true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                List<AudioPlaybackConfiguration> configs = audioManager.getActivePlaybackConfigurations();
                if (configs != null) {
                    int mediaCount = 0;
                    for (AudioPlaybackConfiguration cfg : configs) {
                        if (cfg == null) continue;
                        AudioAttributes aa = cfg.getAudioAttributes();
                        if (aa == null) continue;
                        int usage = aa.getUsage();
                        int content = aa.getContentType();
                        boolean isVoiceOrCall = usage == AudioAttributes.USAGE_VOICE_COMMUNICATION
                            || usage == AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING
                            || usage == AudioAttributes.USAGE_NOTIFICATION_RINGTONE
                            || usage == AudioAttributes.USAGE_ASSISTANT
                            || usage == AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE
                            || usage == AudioAttributes.USAGE_ALARM;
                        boolean isSpeech = !djSpeaking && usage != AudioAttributes.USAGE_MEDIA
                            && content == AudioAttributes.CONTENT_TYPE_SPEECH;
                        if (isVoiceOrCall || isSpeech) {
                            return true;
                        }
                        if (usage == AudioAttributes.USAGE_MEDIA || usage == AudioAttributes.USAGE_GAME) {
                            mediaCount++;
                        }
                    }
                    if (includeAnyMediaWhilePaused && !playing && mediaCount > 0) {
                        return true;
                    }
                    // Note: Do NOT flag playing && mediaCount >= 2 here, because Spotifree's own WebView
                    // legitimately runs the silent MediaSession carrier alongside the active audio/YouTube/crossfade deck.
                }
            }
            if (includeAnyMediaWhilePaused && !playing) {
                // Give external apps & Spotifree's WebView 1100ms to finish transitioning before checking idle
                if (SystemClock.elapsedRealtime() - interruptionStartedAtMs < 1100L) {
                    return true;
                }
                if (audioManager.isMusicActive()) {
                    return true;
                }
            }
        } catch (Throwable ignored) {}
        return false;
    }

    void onSystemInterruptionUpdated(boolean interrupted) {
        interruptedBySystem = interrupted;
        if (!interrupted) {
            pausedForExternalAudio = false;
            interruptionStartedAtMs = 0L;
            main.removeCallbacks(pollInterruptionEndTask);
            main.removeCallbacks(resumeAfterSettleTask);
        } else {
            if (interruptionStartedAtMs == 0L) {
                interruptionStartedAtMs = SystemClock.elapsedRealtime();
            }
            main.removeCallbacks(resumeAfterSettleTask);
            main.removeCallbacks(pollInterruptionEndTask);
            main.postDelayed(pollInterruptionEndTask, 500L);
        }
    }

    private void evaluateExternalAudio(boolean fromNoisy) {
        if (audioManager == null) return;
        if (fromNoisy) {
            // Headphones/Bluetooth disconnected: pause and stay paused (do not auto-resume onto speaker)
            pausedForExternalAudio = false;
            interruptedBySystem = false;
            main.removeCallbacks(pollInterruptionEndTask);
            main.removeCallbacks(resumeAfterSettleTask);
            // The WebView may already report paused while a recovery is pending.
            JSONObject reason = new JSONObject();
            try { reason.put("reason", "output_lost"); } catch (Exception ignored) {}
            SpotifreeMediaPlugin.emit("pause", reason);
            return;
        }

        boolean speechOrCommActive = isExternalAudioBlockingNow(false);

        if (playing) {
            if (speechOrCommActive) {
                main.removeCallbacks(resumeAfterSettleTask);
                pausedForExternalAudio = true;
                interruptedBySystem = true;
                interruptionStartedAtMs = SystemClock.elapsedRealtime();
                JSONObject payload = new JSONObject();
                try {
                    payload.put("state", "pause");
                    payload.put("reason", audioManager.getMode() != AudioManager.MODE_NORMAL
                        ? "communication"
                        : recordingCount() > baselineRecordings ? "recording" : "speech");
                } catch (Exception ignored) {}
                SpotifreeMediaPlugin.emit("audioInterruption", payload);
                main.removeCallbacks(pollInterruptionEndTask);
                main.postDelayed(pollInterruptionEndTask, 500L);
            }
            return;
        }

        if (pausedForExternalAudio || interruptedBySystem) {
            boolean stillBusy = isExternalAudioBlockingNow(true);
            main.removeCallbacks(pollInterruptionEndTask);
            if (stillBusy) {
                main.postDelayed(pollInterruptionEndTask, 500L);
                main.removeCallbacks(resumeAfterSettleTask);
            } else {
                main.removeCallbacks(resumeAfterSettleTask);
                main.postDelayed(resumeAfterSettleTask, 600L);
            }
        }
    }

    private void syncExternalAudioWatchdog() {
        main.removeCallbacks(activePlaybackWatchdog);
        if (playing) {
            main.postDelayed(activePlaybackWatchdog, 1000L);
        }
    }

    private void startExternalAudioMonitoring() {
        try {
            audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) return;
            if (playing) capturePlaybackBaseline();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioPlaybackCallback == null) {
                audioPlaybackCallback = new AudioManager.AudioPlaybackCallback() {
                    @Override
                    public void onPlaybackConfigChanged(List<AudioPlaybackConfiguration> configs) {
                        main.post(() -> evaluateExternalAudio(false));
                    }
                };
                audioManager.registerAudioPlaybackCallback(audioPlaybackCallback, main);
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && audioRecordingCallback == null) {
                AudioManager.AudioRecordingCallback recCb = new AudioManager.AudioRecordingCallback() {
                    @Override
                    public void onRecordingConfigChanged(List<AudioRecordingConfiguration> configs) {
                        main.post(() -> evaluateExternalAudio(false));
                    }
                };
                audioRecordingCallback = recCb;
                audioManager.registerAudioRecordingCallback(recCb, main);
            }

            if (Build.VERSION.SDK_INT >= 31 && modeChangedListener == null) {
                AudioManager.OnModeChangedListener listener = mode -> main.post(() -> evaluateExternalAudio(false));
                modeChangedListener = listener;
                audioManager.addOnModeChangedListener(main::post, listener);
            }

            if (audioInterruptionReceiver == null) {
                audioInterruptionReceiver = new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context context, Intent intent) {
                        if (intent == null) return;
                        String act = intent.getAction();
                        if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(act)) {
                            main.post(() -> evaluateExternalAudio(true));
                        } else if (AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED.equals(act)) {
                            int scoState = intent.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, AudioManager.SCO_AUDIO_STATE_DISCONNECTED);
                            bluetoothScoActive = scoState == AudioManager.SCO_AUDIO_STATE_CONNECTED
                                || scoState == AudioManager.SCO_AUDIO_STATE_CONNECTING;
                            main.post(() -> evaluateExternalAudio(false));
                        }
                    }
                };
                IntentFilter filter = new IntentFilter();
                filter.addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
                filter.addAction(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED);
                ContextCompat.registerReceiver(this, audioInterruptionReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
            }
        } catch (Throwable ignored) {}
    }

    private void stopExternalAudioMonitoring() {
        main.removeCallbacks(activePlaybackWatchdog);
        main.removeCallbacks(pollInterruptionEndTask);
        main.removeCallbacks(resumeAfterSettleTask);
        try {
            if (audioManager != null && audioPlaybackCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioManager.unregisterAudioPlaybackCallback(audioPlaybackCallback);
            }
        } catch (Throwable ignored) {}
        audioPlaybackCallback = null;
        try {
            if (audioManager != null && audioRecordingCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                audioManager.unregisterAudioRecordingCallback((AudioManager.AudioRecordingCallback) audioRecordingCallback);
            }
        } catch (Throwable ignored) {}
        audioRecordingCallback = null;
        try {
            if (audioManager != null && modeChangedListener != null && Build.VERSION.SDK_INT >= 31) {
                audioManager.removeOnModeChangedListener((AudioManager.OnModeChangedListener) modeChangedListener);
            }
        } catch (Throwable ignored) {}
        modeChangedListener = null;
        try {
            if (audioInterruptionReceiver != null) {
                unregisterReceiver(audioInterruptionReceiver);
            }
        } catch (Throwable ignored) {}
        audioInterruptionReceiver = null;
    }

    private static JSONObject obj(String k, Object v) {
        JSONObject o = new JSONObject();
        try { o.put(k, v); } catch (Exception ignored) {}
        return o;
    }

    private void send(String action, JSONObject data) {
        // Only explicit playback requests may launch a closed app.
        SpotifreeMediaPlugin.emit(action, data);
    }

    private void sendOrOpen(String action, JSONObject data) {
        sessionOpen = true;
        SpotifreeWebView.sync();
        main.removeCallbacks(pendingOpenTimeoutTask);
        if (session != null) {
            session.setPlaybackState(new PlaybackStateCompat.Builder()
                .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE |
                            PlaybackStateCompat.ACTION_SKIP_TO_NEXT | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS |
                            PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID | PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH)
                .setState(PlaybackStateCompat.STATE_BUFFERING, 0, 1.0f)
                .build());
        }
        if (!SpotifreeMediaPlugin.emit(action, data)) {
            // App UI not running: open it, the command is delivered when it loads
            SpotifreeMediaPlugin.setPending(action, data);
            openApp();
            main.postDelayed(pendingOpenTimeoutTask, 6500);
        }
    }

    private void openApp() {
        try {
            Intent launch = buildLaunchIntent();
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            // Android 10-15 Background Activity Launch (BAL) bypass via PendingIntent with explicit start mode
            if (Build.VERSION.SDK_INT >= 34) {
                try {
                    android.app.ActivityOptions opts = android.app.ActivityOptions.makeBasic();
                    opts.setPendingIntentBackgroundActivityStartMode(android.app.ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED);
                    PendingIntent pi = PendingIntent.getActivity(this, 1001, launch,
                        PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT, opts.toBundle());
                    pi.send();
                    return;
                } catch (Throwable ignored) {}
            }
            PendingIntent pi = PendingIntent.getActivity(this, 1001, launch,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            try {
                pi.send();
                return;
            } catch (Throwable ignored) {}
            startActivity(launch);
            return;
        } catch (Exception e) {
            android.util.Log.w("SpotifreeMedia", "Could not start activity from service: " + e.getMessage());
        }
    }

    /** Error on the car screen, with an "Abrir Spotifree" button that opens the app on the phone */
    private void setError(String msg) {
        setError(msg, PlaybackStateCompat.ERROR_CODE_APP_ERROR);
    }

    private void setError(String msg, int code) {
        if (session == null) return;
        Bundle extras = new Bundle();
        Intent launch = buildLaunchIntent();
        extras.putString(ERROR_ACTION_LABEL, tr("Abrir Spotifree", "Open Spotifree"));
        extras.putParcelable(ERROR_ACTION_INTENT, PendingIntent.getActivity(this, 1, launch,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        session.setPlaybackState(new PlaybackStateCompat.Builder()
            .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID | PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH)
            .setState(PlaybackStateCompat.STATE_ERROR, 0, 0f)
            .setErrorMessage(code, msg)
            .setExtras(extras)
            .build());
    }

    /** Prevents ForegroundServiceDidNotStartInTimeException when started by MediaButtonReceiver / background intents */
    private void ensureForegroundSafeForStartCommand() {
        if (foreground) return;
        try {
            createChannel();
            Notification n = buildNotification();
            int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
            ServiceCompat.startForeground(this, NOTIF_ID, n, type);
            foreground = true;
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String action = intent.getAction();
            boolean mayRequireForeground = Intent.ACTION_MEDIA_BUTTON.equals(action)
                || "com.spotifree.music.ACTION_PLAY".equals(action)
                || "com.spotifree.music.ACTION_PAUSE".equals(action)
                || "com.spotifree.music.ACTION_NEXT".equals(action)
                || "com.spotifree.music.ACTION_PREVIOUS".equals(action)
                || "com.spotifree.music.ACTION_TOGGLE".equals(action)
                || "com.spotifree.music.ACTION_SHUFFLE".equals(action)
                || "com.spotifree.music.ACTION_LIKE".equals(action)
                || "com.spotifree.music.ACTION_REPEAT".equals(action)
                || ACTION_UPDATE.equals(action);
            if (mayRequireForeground && !foreground) {
                ensureForegroundSafeForStartCommand();
            }
            if (Intent.ACTION_MEDIA_BUTTON.equals(action)) {
                MediaButtonReceiver.handleIntent(session, intent);
            } else if ("com.spotifree.music.ACTION_PLAY".equals(action) || "play".equalsIgnoreCase(intent.getStringExtra("command"))) {
                sendOrOpen("play", null);
            } else if ("com.spotifree.music.ACTION_PAUSE".equals(action) || "pause".equalsIgnoreCase(intent.getStringExtra("command"))) {
                send("pause", null);
            } else if ("com.spotifree.music.ACTION_NEXT".equals(action) || "next".equalsIgnoreCase(intent.getStringExtra("command"))) {
                send("next", null);
            } else if ("com.spotifree.music.ACTION_PREVIOUS".equals(action) || "previous".equalsIgnoreCase(intent.getStringExtra("command"))) {
                send("previous", null);
            } else if ("com.spotifree.music.ACTION_TOGGLE".equals(action) || "togglepause".equalsIgnoreCase(intent.getStringExtra("command"))) {
                if (playing) send("pause", null); else sendOrOpen("play", null);
            } else if ("com.spotifree.music.ACTION_SHUFFLE".equals(action) || "toggleShuffle".equalsIgnoreCase(intent.getStringExtra("command"))) {
                send("toggleShuffle", null);
            } else if ("com.spotifree.music.ACTION_LIKE".equals(action) || "toggleLike".equalsIgnoreCase(intent.getStringExtra("command"))) {
                send("toggleLike", null);
            } else if ("com.spotifree.music.ACTION_REPEAT".equals(action) || "cycleRepeat".equalsIgnoreCase(intent.getStringExtra("command"))) {
                send("cycleRepeat", null);
            }
        }
        refresh();
        if (foreground && !playing && !keepAlive()) {
            exitForeground();
        }
        return START_NOT_STICKY;
    }

    // ------------------------------------------------------------------ now playing

    /** Re-reads the static state into the session, the notification and the foreground status. */
    void refresh() {
        if (session == null) return;
        if (playing || SpotifreeMediaPlugin.isAppRunning()) {
            main.removeCallbacks(pendingOpenTimeoutTask);
        }
        if (playing || (hasTrackNow() && !restoredOnly)) {
            sessionOpen = true;
            SpotifreeWebView.sync();
        }
        if (!loggedIn && (title == null || title.isEmpty())) {
            setError(tr("Inicia sesión en Spotifree en el móvil", "Sign in to Spotifree on your phone"),
                PlaybackStateCompat.ERROR_CODE_AUTHENTICATION_EXPIRED);
            return;
        }
        boolean hasTrack = title != null && !title.trim().isEmpty();
        boolean hasLyric = lyricLine != null && !lyricLine.trim().isEmpty();
        // Car screens / Bluetooth stereos show title + artist: the lyric line goes in the artist slot
        String shownArtist = hasLyric ? lyricLine.trim() : artist;
        String shownAlbum = hasLyric ? artist : album;
        Uri artUri = SpotifreeArtProvider.uriFor(this, artworkUrl);
        if (artUri == null) artUri = SpotifreeArtProvider.logoUri(this);

        MediaMetadataCompat.Builder mb = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_MEDIA_ID, trackId)
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, shownArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, shownArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, shownAlbum)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_DESCRIPTION, shownAlbum)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durationMs)
            .putLong(IS_EXPLICIT, explicit ? 1L : 0L);
        if (artUri != null) {
            mb.putString(MediaMetadataCompat.METADATA_KEY_ALBUM_ART_URI, artUri.toString());
            mb.putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON_URI, artUri.toString());
            mb.putString(MediaMetadataCompat.METADATA_KEY_ART_URI, artUri.toString());
        }
        Bitmap metadataArt = (art != null && artworkUrl != null && artworkUrl.equals(loadedArtUrl)) ? art : null;
        if (metadataArt == null) {
            try {
                File lf = SpotifreeArtProvider.logoFile(this);
                if (lf != null && lf.exists()) {
                    metadataArt = decodeScaledBitmap(lf, 384);
                }
            } catch (Exception ignored) {}
        }
        if (metadataArt != null) {
            mb.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, metadataArt);
            mb.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, metadataArt);
            mb.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, metadataArt);
        }
        session.setMetadata(mb.build());

        long actions = PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_SKIP_TO_NEXT | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
            | PlaybackStateCompat.ACTION_SEEK_TO | PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID
            | PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH | PlaybackStateCompat.ACTION_SKIP_TO_QUEUE_ITEM
            | PlaybackStateCompat.ACTION_SET_SHUFFLE_MODE | PlaybackStateCompat.ACTION_SET_REPEAT_MODE
            | PlaybackStateCompat.ACTION_STOP;

        PlaybackStateCompat.Builder sb = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(playing
                ? PlaybackStateCompat.STATE_PLAYING
                : (hasTrack ? PlaybackStateCompat.STATE_PAUSED : PlaybackStateCompat.STATE_NONE),
                positionMs, playing ? 1f : 0f, SystemClock.elapsedRealtime());

        // Keep active queue item stable so Android Auto does not reset queue scroll on state updates
        long activeQueueId = MediaSessionCompat.QueueItem.UNKNOWN_ID;
        JSONArray curQ = queue;
        if (curQ != null && trackId != null && !trackId.isEmpty()) {
            for (int i = 0; i < curQ.length() && i < 40; i++) {
                JSONObject item = curQ.optJSONObject(i);
                if (item != null && trackId.equals(item.optString("id"))) {
                    activeQueueId = i;
                    break;
                }
            }
        }
        if (!sourceTrack.isEmpty() && !showingSources()) refreshQueue();
        if (showingSources()) activeQueueId = MediaSessionCompat.QueueItem.UNKNOWN_ID;
        sb.setActiveQueueItemId(activeQueueId);
        if (!trackId.isEmpty()) sb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(
            showingSources() ? "sources:close" : "sources:open",
            showingSources() ? tr("Volver a la cola","Restore queue") : tr("Fuentes de audio en la cola","Audio sources in queue"),
            showingSources() ? android.R.drawable.ic_menu_revert : android.R.drawable.ic_menu_search).build());
        // Spotify-style buttons on the car's "now playing" screen. Each state has its own action
        // id: Android Auto keeps the icon of an id it already knows, so with a single id the
        // shuffle / repeat / like buttons did not show the phone's state.
        int likeIcon = useStar
            ? (liked ? R.drawable.ic_car_star_filled : R.drawable.ic_car_star)
            : (liked ? R.drawable.ic_car_heart_filled : R.drawable.ic_car_heart);
        sb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(ACT_LIKE + (liked ? ":on" : ":off"),
            liked ? tr("Quitar de Me gusta", "Remove from Liked Songs") : tr("Me gusta", "Like"),
            likeIcon).build());
        if (dislikeEnabled) {
            sb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(ACT_DISLIKE + (disliked ? ":on" : ":off"),
                tr("No me gusta", "Dislike"),
                R.drawable.ic_car_dislike).build());
        }
        String shufMode = (shuffleMode != null && !shuffleMode.isEmpty()) ? shuffleMode : (shuffle ? "all" : "off");
        boolean shufActive = "all".equals(shufMode) || "smart".equals(shufMode);
        String shufLabel = "smart".equals(shufMode)
            ? tr("Aleatorio inteligente (desactivar)", "Smart Shuffle (off)")
            : "all".equals(shufMode)
                ? tr("Aleatorio (activar inteligente)", "Shuffle on (Smart Shuffle)")
                : tr("Activar aleatorio", "Shuffle off");
        int shufIcon = "smart".equals(shufMode)
            ? R.drawable.ic_car_shuffle_smart
            : "all".equals(shufMode)
                ? R.drawable.ic_car_shuffle_on
                : R.drawable.ic_car_shuffle_off;
        sb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(ACT_SHUFFLE + ":" + shufMode,
            shufLabel,
            shufIcon).build());
        sb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(ACT_REPEAT + ":" + repeat,
            "one".equals(repeat) ? tr("Repetir una", "Repeat one") : "all".equals(repeat) ? tr("Repetir todo", "Repeat all") : tr("Repetir", "Repeat"),
            "one".equals(repeat) ? R.drawable.ic_car_repeat_one : "all".equals(repeat) ? R.drawable.ic_car_repeat_on : R.drawable.ic_car_repeat).build());
        if (trackId != null && !trackId.isEmpty()) {
            if (activeBrowseForTrackId.isEmpty() && !activeBrowseMediaId.isEmpty()) {
                activeBrowseForTrackId = trackId;
            } else if (!activeBrowseForTrackId.equals(trackId)) {
                activeBrowseMediaId = "";
                activeBrowseForTrackId = "";
            }
            Bundle stateExtras = new Bundle();
            stateExtras.putString(PLAYBACK_MEDIA_ID_EXTRA, !activeBrowseMediaId.isEmpty() ? activeBrowseMediaId : trackId);
            sb.setExtras(stateExtras);
        }
        session.setPlaybackState(sb.build());
        session.setShuffleMode(shufActive ? PlaybackStateCompat.SHUFFLE_MODE_ALL : PlaybackStateCompat.SHUFFLE_MODE_NONE);
        session.setRepeatMode("one".equals(repeat) ? PlaybackStateCompat.REPEAT_MODE_ONE
            : "all".equals(repeat) ? PlaybackStateCompat.REPEAT_MODE_ALL : PlaybackStateCompat.REPEAT_MODE_NONE);

        holdLocks(playing);
        syncExternalAudioWatchdog();
        maybeLoadArt();
        updateNotification();
        SpotifreeWidget.update(this);
    }

    /** Upcoming songs as the session queue (the car's queue button) */
    // Android Auto renders the media session queue. Keep the actual playback queue intact.
    private String sourceTrack = "";
    private long sourceGeneration;
    private JSONArray sourceRows;
    private boolean showingSources() { return !sourceTrack.isEmpty() && sourceTrack.equals(trackId); }
    private void toggleSources() {
        if (showingSources()) {
            sourceTrack = "";
        } else {
            sourceTrack = trackId;
            sourceRows = null;
            sourceGeneration = android.os.SystemClock.elapsedRealtime();
            JSONObject data = obj("id", trackId);
            try { data.put("requestId", String.valueOf(sourceGeneration)); } catch (Exception ignored) {}
            send("loadSources", data);
            long request = sourceGeneration;
            main.postDelayed(() -> {
                if (showingSources() && request == sourceGeneration && sourceRows == null) {
                    sourceRows = new JSONArray();
                    refreshQueue();
                }
            }, 10000);
        }
        refreshQueue();
        refresh();
    }
    void acceptSources(String song, String request, JSONArray rows) {
        main.post(() -> {
            if (!showingSources() || !song.equals(trackId) || !request.equals(String.valueOf(sourceGeneration))) return;
            sourceRows = rows != null ? rows : new JSONArray();
            refreshQueue();
        });
    }
    private void pickSource(long key) {
        if (!showingSources() || sourceRows == null) return;
        long index = key - sourceGeneration * 1000L;
        if (index < 0 || index >= sourceRows.length()) return;
        JSONObject row = sourceRows.optJSONObject((int) index);
        if (row == null) return;
        JSONObject data = obj("id", trackId);
        try { data.put("mediaId", row.optString("id")); } catch (Exception ignored) { return; }
        send("selectSource", data);
        toggleSources();
    }
    void refreshQueue() {
        if (session == null) return;
        if (showingSources()) {
            lastAppliedQueueSig = "#sources";
            List<MediaSessionCompat.QueueItem> list = new ArrayList<>();
            for (int i=0; sourceRows!=null && i<sourceRows.length(); i++) {
                JSONObject row = sourceRows.optJSONObject(i);
                if (row == null) continue;
                long key = sourceGeneration * 1000L + i;
                list.add(new MediaSessionCompat.QueueItem(new MediaDescriptionCompat.Builder()
                    .setMediaId("source:"+key).setTitle(row.optString("title")).setSubtitle(row.optString("artist")).build(),key));
            }
            if (list.isEmpty()) list.add(new MediaSessionCompat.QueueItem(new MediaDescriptionCompat.Builder()
                .setMediaId("source:0").setTitle(sourceRows==null ? tr("Buscando...", "Searching...") : tr("Sin fuentes", "No sources")).build(), 999));
            session.setQueueTitle(tr("Fuentes de audio","Audio sources"));
            session.setQueue(list);
            notifyChildrenChanged("queue");
            return;
        }
        sourceTrack = "";
        JSONArray q = queue;

        // Build structural signature of the queue to prevent resetting scroll on non-structural updates
        StringBuilder sb = new StringBuilder();
        for (int i = 0; q != null && i < q.length() && i < 40; i++) {
            JSONObject t = q.optJSONObject(i);
            if (t == null) continue;
            sb.append(t.optString("id", String.valueOf(i))).append("|")
              .append(t.optString("title")).append(";");
        }
        String currentSig = sb.toString();
        if (currentSig.equals(lastAppliedQueueSig)) {
            return; // Queue structure unchanged: skip notifyChildrenChanged to prevent Android Auto scroll reset
        }
        lastAppliedQueueSig = currentSig;

        List<MediaSessionCompat.QueueItem> items = new ArrayList<>();
        for (int i = 0; q != null && i < q.length() && i < 40; i++) {
            JSONObject t = q.optJSONObject(i);
            if (t == null) continue;
            MediaDescriptionCompat d = new MediaDescriptionCompat.Builder()
                .setMediaId("q:" + i)
                .setTitle(t.optString("title"))
                .setSubtitle(t.optString("artist"))
                .setIconUri(SpotifreeArtProvider.uriFor(this, t.optString("image", null)))
                .build();
            items.add(new MediaSessionCompat.QueueItem(d, i));
        }
        session.setQueue(items);
        session.setQueueTitle(tr("A continuación", "Up next"));
        notifyChildrenChanged("queue");
    }

    @Nullable
    static Bitmap decodeScaledBitmap(@Nullable File f, int maxSize) {
        if (f == null || !f.exists()) return null;
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(f.getAbsolutePath(), opts);
            int w = opts.outWidth;
            int h = opts.outHeight;
            if (w <= 0 || h <= 0) return null;
            int sample = 1;
            while ((w / sample) > maxSize || (h / sample) > maxSize) {
                sample *= 2;
            }
            opts.inJustDecodeBounds = false;
            opts.inSampleSize = Math.max(1, sample);
            opts.inPreferredConfig = Bitmap.Config.RGB_565;
            Bitmap decoded = BitmapFactory.decodeFile(f.getAbsolutePath(), opts);
            if (decoded != null && (decoded.getWidth() > maxSize || decoded.getHeight() > maxSize)) {
                float ratio = Math.min((float) maxSize / decoded.getWidth(), (float) maxSize / decoded.getHeight());
                int targetW = Math.max(1, Math.round(decoded.getWidth() * ratio));
                int targetH = Math.max(1, Math.round(decoded.getHeight() * ratio));
                Bitmap scaled = Bitmap.createScaledBitmap(decoded, targetW, targetH, true);
                if (scaled != decoded) decoded.recycle();
                return scaled;
            }
            return decoded;
        } catch (Throwable t) {
            return null;
        }
    }

    private void maybeLoadArt() {
        final String url = artworkUrl;
        if (url == null || url.isEmpty() || url.equals(loadedArtUrl)) return;
        loadedArtUrl = url;
        art = null;
        io.execute(() -> {
            Bitmap bmp = null;
            try {
                File f = SpotifreeArtProvider.cachedFile(getApplicationContext(), url);
                if (f != null) bmp = decodeScaledBitmap(f, 384);
            } catch (Exception ignored) {}
            final Bitmap result = bmp;
            main.post(() -> {
                if (url.equals(loadedArtUrl)) {
                    // Failed download: forget it so the next refresh tries again (a few times)
                    if (result == null && artRetries++ < 3) main.postDelayed(() -> { if (url.equals(loadedArtUrl) && art == null) loadedArtUrl = ""; }, 5000);
                    else if (result != null) artRetries = 0;
                    art = result;
                    SpotifreeWidget.setArt(result);
                    refresh();
                }
            });
        });
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, tr("Reproducción", "Playback"), NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification() {
        boolean hasLyric = lyricLine != null && !lyricLine.trim().isEmpty();
        Bitmap notifArt = art;
        if (notifArt == null) {
            try {
                File lf = SpotifreeArtProvider.logoFile(this);
                if (lf != null && lf.exists()) notifArt = decodeScaledBitmap(lf, 256);
            } catch (Exception ignored) {}
        }
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_spotifree)
            .setContentTitle(title == null || title.isEmpty() ? "Spotifree" : title)
            .setContentText(hasLyric ? lyricLine.trim() : artist)
            .setSubText(hasLyric ? artist : null)
            .setLargeIcon(notifArt)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(session.getController().getSessionActivity())
            .setDeleteIntent(MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_STOP))
            .addAction(new NotificationCompat.Action(R.drawable.ic_stat_prev, tr("Anterior", "Previous"),
                MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS)))
            .addAction(playing
                ? new NotificationCompat.Action(R.drawable.ic_stat_pause, tr("Pausar", "Pause"),
                    MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_PAUSE))
                : new NotificationCompat.Action(R.drawable.ic_stat_play, tr("Reproducir", "Play"),
                    MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_PLAY)))
            .addAction(new NotificationCompat.Action(R.drawable.ic_stat_next, tr("Siguiente", "Next"),
                MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_SKIP_TO_NEXT)))
            .setStyle(new androidx.media.app.NotificationCompat.MediaStyle()
                .setMediaSession(session.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2));
        return b.build();
    }

    private boolean hasTrackNow() {
        return title != null && !title.trim().isEmpty();
    }

    private void updateNotification() {
        if (title == null || title.isEmpty()) return;
        if (restoredOnly && !playing && !foreground) return;
        Notification n = buildNotification();
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (playing || (foreground && keepAlive() && title != null && !title.isEmpty())) {
            try {
                int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
                ServiceCompat.startForeground(this, NOTIF_ID, n, type);
                foreground = true;
            } catch (Exception e) {
                // Not allowed to go foreground right now (app in background on Android 12+)
                if (nm != null) nm.notify(NOTIF_ID, n);
            }
        } else {
            if (foreground) {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH);
                foreground = false;
            }
            if (nm != null) nm.notify(NOTIF_ID, n);
        }
    }

    // ------------------------------------------------------------------ browsing (Android Auto)

    @Nullable
    @Override
    public BrowserRoot onGetRoot(@NonNull String clientPackageName, int clientUid, @Nullable Bundle rootHints) {
        loadSaved();
        Bundle extras = new Bundle();
        extras.putBoolean("android.media.browse.CONTENT_STYLE_SUPPORTED", true);
        extras.putInt(BROWSABLE_HINT, STYLE_GRID);
        extras.putInt(PLAYABLE_HINT, STYLE_LIST);
        extras.putBoolean("android.media.browse.SEARCH_SUPPORTED", true);
        // Buttons on the items of a list: queue / like on songs, shuffle on playlists
        ArrayList<Bundle> actions = new ArrayList<>();
        actions.add(browseAction(CBA_QUEUE, tr("Añadir a la cola", "Add to queue"), R.drawable.ic_car_queue_add));
        int browseLikeIcon = useStar ? R.drawable.ic_car_star : R.drawable.ic_car_heart;
        actions.add(browseAction(CBA_LIKE, tr("Me gusta", "Like"), browseLikeIcon));
        actions.add(browseAction(CBA_SHUFFLE, tr("Reproducir en aleatorio", "Shuffle play"), R.drawable.ic_car_shuffle));
        extras.putParcelableArrayList(CBA_ROOT_LIST, actions);
        if (rootHints != null && rootHints.getBoolean(BrowserRoot.EXTRA_RECENT, false)) {
            return new BrowserRoot("recent_root", extras);
        }
        if (rootHints != null && rootHints.getBoolean(BrowserRoot.EXTRA_SUGGESTED, false)) {
            return new BrowserRoot("suggested_root", extras);
        }
        return new BrowserRoot("root", extras);
    }

    private Bundle browseAction(String id, String label, int iconRes) {
        Bundle b = new Bundle();
        b.putString(CBA_ID, id);
        b.putString(CBA_LABEL, label);
        b.putString(CBA_ICON, "android.resource://" + getPackageName() + "/" + iconRes);
        return b;
    }

    /** A browse button was pressed on an item (Android Auto) */
    @Override
    public void onCustomAction(@NonNull String action, Bundle extras, @NonNull Result<Bundle> result) {
        String mediaId = extras != null ? extras.getString(CBA_MEDIA_ID, "") : "";
        Bundle out = new Bundle();
        if (CBA_QUEUE.equals(action)) {
            send("addToQueue", obj("mediaId", mediaId));
            out.putString(CBA_RESULT_MESSAGE, tr("Añadida a la cola", "Added to queue"));
        } else if (CBA_LIKE.equals(action)) {
            send("likeItem", obj("mediaId", mediaId));
            out.putString(CBA_RESULT_MESSAGE, tr("Guardada en Canciones que te gustan", "Saved to Liked Songs"));
        } else if (CBA_SHUFFLE.equals(action)) {
            sendOrOpen("playFromMediaId", obj("mediaId", "shuf:" + (mediaId.startsWith("pl:") ? mediaId.substring(3) : mediaId)));
        } else {
            result.sendError(null);
            return;
        }
        result.sendResult(out);
    }

    /** A song in a list: cover, explicit badge, offline badge, queue / like buttons */
    private MediaBrowserCompat.MediaItem trackItem(String mediaId, JSONObject t, @Nullable String group) {
        Bundle ex = new Bundle();
        if (t.optBoolean("explicit", false)) ex.putLong(IS_EXPLICIT, 1L);
        if (t.optBoolean("downloaded", false)) ex.putLong(DOWNLOAD_STATUS, STATUS_DOWNLOADED);
        ex.putInt(SINGLE_ITEM_STYLE, STYLE_LIST);
        ArrayList<String> ids = new ArrayList<>();
        ids.add(CBA_QUEUE);
        ids.add(CBA_LIKE);
        ex.putStringArrayList(CBA_ITEM_IDS, ids);
        if (group != null) ex.putString(GROUP_TITLE, group);
        return item(mediaId, t.optString("title"), t.optString("artist"), t.optString("image", null), false, ex);
    }

    private MediaBrowserCompat.MediaItem item(String id, String t, String sub, @Nullable String image, boolean browsable, @Nullable Bundle extras) {
        String safeTitle = (t == null || t.trim().isEmpty()) ? "Spotifree" : t.trim();
        MediaDescriptionCompat.Builder d = new MediaDescriptionCompat.Builder().setMediaId(id).setTitle(safeTitle).setSubtitle(sub);
        Uri icon = SpotifreeArtProvider.uriFor(this, image);
        if (icon == null && !"noop".equals(id)) icon = SpotifreeArtProvider.logoUri(this);
        if (icon != null) d.setIconUri(icon);
        if (extras != null) d.setExtras(extras);
        return new MediaBrowserCompat.MediaItem(d.build(), browsable ? MediaBrowserCompat.MediaItem.FLAG_BROWSABLE : MediaBrowserCompat.MediaItem.FLAG_PLAYABLE);
    }

    private final Map<Integer, Bitmap> tabBitmapCache = new ConcurrentHashMap<>();

    @Nullable
    private Bitmap getTabBitmap(int iconRes) {
        Bitmap cached = tabBitmapCache.get(iconRes);
        if (cached != null && !cached.isRecycled()) return cached;
        try {
            Drawable d = ContextCompat.getDrawable(this, iconRes);
            if (d == null) d = getDrawable(iconRes);
            if (d == null) return null;

            int size = 96;
            int pad = 12;
            Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(b);
            d.setBounds(pad, pad, size - pad, size - pad);
            d.draw(c);

            tabBitmapCache.put(iconRes, b);
            return b;
        } catch (Exception e) {
            return null;
        }
    }

    private MediaBrowserCompat.MediaItem tabItem(String id, String t, int iconRes, int browsableStyle) {
        Bundle ex = new Bundle();
        ex.putInt(BROWSABLE_HINT, browsableStyle);
        ex.putInt(PLAYABLE_HINT, STYLE_LIST);
        MediaDescriptionCompat.Builder d = new MediaDescriptionCompat.Builder()
            .setMediaId(id)
            .setTitle(t)
            .setExtras(ex);

        // 1. Direct Bitmap: zero latency, car never falls back to title initial
        Bitmap bmp = getTabBitmap(iconRes);
        if (bmp != null) {
            d.setIconBitmap(bmp);
        }

        // 2. Standard android.resource URI for automotive systems
        d.setIconUri(Uri.parse("android.resource://" + getPackageName() + "/" + iconRes));

        return new MediaBrowserCompat.MediaItem(d.build(), MediaBrowserCompat.MediaItem.FLAG_BROWSABLE);
    }

    private boolean isDJ(JSONObject p) {
        if (p == null) return false;
        if (p.optBoolean("is_dj", false)) return true;
        String id = p.optString("id", "").toLowerCase().trim();
        String name = p.optString("name", "").toLowerCase().trim();
        if (id.equals("spotify-dj") || id.equals("dj") || id.equals("ai-dj") || id.equals("tu-dj") || id.contains("37i9dqzf1eykqdzj48dyyq")) return true;
        if (name.equals("dj") || name.equals("spotify dj") || name.equals("tu dj") || name.equals("tu dj personal") || name.startsWith("dj ")) return true;
        return false;
    }

    private boolean isDJId(String id) {
        if (id == null) return false;
        String s = id.toLowerCase().trim();
        return s.equals("spotify-dj") || s.equals("dj") || s.equals("ai-dj") || s.equals("tu-dj") || s.contains("37i9dqzf1eykqdzj48dyyq") || s.contains("spotify-dj");
    }

    /** A playlist / artist / album folder: its songs are shown as a list */
    private MediaBrowserCompat.MediaItem playlistItem(JSONObject p, @Nullable String group) {
        return playlistItem(p, group, 0);
    }

    private MediaBrowserCompat.MediaItem playlistItem(JSONObject p, @Nullable String group, int singleStyle) {
        boolean dj = isDJ(p);
        Bundle ex = new Bundle();
        ex.putInt(PLAYABLE_HINT, STYLE_LIST);
        if (singleStyle > 0) ex.putInt(SINGLE_ITEM_STYLE, singleStyle);
        if (p.optBoolean("downloaded", false)) ex.putLong(DOWNLOAD_STATUS, STATUS_DOWNLOADED);
        if (group != null) ex.putString(GROUP_TITLE, group);
        if (!dj) {
            ArrayList<String> ids = new ArrayList<>();
            ids.add(CBA_SHUFFLE);
            ex.putStringArrayList(CBA_ITEM_IDS, ids);
        }
        // In Android Auto, DJ is directly PLAYABLE: tapping it starts playback & voice introduction directly
        return item("pl:" + p.optString("id"), p.optString("name"), p.optString("subtitle", null), p.optString("image", null), !dj, ex);
    }

    private MediaBrowserCompat.MediaItem hint(String text) {
        return item("noop", text, tr("Toca para reproducir", "Tap to play"), null, false, null);
    }

    @Override
    public void onLoadChildren(@NonNull String parentId, @NonNull Result<List<MediaBrowserCompat.MediaItem>> result) {
        loadSaved();
        List<MediaBrowserCompat.MediaItem> out = new ArrayList<>();
        try {
            if ("recent_root".equals(parentId)) {
                if (title != null && !title.isEmpty()) {
                    JSONObject currentObj = new JSONObject();
                    currentObj.put("id", trackId != null ? trackId : "current");
                    currentObj.put("title", title);
                    currentObj.put("artist", artist != null ? artist : "");
                    currentObj.put("image", artworkUrl != null ? artworkUrl : "");
                    out.add(trackItem("q:0", currentObj, null));
                } else {
                    JSONArray recTr = recentTracks;
                    if (recTr != null && recTr.length() > 0) {
                        JSONObject t = recTr.optJSONObject(0);
                        if (t != null) out.add(trackItem("rec:0", t, null));
                    }
                    if (out.isEmpty()) {
                        JSONArray rec = recent;
                        if (rec != null && rec.length() > 0) {
                            JSONObject p = rec.optJSONObject(0);
                            if (p != null) out.add(playlistItem(p, null));
                        }
                    }
                }
            } else if ("suggested_root".equals(parentId)) {
                JSONArray h = home;
                for (int s = 0; h != null && s < h.length() && out.size() < 8; s++) {
                    JSONObject sec = h.optJSONObject(s);
                    if (sec == null) continue;
                    JSONArray items = sec.optJSONArray("items");
                    for (int i = 0; items != null && i < items.length() && out.size() < 8; i++) {
                        JSONObject p = items.optJSONObject(i);
                        if (p != null) out.add(playlistItem(p, sec.optString("title")));
                    }
                }
            } else if ("root".equals(parentId)) {
                out.add(tabItem("home", tr("Inicio", "Home"), R.drawable.ic_car_tab_home, STYLE_GRID));
                out.add(tabItem("recents", tr("Recientes", "Recents"), R.drawable.ic_car_tab_recents, STYLE_GRID));
                out.add(tabItem("lib", tr("Tu biblioteca", "Your Library"), R.drawable.ic_car_tab_library, STYLE_GRID));
                out.add(tabItem("explore", tr("Explorar", "Browse"), R.drawable.ic_car_tab_explore, STYLE_GRID));
                // "A continuación" is the queue button of the player (session queue), like Spotify
            } else if ("recents".equals(parentId)) {
                JSONArray rec = recent;
                String recPlaylistsTitle = tr("Playlists y álbumes recientes", "Recent playlists & albums");
                for (int i = 0; rec != null && i < rec.length(); i++) {
                    JSONObject p = rec.optJSONObject(i);
                    if (p != null) out.add(playlistItem(p, recPlaylistsTitle));
                }
                JSONArray recTr = recentTracks;
                String recSongsTitle = tr("Canciones recientes", "Recent songs");
                for (int j = 0; recTr != null && j < recTr.length() && j < 20; j++) {
                    JSONObject t = recTr.optJSONObject(j);
                    if (t != null) out.add(trackItem("rec:" + j, t, recSongsTitle));
                }
                if (out.isEmpty()) out.add(hint(loggedIn ? tr("Aún no has escuchado nada recientemente", "Nothing played recently yet") : tr("Inicia sesión en Spotifree", "Sign in to Spotifree")));
            } else if ("explore".equals(parentId)) {
                JSONArray ex = explore;
                for (int i = 0; ex != null && i < ex.length(); i++) {
                    JSONObject g = ex.optJSONObject(i);
                    if (g == null) continue;
                    Bundle b = new Bundle();
                    b.putInt(BROWSABLE_HINT, STYLE_GRID);
                    out.add(item("ex:" + g.optString("id"), g.optString("name"), null, g.optString("image", null), true, b));
                }
                if (out.isEmpty()) out.add(hint(tr("Cargando…", "Loading…")));
            } else if (parentId.startsWith("ex:")) {
                String exId = parentId.substring(3);
                JSONArray items = categoryItems.get(exId);
                if (items == null && SpotifreeMediaPlugin.emit("loadCategory", obj("id", exId))) {
                    result.detach();
                    List<Result<List<MediaBrowserCompat.MediaItem>>> list = pendingChildren.get(parentId);
                    if (list == null) {
                        list = new ArrayList<>();
                        pendingChildren.put(parentId, list);
                    }
                    list.add(result);
                    main.postDelayed(() -> resolvePending(parentId), 9000);
                    return;
                }
                for (int i = 0; items != null && i < items.length(); i++) {
                    JSONObject p = items.optJSONObject(i);
                    if (p != null) out.add(playlistItem(p, null));
                }
                if (out.isEmpty()) out.add(hint(tr("No se pudo cargar", "Could not load")));
            } else if ("home".equals(parentId)) {
                JSONArray h = home;
                for (int s = 0; h != null && s < h.length(); s++) {
                    JSONObject sec = h.optJSONObject(s);
                    if (sec == null) continue;
                    JSONArray items = sec.optJSONArray("items");
                    for (int i = 0; items != null && i < items.length(); i++) {
                        JSONObject p = items.optJSONObject(i);
                        if (p != null) out.add(playlistItem(p, sec.optString("title")));
                    }
                }
                if (out.isEmpty()) out.add(hint(loggedIn ? tr("Cargando tu música…", "Loading your music…") : tr("Inicia sesión en Spotifree", "Sign in to Spotifree")));
            } else if ("lib".equals(parentId)) {
                JSONArray lib = library;
                for (int i = 0; lib != null && i < lib.length(); i++) {
                    JSONObject p = lib.optJSONObject(i);
                    if (p != null) out.add(playlistItem(p, null));
                }
                if (out.isEmpty()) out.add(hint(loggedIn ? tr("Tu biblioteca está vacía", "Your library is empty") : tr("Inicia sesión en Spotifree", "Sign in to Spotifree")));
            } else if ("queue".equals(parentId) && showingSources()) {
                for (int i=0; sourceRows!=null && i<sourceRows.length(); i++) {
                    JSONObject row = sourceRows.optJSONObject(i);
                    if (row != null) out.add(item("source:"+(sourceGeneration*1000L+i), row.optString("title"),
                        row.optString("artist"), null, false, null));
                }
                if (out.isEmpty()) out.add(hint(sourceRows==null ? tr("Buscando...", "Searching...") : tr("Sin fuentes","No sources")));
            } else if ("queue".equals(parentId)) {
                JSONArray q = queue;
                for (int j = 0; q != null && j < q.length() && j < 40; j++) {
                    JSONObject t = q.optJSONObject(j);
                    if (t != null) out.add(trackItem("q:" + j, t, null));
                }
                if (out.isEmpty()) out.add(item("noop", tr("No hay nada en la cola", "Nothing up next"), tr("Elige una playlist", "Pick a playlist"), null, false, null));
            } else if (parentId.startsWith("pl:")) {
                String plId = parentId.substring(3);
                if (isDJId(plId)) {
                    // Safety guard: if Android Auto navigates into DJ, trigger DJ playback immediately
                    sendOrOpen("playFromMediaId", obj("mediaId", "pl:" + plId));
                    MediaDescriptionCompat.Builder djAction = new MediaDescriptionCompat.Builder()
                        .setMediaId("pl:" + plId)
                        .setTitle(tr("Reproducir Tu DJ", "Play Your DJ"))
                        .setSubtitle(tr("Sesión personalizada con voz", "Personalized session with voice"))
                        .setIconUri(SpotifreeArtProvider.logoUri(this));
                    out.add(new MediaBrowserCompat.MediaItem(djAction.build(), MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
                    JSONArray tracks = playlistTracks.get(plId);
                    if (tracks != null) {
                        for (int j = 0; j < tracks.length() && j < 50; j++) {
                            JSONObject t = tracks.optJSONObject(j);
                            if (t != null) out.add(trackItem("tr:" + plId + ":" + j, t, null));
                        }
                    }
                    result.sendResult(out);
                    return;
                }
                JSONArray tracks = playlistTracks.get(plId);
                if (tracks == null) {
                    // Songs not known yet: ask the app, answer when they arrive (or after 8 s)
                    if (SpotifreeMediaPlugin.emit("loadPlaylist", obj("id", plId))) {
                        result.detach();
                        List<Result<List<MediaBrowserCompat.MediaItem>>> list = pendingChildren.get(parentId);
                        if (list == null) {
                            list = new ArrayList<>();
                            pendingChildren.put(parentId, list);
                        }
                        list.add(result);
                        main.postDelayed(() -> resolvePending(parentId), 8000);
                        return;
                    }
                    MediaDescriptionCompat.Builder playNow = new MediaDescriptionCompat.Builder()
                        .setMediaId("pl:" + plId)
                        .setTitle(tr("Reproducir lista", "Play playlist"))
                        .setSubtitle(tr("Toca para empezar la reproducción", "Tap to start playing"))
                        .setIconUri(SpotifreeArtProvider.logoUri(this));
                    out.add(new MediaBrowserCompat.MediaItem(playNow.build(), MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
                } else {
                    out.addAll(playlistChildren(plId, tracks));
                }
            }
        } catch (Exception ignored) {}
        result.sendResult(out);
    }

    private List<MediaBrowserCompat.MediaItem> playlistChildren(String plId, JSONArray tracks) {
        List<MediaBrowserCompat.MediaItem> out = new ArrayList<>();
        if (tracks.length() > 1) {
            MediaDescriptionCompat.Builder sb = new MediaDescriptionCompat.Builder()
                .setMediaId("shuf:" + plId)
                .setTitle(tr("Reproducir en aleatorio", "Shuffle play"))
                .setSubtitle(tracks.length() + tr(" canciones", " songs"))
                .setIconUri(Uri.parse("android.resource://" + getPackageName() + "/" + R.drawable.ic_car_shuffle));
            Bitmap shufBmp = getTabBitmap(R.drawable.ic_car_shuffle);
            if (shufBmp != null) sb.setIconBitmap(shufBmp);
            out.add(new MediaBrowserCompat.MediaItem(sb.build(), MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
        }
        for (int j = 0; j < tracks.length() && j < 300; j++) {
            JSONObject t = tracks.optJSONObject(j);
            if (t != null) out.add(trackItem("tr:" + plId + ":" + j, t, null));
        }
        if (out.isEmpty()) {
            if (isDJId(plId)) {
                MediaDescriptionCompat.Builder djAction = new MediaDescriptionCompat.Builder()
                    .setMediaId("pl:" + plId)
                    .setTitle(tr("Reproducir Tu DJ", "Play Your DJ"))
                    .setSubtitle(tr("Sesión personalizada con voz", "Personalized session with voice"))
                    .setIconUri(SpotifreeArtProvider.logoUri(this));
                out.add(new MediaBrowserCompat.MediaItem(djAction.build(), MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
            } else {
                out.add(item("noop", tr("Esta playlist está vacía", "This playlist is empty"), "", null, false, null));
            }
        }
        return out;
    }

    /** Songs of a playlist arrived from the app */
    void onPlaylistTracks(String plId, JSONArray tracks) {
        playlistTracks.put(plId, tracks);
        main.post(() -> resolvePending("pl:" + plId));
    }

    /** Playlists of an Explorar category arrived from the app */
    void onCategoryItems(String exId, JSONArray items) {
        categoryItems.put(exId, items);
        main.post(() -> resolvePending("ex:" + exId));
    }

    private void resolvePending(String parentId) {
        List<Result<List<MediaBrowserCompat.MediaItem>>> list = pendingChildren.remove(parentId);
        if (list == null) return;
        String id = parentId.substring(3);
        List<MediaBrowserCompat.MediaItem> out = new ArrayList<>();
        if (parentId.startsWith("ex:")) {
            JSONArray items = categoryItems.get(id);
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject p = items.optJSONObject(i);
                if (p != null) out.add(playlistItem(p, null));
            }
            if (out.isEmpty()) out.add(hint(tr("No se pudo cargar", "Could not load")));
        } else {
            JSONArray tracks = playlistTracks.get(id);
            if (tracks != null) out.addAll(playlistChildren(id, tracks));
            else out.add(hint(tr("No se pudieron cargar las canciones", "Could not load the songs")));
        }
        for (Result<List<MediaBrowserCompat.MediaItem>> r : list) {
            try { r.sendResult(out); } catch (Exception ignored) {}
        }
    }

    @Override
    public void onSearch(@NonNull String query, Bundle extras, @NonNull Result<List<MediaBrowserCompat.MediaItem>> result) {
        final String reqId = "s" + (++searchSeq);
        JSONObject o = new JSONObject();
        try {
            o.put("requestId", reqId);
            o.put("query", query);
        } catch (Exception ignored) {}
        if (SpotifreeMediaPlugin.emit("search", o)) {
            result.detach();
            pendingSearch.put(reqId, result);
            main.postDelayed(() -> {
                Result<List<MediaBrowserCompat.MediaItem>> r = pendingSearch.remove(reqId);
                if (r != null) r.sendResult(localSearch(query));
            }, 9000);
            return;
        }
        result.sendResult(localSearch(query));
    }

    /** Search results from the app: songs (playable) + artists, albums and playlists (browsable) */
    void onSearchResults(String reqId, JSONArray tracks, JSONArray artists, JSONArray albums, JSONArray playlists) {
        main.post(() -> {
            Result<List<MediaBrowserCompat.MediaItem>> r = pendingSearch.remove(reqId);
            if (r == null) return;
            List<MediaBrowserCompat.MediaItem> out = new ArrayList<>();
            String songs = tr("Canciones", "Songs");
            String artistGroup = tr("Artistas", "Artists");
            String albumGroup = tr("Álbumes", "Albums");
            String lists = tr("Playlists", "Playlists");

            for (int i = 0; tracks != null && i < tracks.length() && i < 12; i++) {
                JSONObject t = tracks.optJSONObject(i);
                if (t == null) continue;
                out.add(trackItem("st:" + reqId + ":" + i, t, songs));
            }
            for (int i = 0; artists != null && i < artists.length() && i < 8; i++) {
                JSONObject a = artists.optJSONObject(i);
                if (a != null) out.add(playlistItem(a, artistGroup, STYLE_GRID));
            }
            for (int i = 0; albums != null && i < albums.length() && i < 10; i++) {
                JSONObject al = albums.optJSONObject(i);
                if (al != null) out.add(playlistItem(al, albumGroup, STYLE_GRID));
            }
            for (int i = 0; playlists != null && i < playlists.length() && i < 10; i++) {
                JSONObject p = playlists.optJSONObject(i);
                if (p != null) out.add(playlistItem(p, lists, STYLE_GRID));
            }
            if (out.isEmpty()) out.add(hint(tr("Sin resultados", "No results found")));
            r.sendResult(out);
        });
    }

    private List<MediaBrowserCompat.MediaItem> localSearch(String query) {
        List<MediaBrowserCompat.MediaItem> out = new ArrayList<>();
        String q = query == null ? "" : query.toLowerCase();
        JSONArray rec = recent;
        for (int i = 0; rec != null && i < rec.length() && out.size() < 30; i++) {
            JSONObject p = rec.optJSONObject(i);
            if (p != null && p.optString("name").toLowerCase().contains(q)) out.add(playlistItem(p, tr("Recientes", "Recents")));
        }
        JSONArray lib = library;
        for (int i = 0; lib != null && i < lib.length() && out.size() < 30; i++) {
            JSONObject p = lib.optJSONObject(i);
            if (p != null && p.optString("name").toLowerCase().contains(q)) out.add(playlistItem(p, tr("Playlists", "Playlists")));
        }
        JSONArray recTr = recentTracks;
        for (int j = 0; recTr != null && j < recTr.length() && out.size() < 40; j++) {
            JSONObject t = recTr.optJSONObject(j);
            if (t != null && (t.optString("title") + " " + t.optString("artist")).toLowerCase().contains(q)) {
                out.add(trackItem("rec:" + j, t, null));
            }
        }
        for (Map.Entry<String, JSONArray> e : playlistTracks.entrySet()) {
            JSONArray tracks = e.getValue();
            for (int j = 0; j < tracks.length() && out.size() < 40; j++) {
                JSONObject t = tracks.optJSONObject(j);
                if (t != null && (t.optString("title") + " " + t.optString("artist")).toLowerCase().contains(q)) {
                    out.add(trackItem("tr:" + e.getKey() + ":" + j, t, null));
                }
            }
        }
        return out;
    }

    /** Tells Android Auto that the library / recents / home changed */
    void notifyLibraryChanged() {
        notifyChildrenChanged("home");
        notifyChildrenChanged("recents");
        notifyChildrenChanged("lib");
        notifyChildrenChanged("explore");
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        // The app was swiped away: playback (in the web layer) is gone too
        playing = false;
        sessionOpen = false;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        foreground = false;
        stopSelf();
    }

    @Override
    public void onDestroy() {
        sessionOpen = false;
        SpotifreeWebView.sync();
        exitForeground();
        main.removeCallbacks(releaseLocks);
        stopExternalAudioMonitoring();
        releaseLocksNow();
        if (current == this) current = null;
        SpotifreeWidget.update(this); // the widget's buttons open the app again
        if (session != null) {
            session.setActive(false);
            session.release();
        }
        io.shutdownNow();
        super.onDestroy();
    }
}
