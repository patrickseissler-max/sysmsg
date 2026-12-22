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

    /** Die Vermittler ohne Tageslimit, dieselben wie in net.js. */
    private static final String[] FUNK = {"broker.emqx.io", "broker.hivemq.com"};
    private final Mqtt[] funk = {new Mqtt(), new Mqtt()};
    private final Thread[] funker = new Thread[FUNK.length];
    private String zuletzt = "";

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
            for (Thread t : laeuft.funker) if (t != null) t.interrupt();
            for (Mqtt m : laeuft.funk) new Thread(m::schliesse).start();
            HttpURLConnection v = laeuft.verbindung;
            if (v != null) new Thread(v::disconnect).start();
            laeuft = null;
        }
        starte(c);
    }

    @Override public void run() {
        SharedPreferences p = c.getSharedPreferences("syz", Context.MODE_PRIVATE);
        for (int i = 0; i < FUNK.length; i++) starteFunk(p, i);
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

    private void starteFunk(SharedPreferences p, int i) {
        funker[i] = new Thread(() -> {
            int[] warte = {2000};
            while (!ende) {
                String thema = p.getString("thema", "");
                if (thema.isEmpty()) return;
                try {
                    funk[i].hoere(FUNK[i], 8883, true, "syzmsg1/" + thema, () -> warte[0] = 2000, (inhalt, alt) -> {
                        if (!alt) melde(inhalt, System.currentTimeMillis() / 1000);
                    });
                } catch (Exception e) {
                    Log.i("SyZMsg", "Funk wird erneuert: " + e.getClass().getSimpleName());
                }
                try { Thread.sleep(warte[0]); } catch (InterruptedException e) { return; }
                warte[0] = Math.min(warte[0] * 2, 60000);
            }
        });
        funker[i].start();
    }

    private void empfange(SharedPreferences p, JSONObject d) {
        String id = d.optString("id");
        if (id.equals(p.getString("letzte", ""))) return;
        long zeit = d.optLong("time");
        p.edit().putString("letzte", id).putLong("gehoert", zeit).apply();
        melde(d.optString("message"), zeit);
    }

    /** Eine Nachricht von irgendeinem Vermittler: Oberfläche wecken, bei Anruf klingeln. */
    private synchronized void melde(String nachricht, long zeit) {
        if (nachricht.equals(zuletzt)) return;   // beide Vermittler liefern dasselbe
        zuletzt = nachricht;
        SharedPreferences p = c.getSharedPreferences("syz", Context.MODE_PRIVATE);
        c.getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "syzmsg:nachricht").acquire(10000);
        Motor.wecke("");

        String[] teile = nachricht.split("\\.");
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
