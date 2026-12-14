package de.syz.msg;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Hört ohne die Oberfläche beim Vermittler mit. Liest keine Inhalte, nur "da kommt etwas" und "Anruf". */
final class Horcher extends Thread {
    private static Horcher laeuft;
    /** Zeitpunkt, zu dem sich die Oberfläche zuletzt selbst ums Klingeln gekümmert hat. */
    static volatile long oberflaeche;

    private final Context c;
    private final Handler haupt = new Handler(Looper.getMainLooper());
    private volatile HttpURLConnection verbindung;
    private volatile boolean ende;
    private Runnable stille;

    private Horcher(Context c) { this.c = c; }

    static synchronized void starte(Context c) {
        if (laeuft == null || !laeuft.isAlive()) {
            laeuft = new Horcher(c.getApplicationContext());
            laeuft.start();
        }
    }

    static synchronized void neu(Context c) {
        if (laeuft != null) {
            laeuft.ende = true;
            laeuft.interrupt();
            HttpURLConnection v = laeuft.verbindung;
            if (v != null) new Thread(v::disconnect).start();
            laeuft = null;
        }
        starte(c);
    }

    @Override public void run() {
        SharedPreferences p = c.getSharedPreferences("syz", Context.MODE_PRIVATE);
        int warte = 2000;
        while (!ende) {
            String relay = p.getString("relay", ""), thema = p.getString("thema", "");
            if (relay.isEmpty() || thema.isEmpty()) return;
            try {
                long seit = Math.max(p.getLong("gehoert", 0), System.currentTimeMillis() / 1000 - 45);
                verbindung = (HttpURLConnection) new URL(relay + "/" + thema + "/json?since=" + seit).openConnection();
                verbindung.setConnectTimeout(15000);
                verbindung.setReadTimeout(100000);   // alle 45 s kommt ein Lebenszeichen
                try (BufferedReader r = new BufferedReader(new InputStreamReader(verbindung.getInputStream(), StandardCharsets.UTF_8))) {
                    String zeile;
                    while (!ende && (zeile = r.readLine()) != null) {
                        warte = 2000;
                        JSONObject d = new JSONObject(zeile);
                        if ("message".equals(d.optString("event"))) empfange(p, d);
                    }
                }
            } catch (Exception e) {
                Log.i("SyZMsg", "Verbindung wird erneuert: " + e.getClass().getSimpleName());
            }
            try { Thread.sleep(warte); } catch (InterruptedException e) { return; }
            warte = Math.min(warte * 2, 60000);
        }
    }

    private void empfange(SharedPreferences p, JSONObject d) {
        String id = d.optString("id");
        if (id.equals(p.getString("letzte", ""))) return;
        long zeit = d.optLong("time");
        p.edit().putString("letzte", id).putLong("gehoert", zeit).apply();
        // kurz wach halten, bis die Oberfläche die Nachricht verarbeitet hat
        c.getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "syzmsg:nachricht").acquire(10000);
        Motor.wecke(id.replaceAll("[^A-Za-z0-9]", ""));

        String[] teile = d.optString("message").split("\\.");
        if (teile.length != 3 || System.currentTimeMillis() / 1000 - zeit > 45) return;
        try {
            JSONObject k = new JSONObject(p.getString("namen", "{}")).optJSONObject(teile[0]);
            if (k == null) return;   // Unbekannte klingeln nie
            Bruecke b = Motor.bruecke(c);
            if (teile[2].equals("E")) {
                haupt.post(b::klingelnAus);
            } else if (teile[2].equals("R")) {
                long ab = System.currentTimeMillis();
                // der Oberfläche den Vortritt lassen; schläft sie, klingelt der Dienst
                haupt.postDelayed(() -> {
                    if (oberflaeche >= ab - 3000) return;
                    b.zeigeAnruf(k.optString("name", "SyZMsg"), "Eingehender Anruf", k.optString("bild"));
                    if (stille != null) haupt.removeCallbacks(stille);
                    stille = b::klingelnAus;
                    haupt.postDelayed(stille, 45000);
                }, 2500);
            }
        } catch (Exception e) {
            Log.w("SyZMsg", "Anruf", e);
        }
    }
}
