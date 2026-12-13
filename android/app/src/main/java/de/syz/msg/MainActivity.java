package de.syz.msg;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.ViewGroup;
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
    }

    @Override protected void onResume() {
        super.onResume();
        Motor.sichtbar = true;
        web.onResume();
        web.evaluateJavascript("window.aktiv&&aktiv()", null);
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
                if (arten.startsWith("image")) i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
            }
            startActivityForResult(i, 2);
        } catch (Exception e) {
            antwort.onReceiveValue(null);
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
