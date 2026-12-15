package de.syz.msg;

import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebView;
import android.widget.FrameLayout;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class MainActivity extends Activity {
    private WebView web;
    private ValueCallback<Uri[]> antwort;
    private Uri aufnahme;
    private java.util.function.Consumer<Boolean> nachRechten;

    void brauche(String[] rechte, java.util.function.Consumer<Boolean> dann) {
        boolean alle = true;
        for (String r : rechte) alle &= checkSelfPermission(r) == PackageManager.PERMISSION_GRANTED;
        if (alle) { dann.accept(true); return; }
        nachRechten = dann;
        requestPermissions(rechte, 3);
    }

    @Override public void onRequestPermissionsResult(int anfrage, String[] rechte, int[] ergebnis) {
        if (anfrage != 3 || nachRechten == null) return;
        boolean alle = ergebnis.length > 0;
        for (int e : ergebnis) alle &= e == PackageManager.PERMISSION_GRANTED;
        java.util.function.Consumer<Boolean> dann = nachRechten;
        nachRechten = null;
        dann.accept(alle);
    }

    /** Beim Klingeln und Telefonieren über dem Sperrbildschirm bleiben. */
    void ueberSperre(boolean an) {
        setShowWhenLocked(an);
        setTurnScreenOn(an);
        if (an) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        Motor.fenster = this;
        startForegroundService(new Intent(this, ChatService.class));
        web = Motor.web(this);
        ((MutableContextWrapper) web.getContext()).setBaseContext(this);
        if (web.getParent() != null) ((ViewGroup) web.getParent()).removeView(web);
        FrameLayout rahmen = new FrameLayout(this);
        rahmen.setFitsSystemWindows(true);
        rahmen.addView(web);
        setContentView(rahmen);
        listeAnwenden();
        if (Motor.klingelt) ueberSperre(true);
        nimmGeteiltes(getIntent());
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        nimmGeteiltes(i);
    }

    /** Dateien oder Text, die eine andere App über „Teilen“ an SyZMsg geschickt hat. */
    private void nimmGeteiltes(Intent i) {
        if (i == null || i.getBooleanExtra("syz_gelesen", false)) return;
        String a = i.getAction();
        if (!Intent.ACTION_SEND.equals(a) && !Intent.ACTION_SEND_MULTIPLE.equals(a)) return;
        i.putExtra("syz_gelesen", true);
        java.util.LinkedHashSet<Uri> uris = new java.util.LinkedHashSet<>();
        try {
            Object roh = i.getExtras() == null ? null : i.getExtras().get(Intent.EXTRA_STREAM);
            if (roh instanceof Uri) uris.add((Uri) roh);
            else if (roh instanceof java.util.List) for (Object o : (java.util.List<?>) roh) if (o instanceof Uri) uris.add((Uri) o);
            ClipData c = i.getClipData();
            if (c != null) for (int n = 0; n < c.getItemCount(); n++) if (c.getItemAt(n).getUri() != null) uris.add(c.getItemAt(n).getUri());
        } catch (Throwable ignoriert) { }
        CharSequence text = i.getCharSequenceExtra(Intent.EXTRA_TEXT);
        Motor.geteilt(this, uris, uris.isEmpty() && text != null ? text.toString() : null);
    }

    /** Auf Wunsch nicht in der Liste der offenen Apps zeigen, dann kann man sie nicht wegwischen. */
    void listeAnwenden() {
        boolean versteckt = getSharedPreferences("syz", MODE_PRIVATE).getBoolean("versteckt", false);
        for (android.app.ActivityManager.AppTask t : getSystemService(android.app.ActivityManager.class).getAppTasks())
            t.setExcludeFromRecents(versteckt);
    }

    @Override protected void onResume() {
        super.onResume();
        Motor.sichtbar = true;
        web.onResume();
        web.evaluateJavascript("window.aktiv&&aktiv()", null);
        web.evaluateJavascript("window.geteilt&&geteilt()", null);
    }

    @Override protected void onPause() { Motor.sichtbar = false; super.onPause(); }

    @Override protected void onDestroy() {
        if (Motor.fenster == this) {
            Motor.fenster = null;
            if (web.getParent() != null) ((ViewGroup) web.getParent()).removeView(web);
            ((MutableContextWrapper) web.getContext()).setBaseContext(getApplicationContext());
        }
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.zurueck?zurueck():false", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }

    /** Galerie, Kamera oder Dateiauswahl für die Weboberfläche. */
    void waehle(ValueCallback<Uri[]> a, FileChooserParams p) {
        if (antwort != null) antwort.onReceiveValue(null);
        antwort = a;
        aufnahme = null;
        // Kamera-App braucht das Kamera-Recht, weil die App es selbst auch anmeldet
        if (p.isCaptureEnabled()) brauche(new String[]{android.Manifest.permission.CAMERA}, ok -> {
            if (ok) starte(p);
            else if (antwort != null) { antwort.onReceiveValue(null); antwort = null; }
        });
        else starte(p);
    }

    private void starte(FileChooserParams p) {
        String arten = String.join(",", p.getAcceptTypes());
        try {
            Intent i;
            if (p.isCaptureEnabled()) {
                boolean video = arten.startsWith("video");
                String name = (video ? "Video_" : "Foto_") + new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.GERMANY).format(new Date()) + (video ? ".mp4" : ".jpg");
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, video ? "video/mp4" : "image/jpeg");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, video ? "Movies/SyZMsg" : "Pictures/SyZMsg");
                aufnahme = getContentResolver().insert(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                i = new Intent(video ? MediaStore.ACTION_VIDEO_CAPTURE : MediaStore.ACTION_IMAGE_CAPTURE)
                        .putExtra(MediaStore.EXTRA_OUTPUT, aufnahme)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                i.setClipData(ClipData.newRawUri("", aufnahme));
            } else {
                i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                if (arten.contains("video")) i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
                else if (arten.startsWith("image")) i.setType("image/*");
            }
            startActivityForResult(i, 2);
        } catch (Exception e) {
            if (antwort != null) antwort.onReceiveValue(null);
            antwort = null;
        }
    }

    @Override protected void onActivityResult(int anfrage, int ergebnis, Intent daten) {
        if (anfrage != 2 || antwort == null) return;
        Uri[] u = null;
        if (aufnahme != null) {
            if (ergebnis == RESULT_OK) u = new Uri[]{aufnahme};
            else getContentResolver().delete(aufnahme, null, null);
        } else if (ergebnis == RESULT_OK && daten != null) {
            ClipData c = daten.getClipData();
            if (c != null) {
                u = new Uri[c.getItemCount()];
                for (int i = 0; i < u.length; i++) u[i] = c.getItemAt(i).getUri();
            } else if (daten.getData() != null) u = new Uri[]{daten.getData()};
        }
        antwort.onReceiveValue(u);
        antwort = null;
        aufnahme = null;
    }
}
