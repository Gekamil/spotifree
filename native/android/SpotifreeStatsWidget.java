package com.spotifree.music;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.Bundle;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Spotifree Listening Stats ("Estadísticas") Home Screen Menu Widget.
 * Displays synced real user listening stats (total time, songs, artists, streak,
 * #1 top track + cover, #1 top artist, and a Canvas-drawn 7-day activity chart),
 * plus quick-action menu buttons to open Stats, toggle Shuffle, or Play/Pause.
 */
public class SpotifreeStatsWidget extends AppWidgetProvider {

    private static final String PREFS = "spotifree_stats_widget";
    private static final String COVER_FILE = "stats_top_art.jpg";
    private static final int EMERALD = 0xFF1ED760;
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static volatile Bitmap cachedTopCover;

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        if (ids == null || ids.length == 0) return;
        for (int id : ids) {
            try {
                updateSingle(ctx, mgr, id);
            } catch (Throwable t) {
                SpotifreeWidget.applyFallback(ctx, mgr, id, R.layout.spotifree_widget_stats);
            }
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle newOptions) {
        try {
            updateSingle(ctx, mgr, id);
        } catch (Throwable t) {
            SpotifreeWidget.applyFallback(ctx, mgr, id, R.layout.spotifree_widget_stats);
        }
    }

    public static void refreshArtAsync(Context ctx, String coverUrl) {
        if (ctx == null) return;
        final Context appCtx = ctx.getApplicationContext();
        IO.execute(() -> {
            try {
                File f = SpotifreeArtProvider.cachedFile(appCtx, coverUrl);
                if (f != null && f.exists()) {
                    Bitmap raw = BitmapFactory.decodeFile(f.getAbsolutePath());
                    if (raw != null) {
                        Bitmap compact = SpotifreeWidget.centerCropBitmap(raw, 112, 112);
                        if (compact != null) {
                            File out = new File(appCtx.getFilesDir(), COVER_FILE);
                            try (FileOutputStream fos = new FileOutputStream(out)) {
                                compact.compress(Bitmap.CompressFormat.JPEG, 86, fos);
                            }
                            cachedTopCover = compact;
                        }
                        if (raw != compact) raw.recycle();
                    }
                }
            } catch (Throwable ignored) {}
            update(appCtx);
        });
    }

    public static void update(Context ctx) {
        if (ctx == null) return;
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            if (mgr == null) return;
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SpotifreeStatsWidget.class));
            if (ids == null || ids.length == 0) return;
            for (int id : ids) {
                try {
                    updateSingle(ctx, mgr, id);
                } catch (Throwable t) {
                    SpotifreeWidget.applyFallback(ctx, mgr, id, R.layout.spotifree_widget_stats);
                }
            }
        } catch (Throwable ignored) {}
    }

    private static Bitmap getTopCover(Context ctx) {
        if (cachedTopCover != null && !cachedTopCover.isRecycled()) return cachedTopCover;
        try {
            File f = new File(ctx.getFilesDir(), COVER_FILE);
            if (f.exists() && f.length() > 0) {
                cachedTopCover = BitmapFactory.decodeFile(f.getAbsolutePath());
                if (cachedTopCover != null) return cachedTopCover;
            }
        } catch (Throwable ignored) {}
        return SpotifreeWidget.getCachedArt(ctx);
    }

    private static void updateSingle(Context ctx, AppWidgetManager mgr, int id) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.spotifree_widget_stats);

        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String rawJson = sp.getString("stats_json", "");

        String periodLabel = ctx.getString(R.string.stats_widget_period_idle);
        String timeLabel = ctx.getString(R.string.stats_widget_time_idle);
        String metaLabel = ctx.getString(R.string.stats_widget_meta_idle);
        String streakLabel = ctx.getString(R.string.stats_widget_streak_idle);
        String topTrack = ctx.getString(R.string.stats_widget_track_idle);
        String topArtist = ctx.getString(R.string.stats_widget_artist_idle);
        String topPlaysLabel = periodLabel;
        double[] bars = new double[]{0, 0, 0, 0, 0, 0, 0};
        String[] dayLabels = new String[]{"L", "M", "X", "J", "V", "S", "D"};

        if (rawJson != null && !rawJson.isEmpty()) {
            try {
                JSONObject o = new JSONObject(rawJson);
                int totalMins = Math.max(0, o.optInt("totalMinutes", 0));
                int weekMins = Math.max(0, o.optInt("weekMinutes", totalMins));
                int tracksCount = Math.max(0, o.optInt("tracksPlayed", 0));
                int artistsCount = Math.max(0, o.optInt("artistsCount", 0));
                int streakDays = Math.max(0, o.optInt("streakDays", 0));

                timeLabel = formatHoursMinutes(totalMins);
                metaLabel = tracksCount + " canciones - " + artistsCount + " artistas";
                if (streakDays > 0) {
                    streakLabel = streakDays + (streakDays == 1 ? " día activo" : " días seguidos");
                } else if (weekMins > 0) {
                    streakLabel = formatHoursMinutes(weekMins) + " esta sem.";
                }

                String tTitle = o.optString("topTrackTitle", "").trim();
                String tArtist = o.optString("topTrackArtist", "").trim();
                String bestArtist = o.optString("topArtist", "").trim();
                int bestArtistMins = Math.max(0, o.optInt("topArtistMinutes", 0));
                int tPlays = Math.max(0, o.optInt("topTrackPlays", 0));

                if (!tTitle.isEmpty()) {
                    topTrack = "#1 " + tTitle;
                }
                if (!bestArtist.isEmpty()) {
                    topArtist = bestArtist + (bestArtistMins > 0 ? " - " + bestArtistMins + " min" : "");
                } else if (!tArtist.isEmpty()) {
                    topArtist = tArtist;
                }
                if (tPlays > 0) {
                    topPlaysLabel = tPlays + (tPlays == 1 ? " reproducción" : " rep. - " + nonEmpty(tArtist, "Top"));
                } else {
                    String favSlot = o.optString("topSlotLabel", "").trim();
                    if (!favSlot.isEmpty()) topPlaysLabel = favSlot;
                }

                JSONArray arr = o.optJSONArray("days7");
                if (arr != null && arr.length() > 0) {
                    int n = Math.min(7, arr.length());
                    for (int i = 0; i < n; i++) {
                        JSONObject item = arr.optJSONObject(i);
                        if (item != null) {
                            bars[i] = Math.max(0.0, item.optDouble("minutes", 0.0));
                            String dl = item.optString("label", "").trim();
                            if (!dl.isEmpty()) dayLabels[i] = dl;
                        } else {
                            bars[i] = Math.max(0.0, arr.optDouble(i, 0.0));
                        }
                    }
                }
            } catch (Throwable ignored) {}
        }

        v.setTextViewText(R.id.stats_total_time, timeLabel);
        v.setTextViewText(R.id.stats_summary_meta, metaLabel);
        v.setTextViewText(R.id.stats_streak_pill, streakLabel);
        v.setTextViewText(R.id.stats_top_track, topTrack);
        v.setTextViewText(R.id.stats_top_artist, topArtist);
        v.setTextViewText(R.id.stats_top_plays, topPlaysLabel);

        Bitmap cover = getTopCover(ctx);
        int accent = SpotifreeWidget.dominantAccent(cover, EMERALD);
        Bitmap backdrop = SpotifreeWidget.renderMiniBackdrop(cover, 260, 130, accent, 26);
        if (backdrop != null) {
            v.setImageViewBitmap(R.id.stats_backdrop, backdrop);
        }

        if (cover != null && !cover.isRecycled()) {
            Bitmap rounded = SpotifreeWidget.roundedBitmap(cover, 96, 16);
            if (rounded != null) {
                v.setImageViewBitmap(R.id.stats_top_cover, rounded);
            } else {
                v.setImageViewResource(R.id.stats_top_cover, R.drawable.spotifree_logo);
            }
        } else {
            v.setImageViewResource(R.id.stats_top_cover, R.drawable.spotifree_logo);
        }

        Bitmap chart = build7DayChartBitmap(bars, dayLabels, 240, 108);
        if (chart != null) {
            v.setImageViewBitmap(R.id.stats_chart_bitmap, chart);
        }

        // Dynamic play/shuffle button labels matching active state
        boolean playing = SpotifreeMediaService.playing;
        v.setTextViewText(R.id.stats_btn_play, playing ? "Pausar" : ctx.getString(R.string.stats_btn_play));

        // Click handlers: Stats view, Shuffle, Play/Pause
        v.setOnClickPendingIntent(R.id.stats_root, SpotifreeWidget.launchPi(ctx, "spotifree://stats", 450));
        v.setOnClickPendingIntent(R.id.stats_top_card, SpotifreeWidget.launchPi(ctx, "spotifree://stats", 451));
        v.setOnClickPendingIntent(R.id.stats_btn_open, SpotifreeWidget.launchPi(ctx, "spotifree://stats", 452));
        v.setOnClickPendingIntent(R.id.stats_btn_shuffle, SpotifreeWidget.servicePi(ctx, "com.spotifree.music.ACTION_SHUFFLE", 453));
        v.setOnClickPendingIntent(R.id.stats_btn_play, SpotifreeWidget.servicePi(ctx, "com.spotifree.music.ACTION_TOGGLE", 454));

        mgr.updateAppWidget(id, v);
    }

    private static Bitmap build7DayChartBitmap(double[] bars, String[] labels, int w, int h) {
        try {
            Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(out);

            // Subtle frosted card backdrop
            Paint card = new Paint(Paint.ANTI_ALIAS_FLAG);
            card.setColor(0x16FFFFFF);
            c.drawRoundRect(new RectF(0, 0, w, h), 18f, 18f, card);

            double maxVal = 1.0;
            for (double d : bars) if (d > maxVal) maxVal = d;

            float padX = 14f;
            float topPad = 14f;
            float bottomLabelSpace = 20f;
            float chartH = h - topPad - bottomLabelSpace;
            float slotW = (w - padX * 2f) / 7f;
            float barW = slotW * 0.56f;

            Paint barPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            Paint txtPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            txtPaint.setTextSize(12f);
            txtPaint.setTextAlign(Paint.Align.CENTER);

            for (int i = 0; i < 7; i++) {
                float cx = padX + slotW * i + slotW * 0.5f;
                float ratio = (float) Math.min(1.0, bars[i] / maxVal);
                float bh = Math.max(5f, chartH * ratio);
                float left = cx - barW * 0.5f;
                float top = topPad + (chartH - bh);
                float right = cx + barW * 0.5f;
                float bottom = topPad + chartH;

                boolean isTodayOrPeak = (i == 6) || (bars[i] >= maxVal && bars[i] > 0);
                barPaint.setColor(isTodayOrPeak ? EMERALD : 0x66FFFFFF);
                c.drawRoundRect(new RectF(left, top, right, bottom), 6f, 6f, barPaint);

                txtPaint.setColor(i == 6 ? EMERALD : 0xAAFFFFFF);
                String lbl = (labels[i] != null && !labels[i].isEmpty()) ? labels[i] : "";
                c.drawText(lbl, cx, h - 6f, txtPaint);
            }
            return out;
        } catch (Throwable t) {
            return null;
        }
    }

    private static String formatHoursMinutes(int mins) {
        if (mins < 60) return mins + " min";
        int h = mins / 60;
        int m = mins % 60;
        return m > 0 ? (h + " h " + m + " min") : (h + " h");
    }

    private static String nonEmpty(String s, String fb) {
        return (s != null && !s.trim().isEmpty()) ? s.trim() : fb;
    }
}
