package de.syz.msg;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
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

    /** Von anderen Apps geteilte Dateien oder Text als JSON, leer wenn nichts wartet. */
    @JavascriptInterface public String geteilt() { return Motor.holeGeteiltes(c); }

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

    // ---------- Anrufe ----------
    private Ringtone ton;
    private static final int KLINGELN = 2;

    @JavascriptInterface public void rechte(boolean video) {
        MainActivity f = Motor.fenster;
        if (f == null) { Motor.antworte(c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED); return; }
        String[] r = video ? new String[]{Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA} : new String[]{Manifest.permission.RECORD_AUDIO};
        f.runOnUiThread(() -> f.brauche(r, ok -> Motor.antworte(c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)));
    }

    @JavascriptInterface public void klingeln(String name, boolean video, String bild) {
        Horcher.oberflaeche = System.currentTimeMillis();
        zeigeAnruf(name, video ? "Videoanruf – tippen" : "Anruf – tippen", bild);
    }

    synchronized void zeigeAnruf(String name, String text, String bild) {
        stoppe();
        Motor.klingelt = true;
        ton = RingtoneManager.getRingtone(c, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
        AudioManager am = c.getSystemService(AudioManager.class);
        if (ton != null && am.getRingerMode() == AudioManager.RINGER_MODE_NORMAL) {
            ton.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build());
            ton.play();
        }
        if (am.getRingerMode() != AudioManager.RINGER_MODE_SILENT)
            c.getSystemService(Vibrator.class).vibrate(VibrationEffect.createWaveform(new long[]{0, 800, 800}, 0));
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel k = new NotificationChannel("anruf", "Anrufe", NotificationManager.IMPORTANCE_HIGH);
        k.setSound(null, null);
        nm.createNotificationChannel(k);
        PendingIntent auf = PendingIntent.getActivity(c, 1, new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
        Bitmap foto = null;
        try {
            if (bild.contains(",")) {
                byte[] b = Base64.decode(bild.substring(bild.indexOf(',') + 1), Base64.DEFAULT);
                foto = BitmapFactory.decodeByteArray(b, 0, b.length);
            }
        } catch (IllegalArgumentException ignoriert) { }
        nm.notify(KLINGELN, new Notification.Builder(c, "anruf").setLargeIcon(foto).setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(name).setContentText(text)
                .setCategory(Notification.CATEGORY_CALL).setContentIntent(auf).setFullScreenIntent(auf, true).setOngoing(true).build());
        Motor.ueberSperre(true);
    }

    @JavascriptInterface public void klingelnAus() {
        Horcher.oberflaeche = System.currentTimeMillis();
        stoppe();
    }

    private synchronized void stoppe() {
        Motor.klingelt = false;
        if (ton != null) { ton.stop(); ton = null; }
        c.getSystemService(Vibrator.class).cancel();
        c.getSystemService(NotificationManager.class).cancel(KLINGELN);
    }

    @JavascriptInterface public void anruf(boolean laeuft, boolean video) {
        AudioManager am = c.getSystemService(AudioManager.class);
        am.setMode(laeuft ? AudioManager.MODE_IN_COMMUNICATION : AudioManager.MODE_NORMAL);
        am.setSpeakerphoneOn(laeuft && video);
        Motor.ueberSperre(laeuft);
        try { c.startForegroundService(new Intent(c, ChatService.class).putExtra("anruf", laeuft)); }
        catch (Exception ignoriert) { }
    }

    @JavascriptInterface public void lautsprecher(boolean an) {
        c.getSystemService(AudioManager.class).setSpeakerphoneOn(an);
    }

    // ---------- Dauerbetrieb ----------
    @JavascriptInterface public boolean akkuFrei() {
        return c.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(c.getPackageName());
    }

    /** Autostart-Seite der Hersteller, die Apps beim Wegwischen ganz beenden. */
    @JavascriptInterface public void autostart() {
        String[][] ziele = {
            {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
            {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
            {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
            {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},
            {"com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"}
        };
        for (String[] z : ziele) {
            try {
                c.startActivity(new Intent().setComponent(new ComponentName(z[0], z[1])).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return;
            } catch (Exception weiter) { }
        }
        appInfo();
    }

    @JavascriptInterface public void appInfo() {
        c.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + c.getPackageName()))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    /** Ab Android 14 muss der Anrufbildschirm eigens erlaubt werden. */
    @JavascriptInterface public void vollbild() {
        if (android.os.Build.VERSION.SDK_INT >= 34 && !c.getSystemService(NotificationManager.class).canUseFullScreenIntent())
            c.startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + c.getPackageName()))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        else zeige("Ist bereits erlaubt");
    }

    @JavascriptInterface public void ausListe(boolean versteckt) {
        c.getSharedPreferences("syz", Context.MODE_PRIVATE).edit().putBoolean("versteckt", versteckt).apply();
        MainActivity f = Motor.fenster;
        if (f != null) f.runOnUiThread(f::listeAnwenden);
    }

    /** Die Oberfläche teilt mit, wo mitgehört werden soll. */
    @JavascriptInterface public void anmelden(String relay, String thema, String namen) {
        android.content.SharedPreferences p = c.getSharedPreferences("syz", Context.MODE_PRIVATE);
        boolean anders = !thema.equals(p.getString("thema", "")) || !relay.equals(p.getString("relay", ""));
        p.edit().putString("relay", relay).putString("thema", thema).putString("namen", namen).apply();
        if (anders) Horcher.neu(c); else Horcher.starte(c);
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
