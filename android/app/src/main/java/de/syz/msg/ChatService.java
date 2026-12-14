package de.syz.msg;

import android.app.*;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/** Hält die App im Hintergrund am Leben, damit Nachrichten ankommen. */
public class ChatService extends Service {
    @Override public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("dienst", "Empfang", NotificationManager.IMPORTANCE_MIN));
        melde(false);
        Motor.web(this);
    }
    private Notification hinweis;
    /** Während eines Anrufs darf das Mikrofon auch im Hintergrund weiterlaufen. */
    private void melde(boolean anruf) {
        if (hinweis == null) {
            PendingIntent auf = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
            hinweis = new Notification.Builder(this, "dienst").setSmallIcon(R.drawable.ic_stat)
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
        if (i != null && i.hasExtra("anruf")) melde(i.getBooleanExtra("anruf", false));
        return START_STICKY;
    }
    @Override public IBinder onBind(Intent i) { return null; }
}
