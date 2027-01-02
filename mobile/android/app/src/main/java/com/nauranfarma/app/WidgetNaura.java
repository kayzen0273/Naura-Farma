package com.nauranfarma.app;

import android.app.PendingIntent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

// Widget layar utama: saldo poin, status pesanan terakhir, dan tombol pintasan ke halaman aplikasi
public class WidgetNaura extends AppWidgetProvider {

    static final String PREF = "naura_widget";
    static final String BASE = "https://naurafarma.vercel.app";
    static final String AKSI_SEGAR = "com.nauranfarma.app.SEGAR_WIDGET";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) perbarui(ctx, mgr, id);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (AKSI_SEGAR.equals(intent.getAction())) perbaruiSemua(ctx);
    }

    static void perbaruiSemua(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, WidgetNaura.class));
        for (int id : ids) perbarui(ctx, mgr, id);
    }

    static PendingIntent bukaHalaman(Context ctx, String halaman, int kode) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setAction(Intent.ACTION_VIEW);
        i.setData(Uri.parse("naura://" + halaman));
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, kode, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void perbarui(final Context ctx, final AppWidgetManager mgr, final int id) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_naura);
        v.setOnClickPendingIntent(R.id.wBelanja, bukaHalaman(ctx, "home", 1));
        v.setOnClickPendingIntent(R.id.wPesanan, bukaHalaman(ctx, "pesanan", 2));
        v.setOnClickPendingIntent(R.id.wPoin, bukaHalaman(ctx, "poin", 3));
        v.setOnClickPendingIntent(R.id.wPromo, bukaHalaman(ctx, "promo", 4));
        Intent segar = new Intent(ctx, WidgetNaura.class).setAction(AKSI_SEGAR);
        v.setOnClickPendingIntent(R.id.wSegar, PendingIntent.getBroadcast(ctx, 5, segar, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        v.setTextViewText(R.id.wPoinTeks, "Memuat...");
        v.setTextViewText(R.id.wPesananTeks, "");
        mgr.updateAppWidget(id, v);

        final String token = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).getString("token", "");
        final Context app = ctx.getApplicationContext();
        new Thread(() -> {
            String poin = "Masuk di aplikasi untuk melihat poin";
            String pesanan = "";
            if (token != null && !token.isEmpty()) {
                try {
                    JSONObject d = ambilDenganUlang(BASE + "/api/orders?aksi=poin", token);
                    poin = java.text.NumberFormat.getInstance(new java.util.Locale("id", "ID")).format(d.optLong("saldo", 0)) + " poin";
                    JSONArray daftar = ambilDenganUlang(BASE + "/api/orders", token).optJSONArray("orders");
                    pesanan = daftar != null && daftar.length() > 0 ? statusPesanan(daftar.optJSONObject(0)) : "Belum ada pesanan";
                } catch (Exception e) {
                    // Hanya sesi yang ditolak server (401) yang butuh login ulang. Selain itu coba lagi nanti.
                    Log.e("WidgetNaura", "gagal memuat data widget", e);
                    poin = "http 401".equals(e.getMessage()) ? "Masuk ulang di aplikasi" : "Gagal memuat, ketuk ↻";
                }
            }
            String info = "";
            String gambarUrl = "";
            PendingIntent bukaInfo = null;
            try {
                JSONObject pg = ambilJson(BASE + "/api/store?pengumuman=1", "").optJSONObject("pengumuman");
                if (pg != null) {
                    String judul = pg.optString("judul", "");
                    String isi = pg.optString("isi", "");
                    info = isi.isEmpty() ? judul : judul + ": " + isi;
                    gambarUrl = pg.optString("gambar_url", "");
                    String link = pg.optString("link", "");
                    if (link.startsWith("https://")) {
                        Intent web = new Intent(Intent.ACTION_VIEW, Uri.parse(link));
                        bukaInfo = PendingIntent.getActivity(app, 6, web, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                    } else {
                        bukaInfo = bukaHalaman(app, link.isEmpty() ? "home" : link.replaceFirst("^#", ""), 6);
                    }
                }
            } catch (Exception e) {
                info = "";
                gambarUrl = "";
            }
            // Foto pengumuman diperkecil dulu (RemoteViews membatasi ukuran data)
            Bitmap gambarInfo = null;
            if (!gambarUrl.isEmpty()) {
                try {
                    byte[] bytes = ambilBytes(BASE + gambarUrl);
                    BitmapFactory.Options opt = new BitmapFactory.Options();
                    opt.inPreferredConfig = Bitmap.Config.RGB_565;
                    Bitmap asli = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opt);
                    if (asli != null) {
                        int lebar = 360;
                        int tinggi = Math.round(asli.getHeight() * (lebar / (float) asli.getWidth()));
                        gambarInfo = Bitmap.createScaledBitmap(asli, lebar, Math.max(1, tinggi), true);
                    }
                } catch (Exception e) {
                    gambarInfo = null;
                }
            }
            RemoteViews hasil = new RemoteViews(app.getPackageName(), R.layout.widget_naura);
            hasil.setViewVisibility(R.id.wInfoGambar, gambarInfo == null ? View.GONE : View.VISIBLE);
            if (gambarInfo != null) hasil.setImageViewBitmap(R.id.wInfoGambar, gambarInfo);
            hasil.setViewVisibility(R.id.wInfoTeks, info.isEmpty() ? View.GONE : View.VISIBLE);
            hasil.setTextViewText(R.id.wInfoTeks, info);
            if (bukaInfo != null) hasil.setOnClickPendingIntent(R.id.wInfoTeks, bukaInfo);
            hasil.setOnClickPendingIntent(R.id.wBelanja, bukaHalaman(app, "home", 1));
            hasil.setOnClickPendingIntent(R.id.wPesanan, bukaHalaman(app, "pesanan", 2));
            hasil.setOnClickPendingIntent(R.id.wPoin, bukaHalaman(app, "poin", 3));
            hasil.setOnClickPendingIntent(R.id.wPromo, bukaHalaman(app, "promo", 4));
            Intent s2 = new Intent(app, WidgetNaura.class).setAction(AKSI_SEGAR);
            hasil.setOnClickPendingIntent(R.id.wSegar, PendingIntent.getBroadcast(app, 5, s2, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            hasil.setTextViewText(R.id.wPoinTeks, poin);
            hasil.setTextViewText(R.id.wPesananTeks, pesanan);
            mgr.updateAppWidget(id, hasil);
        }).start();
    }

    static String statusPesanan(JSONObject o) {
        if (o == null) return "";
        String s = o.optString("status", "");
        String teks;
        switch (s) {
            case "baru": teks = "Pesanan baru"; break;
            case "diproses": teks = "Sedang diproses"; break;
            case "dikirim": teks = "Sedang dikirim"; break;
            case "selesai": teks = "Selesai"; break;
            case "dibatalkan": teks = "Dibatalkan"; break;
            default: teks = s;
        }
        return "Pesanan terakhir: " + teks;
    }

    // Coba ulang sampai 3 kali kalau gagal karena jaringan. 401 langsung dilaporkan tanpa ulang.
    static JSONObject ambilDenganUlang(String alamat, String token) throws Exception {
        Exception terakhir = null;
        for (int percobaan = 1; percobaan <= 3; percobaan++) {
            try {
                return ambilJson(alamat, token);
            } catch (Exception e) {
                terakhir = e;
                if ("http 401".equals(e.getMessage())) break;
                try {
                    Thread.sleep(3000);
                } catch (InterruptedException ie) {
                    break;
                }
            }
        }
        throw terakhir;
    }

    static byte[] ambilBytes(String alamat) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(alamat).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(10000);
        try {
            if (c.getResponseCode() != 200) throw new Exception("http " + c.getResponseCode());
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            in.close();
            return out.toByteArray();
        } finally {
            c.disconnect();
        }
    }

    static JSONObject ambilJson(String alamat, String token) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(alamat).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(10000);
        if (token != null && !token.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token);
        try {
            if (c.getResponseCode() != 200) throw new Exception("http " + c.getResponseCode());
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            in.close();
            return new JSONObject(out.toString("UTF-8"));
        } finally {
            c.disconnect();
        }
    }
}
