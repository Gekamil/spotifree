package com.spotifree.music;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Iterator;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Bridge between the web player and SpotifreeMediaService (Android Auto, notification, lock
 * screen, Bluetooth). The web layer pushes the library, playlists' songs, search results and
 * what is playing; the service sends back the user's commands as "command" events.
 * JS side: src/services/nativeMedia.ts (registerPlugin('SpotifreeMedia')).
 */
@CapacitorPlugin(name = "SpotifreeMedia")
public class SpotifreeMediaPlugin extends Plugin {

    private static final String PLAYBACK_BACKUP_PREFS = "spotifree_playback_backup";
    private static final int MAX_PENDING_COMMANDS = 12;

    private static SpotifreeMediaPlugin instance;
    private static final ConcurrentLinkedQueue<JSObject> pendingQueue = new ConcurrentLinkedQueue<>();

    @Override
    public void load() {
        instance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    private static JSObject toEvent(String action, JSONObject data) {
        JSObject ev = new JSObject();
        ev.put("action", action);
        if (data != null) {
            Iterator<String> keys = data.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                ev.put(k, data.opt(k));
            }
        }
        return ev;
    }

    /** The app (its web player) is running and can take commands */
    static boolean isAppRunning() {
        SpotifreeMediaPlugin p = instance;
        return p != null && p.getBridge() != null;
    }

    /** Sends a command to the web layer. False when the app UI is not running. */
    static boolean emit(String action, JSONObject data) {
        SpotifreeMediaPlugin p = instance;
        if (p == null || p.getBridge() == null) return false;
        p.notifyListeners("command", toEvent(action, data), true);
        return true;
    }

    static void setPending(String action, JSONObject data) {
        pendingQueue.add(toEvent(action, data));
        while (pendingQueue.size() > MAX_PENDING_COMMANDS) {
            pendingQueue.poll();
        }
    }

    /** A command that arrived from the car while the app was closed */
    @PluginMethod
    public void setSources(PluginCall call) {
        SpotifreeMediaService service = SpotifreeMediaService.current;
        if (service != null) service.acceptSources(call.getString("trackId", ""), call.getString("requestId", ""), arr(call,"sources"));
        call.resolve();
    }

    @PluginMethod
    public void takePendingCommand(PluginCall call) {
        JSObject ret = new JSObject();
        JSObject next = pendingQueue.poll();
        if (next != null) {
            ret.put("command", next);
        }
        call.resolve(ret);
    }

    /** All queued commands that arrived from the car while the app was closed */
    @PluginMethod
    public void takePendingCommands(PluginCall call) {
        JSArray arr = new JSArray();
        JSObject next;
        while ((next = pendingQueue.poll()) != null) {
            arr.put(next);
        }
        JSObject ret = new JSObject();
        ret.put("commands", arr);
        call.resolve(ret);
    }

    private void kickService(boolean foreground) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, SpotifreeMediaService.activeClass(ctx)).setAction(SpotifreeMediaService.ACTION_UPDATE);
        try {
            if (SpotifreeMediaService.current != null) {
                SpotifreeMediaService.current.refresh();
            } else if (foreground && SpotifreeMediaService.title != null && !SpotifreeMediaService.title.isEmpty()) {
                ContextCompat.startForegroundService(ctx, i);
            } else {
                ctx.startService(i);
            }
        } catch (Exception ignored) {}
    }

    private static JSONArray arr(PluginCall call, String key) {
        JSArray a = call.getArray(key, null);
        if (a == null) return null;
        try {
            return new JSONArray(a.toString());
        } catch (Exception e) {
            return null;
        }
    }

    /** playlists: [{id,name,subtitle,image}], home: [{title, items:[...]}], recent: [...], recentTracks: [...], loggedIn */
    @PluginMethod
    public void setLibrary(PluginCall call) {
        JSONArray playlists = arr(call, "playlists");
        JSONArray home = arr(call, "home");
        JSONArray recent = arr(call, "recent");
        JSONArray recentTracks = arr(call, "recentTracks");
        JSONArray explore = arr(call, "explore");
        if (explore != null) SpotifreeMediaService.explore = explore;
        SpotifreeMediaService.loggedIn = Boolean.TRUE.equals(call.getBoolean("loggedIn", true));
        SpotifreeMediaService.language = call.getString("language", "es");
        SpotifreeMediaService.saveLibrary(getContext(), playlists != null ? playlists : new JSONArray(), home, recent, recentTracks);
        if (SpotifreeMediaService.current != null) {
            SpotifreeMediaService.current.notifyLibraryChanged();
            // e.g. just signed in: clear the "sign in" message in the car
            SpotifreeMediaService.current.refresh();
        }
        call.resolve();
    }

    /** key, base64 (PNG): a cover made by the app, referenced as "local:<key>" */
    @PluginMethod
    public void cacheImage(PluginCall call) {
        String key = call.getString("key", "");
        String b64 = call.getString("base64", "");
        if (key == null || key.isEmpty() || b64 == null || b64.isEmpty()) {
            call.reject("missing key or data");
            return;
        }
        try {
            byte[] bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            java.io.File f = SpotifreeArtProvider.localFile(getContext(), key);
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(f)) {
                out.write(bytes);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("could not save image");
        }
    }

    /** id, tracks: [{id,title,artist,image}] (answer to a "loadPlaylist" command) */
    @PluginMethod
    public void setPlaylistTracks(PluginCall call) {
        String id = call.getString("id", "");
        JSONArray tracks = arr(call, "tracks");
        if (id != null && !id.isEmpty() && tracks != null) {
            SpotifreeMediaService.savePlaylistTracksSnapshot(getContext(), id, tracks);
            if (SpotifreeMediaService.current != null) SpotifreeMediaService.current.onPlaylistTracks(id, tracks);
            else SpotifreeMediaService.playlistTracks.put(id, tracks);
        }
        call.resolve();
    }

    /** id, items: [{id,name,subtitle,image}] playlists of an Explorar category ("loadCategory") */
    @PluginMethod
    public void setCategoryItems(PluginCall call) {
        String id = call.getString("id", "");
        JSONArray items = arr(call, "items");
        if (id != null && !id.isEmpty() && items != null) {
            if (SpotifreeMediaService.current != null) SpotifreeMediaService.current.onCategoryItems(id, items);
            else SpotifreeMediaService.categoryItems.put(id, items);
        }
        call.resolve();
    }

    /** requestId, tracks: [...], artists: [...], albums: [...], playlists: [...] (answer to a "search" command) */
    @PluginMethod
    public void setSearchResults(PluginCall call) {
        String reqId = call.getString("requestId", "");
        if (SpotifreeMediaService.current != null) {
            SpotifreeMediaService.current.onSearchResults(
                reqId,
                arr(call, "tracks"),
                arr(call, "artists"),
                arr(call, "albums"),
                arr(call, "playlists")
            );
        }
        call.resolve();
    }

    @PluginMethod
    public void updateNowPlaying(PluginCall call) {
        SpotifreeMediaService.restoredOnly = false;
        SpotifreeMediaService.trackId = call.getString("trackId", "");
        SpotifreeMediaService.title = call.getString("title", "");
        SpotifreeMediaService.artist = call.getString("artist", "");
        SpotifreeMediaService.album = call.getString("album", "");
        SpotifreeMediaService.artworkUrl = call.getString("artworkUrl", "");
        SpotifreeMediaService.lyricLine = call.getString("lyricLine", "");
        SpotifreeMediaService.language = call.getString("language", "es");
        SpotifreeMediaService.repeat = call.getString("repeat", "off");
        SpotifreeMediaService.liked = Boolean.TRUE.equals(call.getBoolean("liked", false));
        SpotifreeMediaService.useStar = Boolean.TRUE.equals(call.getBoolean("useStar", false));
        SpotifreeMediaService.dislikeEnabled = Boolean.TRUE.equals(call.getBoolean("dislikeEnabled", true));
        SpotifreeMediaService.disliked = Boolean.TRUE.equals(call.getBoolean("disliked", false));
        boolean shuf = Boolean.TRUE.equals(call.getBoolean("shuffle", false));
        SpotifreeMediaService.shuffle = shuf;
        String shufMode = call.getString("shuffleMode", "");
        SpotifreeMediaService.shuffleMode = (shufMode != null && !shufMode.isEmpty()) ? shufMode : (shuf ? "all" : "off");
        SpotifreeMediaService.explicit = Boolean.TRUE.equals(call.getBoolean("explicit", false));
        Double dur = call.getDouble("durationMs");
        Double pos = call.getDouble("positionMs");
        SpotifreeMediaService.durationMs = dur == null ? 0 : dur.longValue();
        SpotifreeMediaService.positionMs = pos == null ? 0 : pos.longValue();
        SpotifreeMediaService.djSpeaking = Boolean.TRUE.equals(call.getBoolean("djSpeaking", false));
        boolean playing = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        SpotifreeMediaService service = SpotifreeMediaService.current;
        if (playing && !SpotifreeMediaService.playing && service != null) service.capturePlaybackBaseline();
        SpotifreeMediaService.playing = playing;
        if (playing) {
            SpotifreeMediaService.sessionOpen = true;
            if (SpotifreeMediaService.current != null) SpotifreeMediaService.current.onSystemInterruptionUpdated(false);
            else SpotifreeMediaService.interruptedBySystem = false;
        } else {
            Boolean interruptedOpt = call.getBoolean("interruptedBySystem");
            if (interruptedOpt != null) {
                boolean interrupted = interruptedOpt.booleanValue();
                if (SpotifreeMediaService.current != null) SpotifreeMediaService.current.onSystemInterruptionUpdated(interrupted);
                else SpotifreeMediaService.interruptedBySystem = interrupted;
            }
        }
        SpotifreeWebView.sync();
        JSONArray q = arr(call, "queue");
        if (q != null) {
            SpotifreeMediaService.queue = q;
            SpotifreeMediaService.saveLastPlaybackState(getContext(), q);
            if (SpotifreeMediaService.current != null) SpotifreeMediaService.current.refreshQueue();
        } else {
            SpotifreeMediaService.saveLastPlaybackState(getContext(), null);
        }
        kickService(playing);
        call.resolve();
    }

    /** Native SharedPreferences backup of the user's playback queue so APK updates never erase custom queues */
    @PluginMethod
    public void savePlaybackBackup(PluginCall call) {
        String key = call.getString("key", "default");
        String payload = call.getString("payload", "");
        if (key == null || key.isEmpty()) key = "default";
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PLAYBACK_BACKUP_PREFS, Context.MODE_PRIVATE);
            SharedPreferences.Editor ed = prefs.edit();
            if (payload == null || payload.isEmpty()) {
                ed.remove(key);
            } else {
                ed.putString(key, payload);
            }
            ed.apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("save backup failed");
        }
    }

    @PluginMethod
    public void getPlaybackBackup(PluginCall call) {
        String key = call.getString("key", "default");
        if (key == null || key.isEmpty()) key = "default";
        JSObject ret = new JSObject();
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PLAYBACK_BACKUP_PREFS, Context.MODE_PRIVATE);
            String payload = prefs.getString(key, null);
            if (payload != null) ret.put("payload", payload);
        } catch (Exception ignored) {}
        call.resolve(ret);
    }

    @PluginMethod
    public void clearPlaybackBackup(PluginCall call) {
        String key = call.getString("key", "");
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PLAYBACK_BACKUP_PREFS, Context.MODE_PRIVATE);
            if (key == null || key.isEmpty()) {
                prefs.edit().clear().apply();
            } else {
                prefs.edit().remove(key).apply();
            }
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void getExternalAudioState(PluginCall call) {
        JSObject ret = new JSObject();
        boolean active = false;
        if (SpotifreeMediaService.current != null) {
            active = SpotifreeMediaService.current.isExternalAudioBlockingNow(true);
        }
        ret.put("externalAudioActive", active);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        SpotifreeMediaService.playing = false;
        if (SpotifreeMediaService.current != null) {
            SpotifreeMediaService.current.onSystemInterruptionUpdated(false);
            SpotifreeMediaService.current.refresh();
        } else {
            SpotifreeMediaService.interruptedBySystem = false;
        }
        SpotifreeWebView.sync();
        call.resolve();
    }

    /** base64 (PNG), text, title: Android's share menu with the image (stories card) */
    @PluginMethod
    public void shareImage(PluginCall call) {
        String b64 = call.getString("base64", "");
        if (b64 == null || b64.isEmpty()) {
            call.reject("missing image");
            return;
        }
        try {
            Context ctx = getContext();
            java.io.File dir = new java.io.File(ctx.getCacheDir(), "share");
            if (!dir.exists() && !dir.mkdirs()) throw new java.io.IOException("no share folder");
            java.io.File f = new java.io.File(dir, "spotifree-cancion.png");
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(f)) {
                out.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT));
            }
            Uri uri = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".share", f);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType("image/png")
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            String text = call.getString("text", "");
            if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
            send.setClipData(android.content.ClipData.newRawUri("", uri));
            Intent chooser = Intent.createChooser(send, call.getString("title", "Compartir"));
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (getActivity() != null) getActivity().startActivity(chooser);
            else {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(chooser);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("share failed");
        }
    }

    /** Can the app keep playing with the screen off? (not restricted by battery optimization) */
    @PluginMethod
    public void backgroundStatus(PluginCall call) {
        JSObject ret = new JSObject();
        boolean unrestricted = true;
        if (Build.VERSION.SDK_INT >= 23) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            unrestricted = pm == null || pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        }
        ret.put("unrestricted", unrestricted);
        call.resolve(ret);
    }

    /** System dialog: "Allow Spotifree to always run in the background?" */
    @PluginMethod
    public void requestBackground(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
        } catch (Exception e) {
            try {
                // Some phones don't have the dialog: open the battery optimization list
                Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
            } catch (Exception ignored) {
                call.reject("not available");
                return;
            }
        }
        call.resolve();
    }

    /** Persists synced listening statistics JSON and refreshes the Estadísticas home screen widget. */
    @PluginMethod
    public void setListeningStats(PluginCall call) {
        try {
            Context ctx = getContext();
            JSObject data = call.getData();
            String json = data != null ? data.toString() : "{}";
            ctx.getSharedPreferences("spotifree_stats_widget", Context.MODE_PRIVATE)
                .edit()
                .putString("stats_json", json)
                .putLong("updated_at", System.currentTimeMillis())
                .apply();
            String coverUrl = call.getString("topTrackCover", "");
            if (coverUrl == null || coverUrl.trim().isEmpty()) {
                coverUrl = call.getString("topArtistCover", "");
            }
            if (coverUrl != null && !coverUrl.trim().isEmpty()) {
                SpotifreeStatsWidget.refreshArtAsync(ctx, coverUrl.trim());
            } else {
                SpotifreeStatsWidget.update(ctx);
            }
            call.resolve();
        } catch (Exception e) {
            call.resolve();
        }
    }
}
