package de.syz.msg;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class Neustart extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        c.startForegroundService(new Intent(c, ChatService.class));
    }
}
