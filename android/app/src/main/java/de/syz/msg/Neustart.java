package de.syz.msg;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class Neustart extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        try {
            c.startForegroundService(new Intent(c, ChatService.class));
        } catch (Exception e) {
            android.util.Log.w("SyZMsg", "Neustart nicht erlaubt", e);
        }
        ChatService.wecker(c, 15 * 60000);
    }
}
