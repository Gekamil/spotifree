package com.spotifree.music;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.SweepGradient;
import android.os.Bundle;
import android.widget.RemoteViews;

/**
 * Redesigned Spotifree Turntable ("Tocadiscos") Home Screen Widget.
 * Renders the complete high-DPI vinyl record platter (grooves, metallic reflection,
 * and circular album cover center label) cleanly into a Canvas Bitmap to avoid
 * unsupported RemoteViews XML vector rotation bugs across Android launchers.
 */
public class SpotifreeTurntableWidget extends AppWidgetProvider {

    private static final int EMERALD = 0xFF1ED760;
    private static final int MUTED_WHITE = 0xCCFFFFFF;

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        if (ids == null || ids.length == 0) return;
        for (int id : ids) {
            try {
                updateSingle(ctx, mgr, id);
            } catch (Throwable t) {
                SpotifreeWidget.applyFallback(ctx, mgr, id, R.layout.spotifree_widget_turntable);
            }
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle newOptions) {
        try {
            updateSingle(ctx, mgr, id);
        } catch (Throwable t) {
            SpotifreeWidget.applyFallback(ctx, mgr, id, R.layout.spotifree_widget_turntable);
        }
    }

    public static void update(Context ctx) {
        if (ctx == null) return;
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            if (mgr == null) return;
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SpotifreeTurntableWidget.class));
            if (ids == null || ids.length == 0) return;
            for (int id : ids) {
                try {
                    updateSingle(ctx, mgr, id);
                } catch (Throwable t) {
                    SpotifreeWidget.applyFallback(ctx, mgr, id, R.layout.spotifree_widget_turntable);
                }
            }
        } catch (Throwable ignored) {}
    }

    private static void updateSingle(Context ctx, AppWidgetManager mgr, int id) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.spotifree_widget_turntable);
        SpotifreeWidget.State st = SpotifreeWidget.readState(ctx);
        boolean hasTrack = !st.title.isEmpty();

        v.setTextViewText(R.id.tt_title, hasTrack ? st.title : ctx.getString(R.string.widget_idle_title));
        v.setTextViewText(R.id.tt_artist, hasTrack
            ? (!st.artist.isEmpty() ? st.artist : "Spotifree")
            : ctx.getString(R.string.widget_idle_subtitle));
        v.setTextViewText(R.id.tt_badge, st.playing ? "Sonando en vinilo" : ctx.getString(R.string.tt_badge_idle));

        String lyricText = (st.lyric != null && !st.lyric.trim().isEmpty())
            ? st.lyric.trim()
            : (st.playing ? "Tocadiscos activo" : ctx.getString(R.string.widget_lyrics_idle));
        v.setTextViewText(R.id.tt_lyrics, lyricText);
        v.setTextColor(R.id.tt_lyrics, st.playing ? EMERALD : MUTED_WHITE);

        int prog = 0;
        if (st.durationMs > 0 && st.positionMs > 0) {
            prog = (int) Math.min(1000L, Math.max(0L, (st.positionMs * 1000L) / st.durationMs));
        }
        v.setProgressBar(R.id.tt_progress, 1000, prog, false);

        Bitmap rawArt = SpotifreeWidget.getCachedArt(ctx);
        int accent = SpotifreeWidget.dominantAccent(rawArt, 0xFF2B2D34);

        Bitmap backdrop = SpotifreeWidget.renderMiniBackdrop(rawArt, 260, 130, accent, 26);
        if (backdrop != null) {
            v.setImageViewBitmap(R.id.tt_backdrop, backdrop);
        }

        Bitmap vinyl = buildVinylBitmap(rawArt, accent, 176);
        if (vinyl != null) {
            v.setImageViewBitmap(R.id.tt_disc_bitmap, vinyl);
        }

        v.setImageViewResource(R.id.tt_tonearm, st.playing ? R.drawable.spotifree_tonearm_on : R.drawable.spotifree_tonearm_off);
        v.setImageViewResource(R.id.tt_play, st.playing ? R.drawable.ic_stat_pause : R.drawable.ic_stat_play);
        v.setImageViewResource(R.id.tt_like, st.liked ? R.drawable.ic_car_heart_filled : R.drawable.ic_car_heart);
        v.setInt(R.id.tt_like, "setColorFilter", st.liked ? EMERALD : MUTED_WHITE);

        v.setOnClickPendingIntent(R.id.tt_root, SpotifreeWidget.launchPi(ctx, null, 430));
        v.setOnClickPendingIntent(R.id.tt_play, SpotifreeWidget.servicePi(ctx, "com.spotifree.music.ACTION_TOGGLE", 431));
        v.setOnClickPendingIntent(R.id.tt_next, SpotifreeWidget.servicePi(ctx, "com.spotifree.music.ACTION_NEXT", 432));
        v.setOnClickPendingIntent(R.id.tt_prev, SpotifreeWidget.servicePi(ctx, "com.spotifree.music.ACTION_PREVIOUS", 433));
        v.setOnClickPendingIntent(R.id.tt_like, SpotifreeWidget.servicePi(ctx, "com.spotifree.music.ACTION_LIKE", 434));

        mgr.updateAppWidget(id, v);
    }

    private static Bitmap buildVinylBitmap(Bitmap art, int accent, int size) {
        try {
            Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(out);
            float cx = size * 0.5f;
            float cy = size * 0.5f;
            float rOuter = size * 0.48f;

            // Brushed dark aluminum plinth bezel ring
            Paint rim = new Paint(Paint.ANTI_ALIAS_FLAG);
            rim.setColor(0xFF282A30);
            c.drawCircle(cx, cy, rOuter, rim);

            // Dark vinyl body
            float rDisc = size * 0.455f;
            Paint discPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            discPaint.setShader(new RadialGradient(cx, cy, rDisc,
                new int[]{0xFF1E1F24, 0xFF0E0F12, 0xFF09090B},
                new float[]{0.3f, 0.72f, 1f},
                Shader.TileMode.CLAMP));
            c.drawCircle(cx, cy, rDisc, discPaint);

            // Anisotropic glossy vinyl sheen
            Paint sheen = new Paint(Paint.ANTI_ALIAS_FLAG);
            sheen.setShader(new SweepGradient(cx, cy,
                new int[]{0x14FFFFFF, 0x02FFFFFF, 0x26FFFFFF, 0x02FFFFFF, 0x14FFFFFF},
                null));
            c.drawCircle(cx, cy, rDisc, sheen);

            // Subtle micro-grooves
            Paint groove = new Paint(Paint.ANTI_ALIAS_FLAG);
            groove.setStyle(Paint.Style.STROKE);
            groove.setStrokeWidth(0.9f);
            groove.setColor(0x1DFFFFFF);
            for (float r = size * 0.24f; r < rDisc - 3f; r += size * 0.032f) {
                c.drawCircle(cx, cy, r, groove);
            }

            // Center album art label
            int labelR = Math.round(size * 0.195f);
            if (art != null && !art.isRecycled()) {
                int labelSize = labelR * 2;
                Bitmap cropped = SpotifreeWidget.centerCropBitmap(art, labelSize, labelSize);
                if (cropped != null) {
                    Bitmap circleArt = Bitmap.createBitmap(labelSize, labelSize, Bitmap.Config.ARGB_8888);
                    Canvas cc = new Canvas(circleArt);
                    Paint cp = new Paint(Paint.ANTI_ALIAS_FLAG);
                    cc.drawCircle(labelR, labelR, labelR, cp);
                    cp.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
                    cc.drawBitmap(cropped, 0, 0, cp);
                    c.drawBitmap(circleArt, cx - labelR, cy - labelR, null);
                    cropped.recycle();
                    circleArt.recycle();
                }
            } else {
                Paint lbl = new Paint(Paint.ANTI_ALIAS_FLAG);
                lbl.setColor(accent);
                c.drawCircle(cx, cy, labelR, lbl);
            }

            // Thin metallic ring around label + brushed spindle hole
            Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
            ring.setStyle(Paint.Style.STROKE);
            ring.setStrokeWidth(1.5f);
            ring.setColor(0x55FFFFFF);
            c.drawCircle(cx, cy, labelR, ring);

            Paint spindle = new Paint(Paint.ANTI_ALIAS_FLAG);
            spindle.setColor(0xFFDCDDE2);
            c.drawCircle(cx, cy, size * 0.028f, spindle);
            Paint hole = new Paint(Paint.ANTI_ALIAS_FLAG);
            hole.setColor(0xFF121316);
            c.drawCircle(cx, cy, size * 0.014f, hole);

            return out;
        } catch (Throwable t) {
            return null;
        }
    }
}
