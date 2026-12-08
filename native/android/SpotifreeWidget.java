package com.spotifree.music;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Locale;

/**
 * Spotifree MiniPlayer Home Screen Widget.
 * Inspired by Spotifree's desktop MiniPlayer: full-bleed cover-blurred glass
 * backdrop with dynamic accent glow, crisp rounded artwork, live synced lyric
 * pill, scrub progress bar, and Shuffle / Prev / Play-Pause / Next / Like / Repeat.
 */
public class SpotifreeWidget extends AppWidgetProvider {

    private static final String PREFS = "spotifree_widget";
    private static final String ART_FILE = "widget_art.jpg";
    private static final int EMERALD = 0xFF1ED760;
    private static final int WHITE = 0xFFFFFFFF;
    private static final int MUTED_WHITE = 0xCCFFFFFF;

    private static volatile Bitmap cachedArt;

    public static void setArt(Bitmap bmp) {
        cachedArt = bmp;
    }

    static Bitmap getCachedArt(Context ctx) {
        if (cachedArt != null && !cachedArt.isRecycled()) return cachedArt;
        return restoreArt(ctx);
    }

    public static void persistArt(Context ctx, Bitmap bmp) {
        if (ctx == null || bmp == null || bmp.isRecycled()) return;
        try {
            Bitmap scaled = centerCropBitmap(bmp, 160, 160);
            if (scaled == null) return;
            File out = new File(ctx.getFilesDir(), ART_FILE);
            try (FileOutputStream fos = new FileOutputStream(out)) {
                scaled.compress(Bitmap.CompressFormat.JPEG, 86, fos);
            }
            if (scaled != bmp) scaled.recycle();
        } catch (Throwable ignored) {}
    }

    static Bitmap restoreArt(Context ctx) {
        if (ctx == null) return null;
        try {
            File f = new File(ctx.getFilesDir(), ART_FILE);
            if (!f.exists() || f.length() == 0) return null;
            Bitmap b = BitmapFactory.decodeFile(f.getAbsolutePath());
            if (b != null) cachedArt = b;
            return b;
        } catch (Throwable ignored) {
            return null;
        }
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        if (ids == null || ids.length == 0) return;
        for (int id : ids) {
            try {
                Bundle opts = mgr.getAppWidgetOptions(id);
                updateSingle(ctx, mgr, id, opts);
            } catch (Throwable t) {
                applyFallback(ctx, mgr, id, R.layout.spotifree_widget);
            }
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle newOptions) {
        try {
            updateSingle(ctx, mgr, id, newOptions);
        } catch (Throwable t) {
            applyFallback(ctx, mgr, id, R.layout.spotifree_widget);
        }
    }

    public static void update(Context ctx) {
        if (ctx == null) return;
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            if (mgr == null) return;
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SpotifreeWidget.class));
            if (ids != null && ids.length > 0) {
                saveSnapshot(ctx);
                for (int id : ids) {
                    try {
                        updateSingle(ctx, mgr, id, mgr.getAppWidgetOptions(id));
                    } catch (Throwable t) {
                        applyFallback(ctx, mgr, id, R.layout.spotifree_widget);
                    }
                }
            }
        } catch (Throwable ignored) {}

        // Refresh sibling turntable and stats widgets on playback/state updates
        try { SpotifreeTurntableWidget.update(ctx); } catch (Throwable ignored) {}
        try { SpotifreeStatsWidget.update(ctx); } catch (Throwable ignored) {}
    }

    private static void updateSingle(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        int layoutId = chooseLayout(opts);
        boolean isCompact = (layoutId == R.layout.spotifree_widget_small);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), layoutId);

        State st = readState(ctx);
        boolean hasTrack = !st.title.isEmpty();

        v.setTextViewText(R.id.widget_title, hasTrack ? st.title : ctx.getString(R.string.widget_idle_title));
        v.setTextViewText(R.id.widget_artist, hasTrack
            ? (!st.artist.isEmpty() ? st.artist : "Spotifree")
            : ctx.getString(R.string.widget_idle_subtitle));

        Bitmap rawArt = getCachedArt(ctx);
        int accent = dominantAccent(rawArt, 0xFF1A4F33);
        Bitmap backdrop = renderMiniBackdrop(rawArt, 260, 140, accent, 26);
        if (backdrop != null) {
            v.setImageViewBitmap(R.id.widget_backdrop, backdrop);
        }

        if (rawArt != null && !rawArt.isRecycled()) {
            Bitmap roundedArt = roundedBitmap(rawArt, isCompact ? 112 : 148, isCompact ? 16 : 22);
            if (roundedArt != null) {
                v.setImageViewBitmap(R.id.widget_art, roundedArt);
            } else {
                v.setImageViewResource(R.id.widget_art, R.drawable.spotifree_logo);
            }
        } else {
            v.setImageViewResource(R.id.widget_art, R.drawable.spotifree_logo);
        }

        // Progress bar
        int prog = 0;
        if (st.durationMs > 0 && st.positionMs > 0) {
            prog = (int) Math.min(1000L, Math.max(0L, (st.positionMs * 1000L) / st.durationMs));
        }
        v.setProgressBar(R.id.widget_progress, 1000, prog, false);

        if (!isCompact) {
            String lyricText = (st.lyric != null && !st.lyric.trim().isEmpty())
                ? st.lyric.trim()
                : (st.playing ? "Reproduciendo" : "En directo");
            v.setTextViewText(R.id.widget_lyrics, lyricText);
            v.setTextColor(R.id.widget_lyrics, (st.lyric != null && !st.lyric.trim().isEmpty()) ? WHITE : MUTED_WHITE);
            v.setTextViewText(R.id.widget_pos, fmtTime(st.positionMs));
            v.setTextViewText(R.id.widget_dur, fmtTime(st.durationMs));
        }

        // Play / Pause state
        v.setImageViewResource(R.id.widget_play, st.playing ? R.drawable.ic_stat_pause : R.drawable.ic_stat_play);

        // Like state
        v.setImageViewResource(R.id.widget_like, st.liked ? R.drawable.ic_car_heart_filled : R.drawable.ic_car_heart);
        v.setInt(R.id.widget_like, "setColorFilter", st.liked ? EMERALD : MUTED_WHITE);

        // Shuffle state
        String shufMode = (st.shuffleMode != null && !st.shuffleMode.isEmpty()) ? st.shuffleMode : (st.shuffle ? "all" : "off");
        boolean shufOn = "all".equals(shufMode) || "smart".equals(shufMode);
        v.setImageViewResource(R.id.widget_shuffle, "smart".equals(shufMode)
            ? R.drawable.ic_car_shuffle_smart
            : shufOn ? R.drawable.ic_car_shuffle_on : R.drawable.ic_car_shuffle_off);
        v.setInt(R.id.widget_shuffle, "setColorFilter", shufOn ? EMERALD : MUTED_WHITE);

        // Repeat state
        int repRes = "one".equals(st.repeat)
            ? R.drawable.ic_car_repeat_one
            : "all".equals(st.repeat) ? R.drawable.ic_car_repeat_on : R.drawable.ic_car_repeat;
        boolean repOn = !"off".equals(st.repeat) && !st.repeat.isEmpty();
        v.setImageViewResource(R.id.widget_repeat, repRes);
        v.setInt(R.id.widget_repeat, "setColorFilter", repOn ? EMERALD : MUTED_WHITE);

        // Click handlers
        v.setOnClickPendingIntent(R.id.widget_root, launchPi(ctx, null, 410));
        v.setOnClickPendingIntent(R.id.widget_play, servicePi(ctx, "com.spotifree.music.ACTION_TOGGLE", 411));
        v.setOnClickPendingIntent(R.id.widget_next, servicePi(ctx, "com.spotifree.music.ACTION_NEXT", 412));
        v.setOnClickPendingIntent(R.id.widget_prev, servicePi(ctx, "com.spotifree.music.ACTION_PREVIOUS", 413));
        v.setOnClickPendingIntent(R.id.widget_like, servicePi(ctx, "com.spotifree.music.ACTION_LIKE", 414));
        v.setOnClickPendingIntent(R.id.widget_shuffle, servicePi(ctx, "com.spotifree.music.ACTION_SHUFFLE", 415));
        v.setOnClickPendingIntent(R.id.widget_repeat, servicePi(ctx, "com.spotifree.music.ACTION_REPEAT", 416));

        mgr.updateAppWidget(id, v);
    }

    static void applyFallback(Context ctx, AppWidgetManager mgr, int id, int layoutRes) {
        try {
            RemoteViews fallback = new RemoteViews(ctx.getPackageName(), layoutRes);
            mgr.updateAppWidget(id, fallback);
        } catch (Throwable ignored) {}
    }

    private static int chooseLayout(Bundle opts) {
        if (opts == null) return R.layout.spotifree_widget;
        int minH = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 120);
        int minW = opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
        if (minH >= 200) return R.layout.spotifree_widget_large;
        if (minH < 102 || minW < 210) return R.layout.spotifree_widget_small;
        return R.layout.spotifree_widget;
    }

    // ------------------------------------------------------------------ shared helpers for all 3 widgets

    static class State {
        String title = "";
        String artist = "";
        String lyric = "";
        boolean playing = false;
        boolean liked = false;
        boolean shuffle = false;
        String shuffleMode = "off";
        String repeat = "off";
        long positionMs = 0L;
        long durationMs = 0L;
    }

    static State readState(Context ctx) {
        State st = new State();
        String liveTitle = SpotifreeMediaService.title;
        if (liveTitle != null && !liveTitle.trim().isEmpty()) {
            st.title = liveTitle.trim();
            st.artist = nonEmpty(SpotifreeMediaService.artist, "Spotifree");
            st.lyric = SpotifreeMediaService.lyricLine != null ? SpotifreeMediaService.lyricLine.trim() : "";
            st.playing = SpotifreeMediaService.playing;
            st.liked = SpotifreeMediaService.liked;
            st.shuffle = SpotifreeMediaService.shuffle;
            st.shuffleMode = SpotifreeMediaService.shuffleMode != null ? SpotifreeMediaService.shuffleMode : "off";
            st.repeat = SpotifreeMediaService.repeat != null ? SpotifreeMediaService.repeat : "off";
            st.positionMs = Math.max(0L, SpotifreeMediaService.positionMs);
            st.durationMs = Math.max(0L, SpotifreeMediaService.durationMs);
            return st;
        }
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            st.title = sp.getString("title", "");
            st.artist = sp.getString("artist", "");
            st.liked = sp.getBoolean("liked", false);
            st.shuffle = sp.getBoolean("shuffle", false);
            st.shuffleMode = sp.getString("shuffleMode", "off");
            st.repeat = sp.getString("repeat", "off");
            st.durationMs = Math.max(0L, sp.getLong("durationMs", 0L));
        } catch (Throwable ignored) {}
        return st;
    }

    private static void saveSnapshot(Context ctx) {
        try {
            if (SpotifreeMediaService.title == null || SpotifreeMediaService.title.trim().isEmpty()) return;
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("title", SpotifreeMediaService.title.trim())
                .putString("artist", nonEmpty(SpotifreeMediaService.artist, "Spotifree"))
                .putBoolean("liked", SpotifreeMediaService.liked)
                .putBoolean("shuffle", SpotifreeMediaService.shuffle)
                .putString("shuffleMode", SpotifreeMediaService.shuffleMode != null ? SpotifreeMediaService.shuffleMode : "off")
                .putString("repeat", SpotifreeMediaService.repeat != null ? SpotifreeMediaService.repeat : "off")
                .putLong("durationMs", Math.max(0L, SpotifreeMediaService.durationMs))
                .apply();
            if (cachedArt != null && !cachedArt.isRecycled()) persistArt(ctx, cachedArt);
        } catch (Throwable ignored) {}
    }

    private static String nonEmpty(String val, String fallback) {
        return (val != null && !val.trim().isEmpty()) ? val.trim() : fallback;
    }

    static String fmtTime(long ms) {
        if (ms <= 0L) return "0:00";
        long sec = ms / 1000L;
        long m = sec / 60L;
        long s = sec % 60L;
        return String.format(Locale.US, "%d:%02d", m, s);
    }

    static PendingIntent servicePi(Context ctx, String action, int reqCode) {
        Intent i = new Intent(ctx, SpotifreeMediaService.class).setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        if (Build.VERSION.SDK_INT >= 26) {
            return PendingIntent.getForegroundService(ctx, reqCode, i, flags);
        }
        return PendingIntent.getService(ctx, reqCode, i, flags);
    }

    static PendingIntent launchPi(Context ctx, String deepLinkUri, int reqCode) {
        Intent i;
        if (deepLinkUri != null && !deepLinkUri.isEmpty()) {
            i = new Intent(Intent.ACTION_VIEW, Uri.parse(deepLinkUri));
            i.setPackage(ctx.getPackageName());
        } else {
            i = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (i == null) {
                i = new Intent(Intent.ACTION_VIEW, Uri.parse("spotifree://play")).setPackage(ctx.getPackageName());
            }
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getActivity(ctx, reqCode, i, flags);
    }

    static int dominantAccent(Bitmap src, int fallbackRgb) {
        if (src == null || src.isRecycled()) return fallbackRgb;
        try {
            Bitmap tiny = Bitmap.createScaledBitmap(src, 12, 12, true);
            long rSum = 0, gSum = 0, bSum = 0, n = 0;
            for (int y = 0; y < tiny.getHeight(); y++) {
                for (int x = 0; x < tiny.getWidth(); x++) {
                    int p = tiny.getPixel(x, y);
                    int r = Color.red(p), g = Color.green(p), b = Color.blue(p);
                    int max = Math.max(r, Math.max(g, b));
                    int min = Math.min(r, Math.min(g, b));
                    int sat = max - min;
                    if (max > 36 && max < 240 && sat > 18) {
                        int w = 1 + sat / 32;
                        rSum += (long) r * w;
                        gSum += (long) g * w;
                        bSum += (long) b * w;
                        n += w;
                    }
                }
            }
            if (tiny != src) tiny.recycle();
            if (n == 0) return fallbackRgb;
            return Color.rgb((int) (rSum / n), (int) (gSum / n), (int) (bSum / n));
        } catch (Throwable t) {
            return fallbackRgb;
        }
    }

    static Bitmap centerCropBitmap(Bitmap src, int w, int h) {
        if (src == null || src.isRecycled() || w <= 0 || h <= 0) return null;
        try {
            Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(out);
            float scale = Math.max((float) w / src.getWidth(), (float) h / src.getHeight());
            float sw = src.getWidth() * scale;
            float sh = src.getHeight() * scale;
            float dx = (w - sw) * 0.5f;
            float dy = (h - sh) * 0.5f;
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
            c.drawBitmap(src, null, new RectF(dx, dy, dx + sw, dy + sh), p);
            return out;
        } catch (Throwable t) {
            return null;
        }
    }

    static Bitmap roundedBitmap(Bitmap src, int size, int cornerPx) {
        Bitmap cropped = centerCropBitmap(src, size, size);
        if (cropped == null) return null;
        try {
            Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(out);
            Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
            c.drawRoundRect(new RectF(0, 0, size, size), cornerPx, cornerPx, p);
            p.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            c.drawBitmap(cropped, 0, 0, p);
            if (cropped != src) cropped.recycle();
            return out;
        } catch (Throwable t) {
            return cropped;
        }
    }

    static Bitmap renderMiniBackdrop(Bitmap art, int w, int h, int accentRgb, int cornerPx) {
        try {
            Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(out);

            // 1. Rounded mask first so outer corners never leak square edges
            Bitmap layer = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas lc = new Canvas(layer);

            int darkBase = Color.rgb(16, 16, 18);
            int tintedTop = Color.rgb(
                (Color.red(accentRgb) * 45 + 16 * 55) / 100,
                (Color.green(accentRgb) * 45 + 16 * 55) / 100,
                (Color.blue(accentRgb) * 45 + 16 * 55) / 100
            );

            if (art != null && !art.isRecycled()) {
                // Dual-pass downscale + upscale gives clean smooth atmospheric blur in zero native libs
                Bitmap down = Bitmap.createScaledBitmap(art, 22, 12, true);
                Bitmap up = Bitmap.createScaledBitmap(down, w, h, true);
                if (down != art) down.recycle();
                Paint bp = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
                bp.setAlpha(155);
                lc.drawBitmap(up, 0, 0, bp);
                if (up != art) up.recycle();
            }

            Paint grad = new Paint(Paint.ANTI_ALIAS_FLAG);
            grad.setShader(new LinearGradient(
                0, 0, 0, h,
                new int[]{Color.argb(145, Color.red(tintedTop), Color.green(tintedTop), Color.blue(tintedTop)), darkBase},
                new float[]{0f, 1f},
                Shader.TileMode.CLAMP
            ));
            lc.drawRect(0, 0, w, h, grad);

            // Subtle ambient radial sheen at top-left (MiniPlayer aura)
            Paint aura = new Paint(Paint.ANTI_ALIAS_FLAG);
            aura.setShader(new RadialGradient(
                w * 0.22f, h * 0.15f, Math.max(w, h) * 0.65f,
                Color.argb(72, Color.red(accentRgb), Color.green(accentRgb), Color.blue(accentRgb)),
                Color.TRANSPARENT,
                Shader.TileMode.CLAMP
            ));
            lc.drawRect(0, 0, w, h, aura);

            Paint maskPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            c.drawRoundRect(new RectF(0, 0, w, h), cornerPx, cornerPx, maskPaint);
            maskPaint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            c.drawBitmap(layer, 0, 0, maskPaint);
            layer.recycle();
            return out;
        } catch (Throwable t) {
            return null;
        }
    }
}
