package de.syz.msg;

import android.content.Context;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.net.Uri;
import android.webkit.*;

import java.io.IOException;
import java.util.HashMap;

/** Die eine WebView mit der App. Sie gehört dem Prozess, nicht dem Fenster. */
final class Motor {
    static final String BASIS = "https://app.syzmsg.invalid/";
    private static WebView web;
    static MainActivity fenster;
    static volatile boolean sichtbar;
    static volatile boolean klingelt;
    private static Bruecke bruecke;

    static synchronized Bruecke bruecke(Context c) {
        if (bruecke == null) bruecke = new Bruecke(c.getApplicationContext());
        return bruecke;
    }

    /** Schlafende Oberfläche aufwecken, weil eine Nachricht wartet. */
    static void wecke(String id) {
        new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
            if (web == null) return;
            web.onResume();
            web.resumeTimers();
            web.evaluateJavascript("window.wecken&&wecken('" + id + "')", null);
        });
    }

    static WebView web(Context c) {
        if (web != null) return web;
        Context app = c.getApplicationContext();
        web = new WebView(new MutableContextWrapper(app));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        web.setBackgroundColor(0xFF0E1116);
        // die Seite bleibt auch ohne sichtbares Fenster wichtig
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        web.addJavascriptInterface(bruecke(app), "Android");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!"app.syzmsg.invalid".equals(u.getHost())) return null;
                String p = u.getPath() == null || u.getPath().equals("/") ? "index.html" : u.getPath().substring(1);
                String typ = p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".png") ? "image/png" : "text/html";
                try {
                    return new WebResourceResponse(typ, "utf-8", app.getAssets().open("www/" + p));
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Nicht gefunden", new HashMap<>(), null);
                }
            }
            // Hat Android die Seite im Hintergrund beendet, neu aufbauen
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                if (v.getParent() != null) ((android.view.ViewGroup) v.getParent()).removeView(v);
                v.destroy();
                web = null;
                MainActivity f = fenster;
                if (f != null) f.recreate();
                else web(app);
                return true;
            }
            // fremde Links immer im normalen Browser, nie in der App
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("app.syzmsg.invalid".equals(u.getHost())) return false;
                String sch = u.getScheme();
                if ("https".equals(sch) || "http".equals(sch)) oeffne(app, u);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> antwort, FileChooserParams p) {
                if (fenster == null) return false;
                fenster.waehle(antwort, p);
                return true;
            }
            // Kamera und Mikrofon nur für die eigene Oberfläche
            @Override public void onPermissionRequest(PermissionRequest r) {
                if ("app.syzmsg.invalid".equals(r.getOrigin().getHost())) r.grant(r.getResources());
                else r.deny();
            }
            // target="_blank"
            @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean geste, android.os.Message m) { return false; }
        });
        web.loadUrl(BASIS);
        web.onResume();
        web.resumeTimers();
        return web;
    }

    static void antworte(boolean ok) {
        web.post(() -> web.evaluateJavascript("window.rechte&&rechte(" + ok + ")", null));
    }

    static void ueberSperre(boolean an) {
        MainActivity f = fenster;
        if (f != null) f.runOnUiThread(() -> f.ueberSperre(an));
    }

    static void oeffne(Context c, Uri u) {
        try { c.startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
        catch (Exception ignoriert) { }
    }
}
