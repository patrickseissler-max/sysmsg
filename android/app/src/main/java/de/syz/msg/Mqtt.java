package de.syz.msg;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Timer;
import java.util.TimerTask;
import java.util.UUID;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/** Kleiner MQTT-Empfänger (3.1.1): ein Thema abonnieren und mithören. Reines Java. */
final class Mqtt {
    interface Empfang { void nachricht(String inhalt, boolean alt); }

    private volatile Socket socket;

    void schliesse() {
        Socket s = socket;
        if (s != null) try { s.close(); } catch (IOException ignoriert) { }
    }

    /** Blockiert, bis die Verbindung abreißt (dann Ausnahme). */
    void hoere(String host, int port, boolean tls, String thema, Runnable verbunden, Empfang empfang) throws IOException {
        Socket s = tls ? SSLSocketFactory.getDefault().createSocket() : new Socket();
        socket = s;
        Timer takt = new Timer(true);
        try {
            s.connect(new InetSocketAddress(host, port), 15000);
            s.setSoTimeout(90000);
            if (tls) {
                SSLSocket ssl = (SSLSocket) s;
                SSLParameters p = ssl.getSSLParameters();
                p.setEndpointIdentificationAlgorithm("HTTPS");   // Name im Zertifikat prüfen
                ssl.setSSLParameters(p);
                ssl.startHandshake();
            }
            DataInputStream ein = new DataInputStream(s.getInputStream());
            OutputStream aus = s.getOutputStream();

            ByteArrayOutputStream b = new ByteArrayOutputStream();
            text(b, "MQTT");
            b.write(4); b.write(2); b.write(0); b.write(60);
            text(b, "syzd" + UUID.randomUUID().toString().replace("-", "").substring(0, 16));
            sende(aus, 0x10, b.toByteArray());

            takt.schedule(new TimerTask() {
                @Override public void run() {
                    try { sende(aus, 0xC0, new byte[0]); } catch (IOException e) { schliesse(); }
                }
            }, 25000, 25000);

            while (true) {
                int kopf = ein.readUnsignedByte(), laenge = 0, mal = 1, z, stellen = 0;
                do { z = ein.readUnsignedByte(); laenge += (z & 127) * mal; mal *= 128; } while ((z & 128) != 0 && ++stellen < 4);
                if (laenge > 1 << 20) throw new IOException("zu groß");
                byte[] d = new byte[laenge];
                ein.readFully(d);
                int art = kopf >> 4;
                if (art == 2) {
                    if (d.length < 2 || d[1] != 0) throw new IOException("abgelehnt");
                    ByteArrayOutputStream a = new ByteArrayOutputStream();
                    a.write(0); a.write(1);
                    text(a, thema);
                    a.write(1);
                    sende(aus, 0x82, a.toByteArray());
                    verbunden.run();
                } else if (art == 3) {
                    int n = (d[0] & 255) << 8 | (d[1] & 255), o = 2 + n;
                    if ((kopf >> 1 & 3) > 0) {
                        sende(aus, 0x40, new byte[]{d[o], d[o + 1]});
                        o += 2;
                    }
                    if (o < d.length) empfang.nachricht(new String(Arrays.copyOfRange(d, o, d.length), StandardCharsets.UTF_8), (kopf & 1) != 0);
                }
            }
        } finally {
            takt.cancel();
            schliesse();
        }
    }

    private static void text(ByteArrayOutputStream b, String t) {
        byte[] x = t.getBytes(StandardCharsets.UTF_8);
        b.write(x.length >> 8); b.write(x.length & 255);
        b.write(x, 0, x.length);
    }

    private static void sende(OutputStream aus, int kopf, byte[] inhalt) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        b.write(kopf);
        int r = inhalt.length;
        do { int z = r % 128; r /= 128; b.write(r > 0 ? z | 128 : z); } while (r > 0);
        b.write(inhalt, 0, inhalt.length);
        synchronized (aus) { aus.write(b.toByteArray()); aus.flush(); }
    }
}
