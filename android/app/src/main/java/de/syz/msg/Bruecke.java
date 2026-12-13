package de.syz.msg;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;

/** Funktionen, die die Weboberfläche aufrufen darf. */
final class Bruecke {
    private final Context c;
    private final Map<String, Object[]> offen = new HashMap<>();
    private int meldung = 10;

    Bruecke(Context c) { this.c = c; }

    @JavascriptInterface public boolean sichtbar() { return Motor.sichtbar; }

    @JavascriptInterface public void benachrichtige(String titel, String text) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("nachricht", "Nachrichten", NotificationManager.IMPORTANCE_HIGH));
        PendingIntent auf = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
        nm.notify(meldung++, new Notification.Builder(c, "nachricht").setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(titel).setContentText(text).setContentIntent(auf).setAutoCancel(true).build());
    }

    @JavascriptInterface public void teile(String text) {
        Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
        c.startActivity(Intent.createChooser(i, "Einladen").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @JavascriptInterface public void einrichten() {
        MainActivity f = Motor.fenster;
        if (f == null) return;
        f.runOnUiThread(() -> {
            if (android.os.Build.VERSION.SDK_INT >= 33 && f.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                f.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        });
    }

    @JavascriptInterface public void akku() {
        PowerManager pm = c.getSystemService(PowerManager.class);
        if (pm.isIgnoringBatteryOptimizations(c.getPackageName())) { zeige("Ist bereits eingestellt"); return; }
        c.startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.getPackageName()))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private void zeige(String t) {
        new android.os.Handler(c.getMainLooper()).post(() -> Toast.makeText(c, t, Toast.LENGTH_LONG).show());
    }

    // ---------- Dateien in "Downloads" speichern und öffnen ----------
    @JavascriptInterface public synchronized String dateiStart(String name, String mime) {
        try {
            if (name.toLowerCase().endsWith(".apk")) mime = "application/vnd.android.package-archive";
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name.replaceAll("[\\\\/:*?\"<>|]", "_"));
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SyZMsg");
            v.put(MediaStore.Downloads.IS_PENDING, 1);
            Uri u = c.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            String nr = "d" + System.nanoTime();
            offen.put(nr, new Object[]{u, c.getContentResolver().openOutputStream(u), mime});
            return nr;
        } catch (Exception e) { return ""; }
    }

    @JavascriptInterface public synchronized boolean dateiTeil(String nr, String base64) {
        Object[] d = offen.get(nr);
        if (d == null) return false;
        try {
            ((OutputStream) d[1]).write(Base64.decode(base64, Base64.DEFAULT));
            return true;
        } catch (Exception e) {
            c.getContentResolver().delete((Uri) d[0], null, null);
            offen.remove(nr);
            return false;
        }
    }

    @JavascriptInterface public synchronized void dateiFertig(String nr) {
        Object[] d = offen.remove(nr);
        if (d == null) return;
        Uri u = (Uri) d[0];
        try {
            ((OutputStream) d[1]).close();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.IS_PENDING, 0);
            c.getContentResolver().update(u, v, null, null);
            zeige("Gespeichert in Downloads/SyZMsg");
            Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(u, (String) d[2])
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            (Motor.fenster != null ? Motor.fenster : c).startActivity(i);
        } catch (ActivityNotFoundException e) {
            // keine App zum Öffnen: die Datei liegt trotzdem in Downloads
        } catch (Exception e) { zeige("Speichern fehlgeschlagen"); }
    }
}
