package de.syz.msg;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.os.PowerManager;
import android.os.SystemClock;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/** Hält die App im Hintergrund am Leben, damit Nachrichten ankommen. */
public class ChatService extends Service {
    @Override public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel kanal = new NotificationChannel("dienst2", "Empfang (dauerhaft)", NotificationManager.IMPORTANCE_LOW);
        kanal.setShowBadge(false);
        nm.createNotificationChannel(kanal);
        // Prozessor und WLAN auch bei ausgeschaltetem Bildschirm wach halten
        wach = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "syzmsg:empfang");
        wach.acquire();
        wlan = getApplicationContext().getSystemService(WifiManager.class).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "syzmsg");
        wlan.acquire();
        wecker(this, 15 * 60000);
        melde(false);
        Motor.web(this);
        Horcher.starte(this);
    }
    private Notification hinweis;
    private PowerManager.WakeLock wach;
    private WifiManager.WifiLock wlan;

    /** Weckruf, der den Dienst wieder startet, falls das System ihn beendet hat. */
    static void wecker(Context c, long inMs) {
        PendingIntent p = PendingIntent.getBroadcast(c, 7, new Intent(c, Neustart.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + inMs, p);
    }

    // App aus der Liste gewischt
    @Override public void onTaskRemoved(Intent i) {
        wecker(this, 1500);
        super.onTaskRemoved(i);
    }

    @Override public void onDestroy() {
        if (wach != null && wach.isHeld()) wach.release();
        if (wlan != null && wlan.isHeld()) wlan.release();
        wecker(this, 3000);
        super.onDestroy();
    }
    /** Während eines Anrufs darf das Mikrofon auch im Hintergrund weiterlaufen. */
    private void melde(boolean anruf) {
        if (hinweis == null) {
            PendingIntent auf = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
            hinweis = new Notification.Builder(this, "dienst2").setSmallIcon(R.drawable.ic_stat)
                    .setContentTitle("SyZMsg ist bereit").setContentIntent(auf).build();
        }
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, hinweis, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                    | (anruf ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0));
            else if (anruf && Build.VERSION.SDK_INT >= 30) startForeground(1, hinweis, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            else startForeground(1, hinweis);
        } catch (Exception e) {
            android.util.Log.w("SyZMsg", "Dienst", e);
        }
    }
    @Override public int onStartCommand(Intent i, int flags, int id) {
        Horcher.starte(this);
        if (i != null && i.hasExtra("anruf")) melde(i.getBooleanExtra("anruf", false));
        return START_STICKY;
    }
    @Override public IBinder onBind(Intent i) { return null; }
}
