'use strict';
/* Kleiner MQTT-Client (3.1.1 über WebSocket) für mehrere öffentliche Vermittler gleichzeitig.
   Kein Tageslimit. Alles, was darüber läuft, ist schon Ende-zu-Ende verschlüsselt. */
const Funk = (urls, themen, empfang, stand) => {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const text = s => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  function paket(kopf, teile) {
    const n = teile.reduce((s, t) => s + t.length, 0), k = [kopf];
    let r = n; do { let b = r % 128; r = Math.floor(r / 128); k.push(r ? b | 128 : b); } while (r);
    const alles = new Uint8Array(k.length + n); alles.set(k);
    let o = k.length; for (const t of teile) { alles.set(t, o); o += t.length; }
    return alles;
  }
  const PRAEFIX = 'syzmsg1/';
  const vermittler = urls.map(url => ({ url, ws: null, offen: false, lebt: 0, warte: 2000, nr: 0, offene: new Map(), abos: new Set() }));
  const naechste = v => v.nr = v.nr % 65535 + 1;
  function abonniere(v) {
    for (const t of themen()) if (v.offen && !v.abos.has(t)) {
      v.abos.add(t); const nr = naechste(v);
      v.ws.send(paket(0x82, [[nr >> 8, nr & 255], text(PRAEFIX + t), [1]]));
    }
  }
  function trenne(v) {
    const ws = v.ws; v.ws = null; clearInterval(v.uhr); clearTimeout(v.neustart);
    const war = v.offen; v.offen = false; v.abos.clear();
    for (const ok of v.offene.values()) ok(false);
    v.offene.clear();
    if (ws) { ws.onclose = ws.onmessage = ws.onerror = null; try { ws.close(); } catch {} }
    if (war) stand(false);
  }
  function verbinde(v) {
    trenne(v);
    const erneut = () => { trenne(v); v.neustart = setTimeout(() => verbinde(v), v.warte); v.warte = Math.min(v.warte * 2, 60000); };
    let ws; try { ws = new WebSocket(v.url, 'mqtt'); } catch { return erneut(); }
    v.ws = ws; v.lebt = Date.now(); ws.binaryType = 'arraybuffer';
    let puffer = new Uint8Array(0);
    ws.onopen = () => {
      const kennung = 'syz' + [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
      ws.send(paket(0x10, [text('MQTT'), [4, 2, 0, 60], text(kennung)]));
    };
    ws.onclose = ws.onerror = erneut;
    ws.onmessage = e => {
      v.lebt = Date.now();
      const neu = new Uint8Array(e.data), alles = new Uint8Array(puffer.length + neu.length);
      alles.set(puffer); alles.set(neu, puffer.length); puffer = alles;
      for (;;) {
        let laenge = 0, i = 1, mal = 1, b;
        do { if (i >= puffer.length) return; b = puffer[i++]; laenge += (b & 127) * mal; mal *= 128; } while (b & 128 && i < 5);
        if (puffer.length < i + laenge) return;
        const kopf = puffer[0], d = puffer.slice(i, i + laenge);
        puffer = puffer.slice(i + laenge);
        const art = kopf >> 4;
        if (art === 2) {
          if (d[1] !== 0) return erneut();
          v.offen = true; v.warte = 2000; abonniere(v); stand(true);
        } else if (art === 4) {
          const nr = d[0] << 8 | d[1]; v.offene.get(nr)?.(true); v.offene.delete(nr);
        } else if (art === 3) {
          const n = d[0] << 8 | d[1], qos = kopf >> 1 & 3;
          const thema = dec.decode(d.subarray(2, 2 + n));
          let o = 2 + n;
          if (qos) { ws.send(new Uint8Array([0x40, 2, d[o], d[o + 1]])); o += 2; }
          const inhalt = dec.decode(d.subarray(o));
          if (inhalt && thema.startsWith(PRAEFIX)) empfang(thema.slice(PRAEFIX.length), inhalt, !!(kopf & 1));
        }
      }
    };
    v.uhr = setInterval(() => {
      if (Date.now() - v.lebt > 90000) return erneut();
      if (v.offen) ws.send(new Uint8Array([0xc0, 0]));
    }, 25000);
  }
  function sendeAn(v, thema, inhalt, behalten) {
    if (!v.offen) return Promise.resolve(false);
    return new Promise(ok => {
      const nr = naechste(v);
      const frist = setTimeout(() => { v.offene.delete(nr); ok(false); }, 6000);
      v.offene.set(nr, r => { clearTimeout(frist); ok(r); });
      v.ws.send(paket(behalten ? 0x33 : 0x32, [text(PRAEFIX + thema), [nr >> 8, nr & 255], enc.encode(inhalt)]));
    });
  }
  return {
    start: () => vermittler.forEach(verbinde),
    abonnieren: () => vermittler.forEach(abonniere),
    // true, sobald mindestens ein Vermittler die Nachricht angenommen hat
    sende: (thema, inhalt, behalten) => Promise.any(vermittler.map(v => sendeAn(v, thema, inhalt, behalten).then(ok => ok || Promise.reject())))
      .then(() => true, () => false),
    wecken: () => vermittler.forEach(v => { if (!v.offen || Date.now() - v.lebt > 40000) verbinde(v); }),
    get online() { return vermittler.some(v => v.offen); },
  };
};
