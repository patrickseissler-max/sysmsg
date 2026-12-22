'use strict';
/* SyZMsg-Netz: Verbundene Geräte reden über eine Direktverbindung (WebRTC). Zum Verbindungsaufbau und als
   Ersatzweg dienen öffentliche MQTT-Vermittler ohne Tageslimit (funk.js). ntfy.sh ist nur noch die Ablage
   für Nachrichten, die gerade niemand abholen kann. Alles ist Ende-zu-Ende verschlüsselt. */
const Netz = (() => {
  const TEST = localStorage.getItem('syz_relay');          // nur für Tests
  const RELAY = TEST || 'https://ntfy.sh';
  const ICE = TEST ? [] : [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
  const BROKER = TEST ? [localStorage.getItem('syz_mqtt') || 'ws://127.0.0.1:8300']
    : ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const MAX_DATEI = 1024 * 1024 * 1024;
  const enc = new TextEncoder(), dec = new TextDecoder();

  let db, ich, horcher = () => {};
  const kontakte = new Map(), nachrichten = new Map();

  /* ---------- Speicher (IndexedDB) ---------- */
  const req = r => new Promise((ok, nein) => { r.onsuccess = () => ok(r.result); r.onerror = () => nein(r.error); });
  const lager = (s, m = 'readonly') => db.transaction(s, m).objectStore(s);
  const lies = (s, k) => req(lager(s).get(k));
  const schreib = (s, v, k) => req(lager(s, 'readwrite').put(v, k));
  const weg = (s, k) => req(lager(s, 'readwrite').delete(k));
  const bereich = id => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
  async function oeffneDb() {
    const r = indexedDB.open('syzmsg', 1);
    r.onupgradeneeded = () => { for (const s of ['kv', 'kontakte', 'msgs', 'blobs', 'teile']) r.result.createObjectStore(s); };
    db = await req(r);
  }

  /* ---------- Verschlüsselung ---------- */
  const zufall = n => crypto.getRandomValues(new Uint8Array(n));
  const hex = a => [...a].map(b => b.toString(16).padStart(2, '0')).join('');
  const b64 = a => { let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const durch = async (daten, strom) => new Uint8Array(await new Response(new Blob([daten]).stream().pipeThrough(strom)).arrayBuffer());
  async function zu(key, obj) {
    const iv = zufall(12);
    const roh = await durch(enc.encode(JSON.stringify(obj)), new CompressionStream('deflate-raw'));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, roh));
    const alles = new Uint8Array(12 + c.length); alles.set(iv); alles.set(c, 12);
    return b64(alles);
  }
  async function auf(key, text) {
    const a = unb64(text);
    const roh = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.subarray(0, 12) }, key, a.subarray(12)));
    return JSON.parse(dec.decode(await durch(roh, new DecompressionStream('deflate-raw'))));
  }
  async function ausCode(code) {
    const basis = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('SyZMsg-Einladung-1'), iterations: 310000 }, basis, 384));
    return { topic: 'syzi' + hex(bits.subarray(0, 16)), key: await crypto.subtle.importKey('raw', bits.subarray(16, 48), 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  async function gemeinsam(fremdPub) {
    const EC = { name: 'ECDH', namedCurve: 'P-256' };
    const mein = await crypto.subtle.importKey('jwk', ich.priv, EC, false, ['deriveKey']);
    const fremd = await crypto.subtle.importKey('raw', unb64(fremdPub), EC, false, []);
    return crypto.subtle.deriveKey({ name: 'ECDH', public: fremd }, mein, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  /* ---------- Ablage ntfy: senden ---------- */
  let warteschlange = Promise.resolve(), pause = 0;
  function veroeffentliche(topic, text) {
    const p = warteschlange.then(async () => {
      if (Date.now() < pause) return false;
      try {
        const r = await fetch(`${RELAY}/${topic}?firebase=no`, { method: 'POST', body: text, signal: AbortSignal.timeout(10000) });
        if (r.status === 429) { pause = Date.now() + 1800000; return false; }
        return r.ok;
      } catch { return false; }
    });
    warteschlange = p.catch(() => {});
    return p;
  }
  const umschlag = async (k, obj) => ich.id + '.' + await zu(k.key, obj) + (obj.t === 'ruf' ? '.R' : obj.t === 'auflegen' ? '.E' : '');
  const perFunk = async (k, obj) => funk.sende('syz' + k.id, await umschlag(k, obj));
  const perAblage = async (k, obj) => veroeffentliche('syz' + k.id, await umschlag(k, obj));
  // Direkt, wenn die Leitung steht, sonst über die Vermittler
  async function anKontakt(k, obj) {
    // Anrufe und Trennen immer auf beiden Wegen: nur so klingelt auch ein schlafendes Handy
    if (['ruf', 'abheben', 'auflegen', 'tschuess'].includes(obj.t)) {
      const r = await perFunk(k, obj);
      if (obj.t === 'tschuess') perAblage(k, obj);
      return direkt(k, obj) || r;
    }
    return direkt(k, obj) || perFunk(k, obj);
  }

  /* ---------- Direktverbindung je Kontakt ---------- */
  const leitungen = new Map(), versuche = new Map();
  const steht = id => leitungen.get(id)?.kanal?.readyState === 'open';
  function direkt(k, obj) {
    if (!steht(k.id)) return false;
    try { leitungen.get(k.id).kanal.send(JSON.stringify(obj)); return true; } catch { trennLeitung(k.id); return false; }
  }
  function trennLeitung(id) {
    const l = leitungen.get(id);
    if (!l) return;
    leitungen.delete(id); clearInterval(l.uhr); l.pc.close(); l.fertig(false); horcher('stand');
  }
  function neueLeitung(k, nr) {
    trennLeitung(k.id);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const l = { pc, nr, seit: Date.now(), lebt: Date.now() };
    l.bereit = new Promise(ok => l.fertig = ok);
    leitungen.set(k.id, l);
    l.kanal = pc.createDataChannel('syz', { negotiated: true, id: 0 });
    const meine = () => leitungen.get(k.id) === l;
    l.kanal.onopen = () => {
      if (!meine()) return;
      l.seit = l.lebt = Date.now(); versuche.delete(k.id); l.fertig(true); horcher('stand');
      // Liegengebliebenes kostet jetzt nichts mehr: sofort nachholen
      for (const m of nachrichten.values()) if (m.kontakt === k.id && m.ich && !m.lokal && m.stand !== 'da' && m.stand !== 'gelesen') sicherSenden(m);
      for (const n of nachrichten.values()) if (n.kontakt === k.id && !n.ich && n.datei && n.dstand === 'wartet') hole(n);
    };
    l.kanal.onmessage = e => {
      if (!meine()) return;
      l.lebt = Date.now();
      if (e.data === '.') return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      eingang = eingang.then(() => kontakte.has(k.id) && post(k, m, Date.now() / 1000, true)).catch(err => console.warn('Direkt', err));
    };
    l.kanal.onclose = () => { if (meine()) trennLeitung(k.id); };
    pc.onconnectionstatechange = () => { if (meine() && ['failed', 'closed'].includes(pc.connectionState)) trennLeitung(k.id); };
    l.uhr = setInterval(() => {
      if (l.kanal.readyState !== 'open') { if (Date.now() - l.seit > 25000) trennLeitung(k.id); return; }
      if (Date.now() - l.lebt > 90000) return trennLeitung(k.id);
      try { l.kanal.send('.'); } catch { trennLeitung(k.id); }
    }, 20000);
    return l;
  }
  const warteKurz = l => Promise.race([l.bereit, new Promise(ok => setTimeout(() => ok(false), 6000))]);
  // Aufbau anstoßen. Jeder Versuch kostet eine Vermittler-Nachricht, deshalb mit wachsendem Abstand.
  async function verbindeDirekt(k) {
    if (steht(k.id)) return true;
    const laeuft = leitungen.get(k.id);
    if (laeuft && Date.now() - laeuft.seit < 20000) return warteKurz(laeuft);
    const v = versuche.get(k.id) || { zuletzt: 0, anzahl: 0 };
    if (!funk.online || Date.now() - v.zuletzt < Math.min(30000 * 2 ** v.anzahl, 1800000)) return false;
    versuche.set(k.id, { zuletzt: Date.now(), anzahl: v.anzahl + 1 });
    const l = neueLeitung(k, hex(zufall(4)));
    try {
      await l.pc.setLocalDescription(await l.pc.createOffer());
      await eisFertig(l.pc);
      if (leitungen.get(k.id) !== l || !await perFunk(k, { t: 'lan', nr: l.nr, sdp: l.pc.localDescription.sdp })) return false;
    } catch { return false; }
    return warteKurz(l);
  }
  async function leitungsAngebot(k, m) {
    const mein = leitungen.get(k.id);
    // Beide gleichzeitig angeboten: das Angebot mit der kleineren Kennung gilt
    if (mein && !steht(k.id) && mein.pc.signalingState !== 'stable' && ich.id < k.id && Date.now() - mein.seit < 20000) return;
    const l = neueLeitung(k, m.nr);
    try {
      await l.pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      await l.pc.setLocalDescription(await l.pc.createAnswer());
      await eisFertig(l.pc);
      if (leitungen.get(k.id) === l) await perFunk(k, { t: 'lan2', nr: l.nr, sdp: l.pc.localDescription.sdp });
    } catch (e) { console.warn('Leitung', e); }
  }
  async function leitungsAntwort(k, m) {
    const l = leitungen.get(k.id);
    if (l && l.nr === m.nr && l.pc.signalingState === 'have-local-offer') await l.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
  }
  const verbindeAlle = () => { for (const k of kontakte.values()) verbindeDirekt(k); };

  /* ---------- Vermittler: empfangen ---------- */
  let quelle = null, lebt = 0, verbunden = false, eingang = Promise.resolve(), funk = null;
  const themen = () => ['syz' + ich.id, ...(ich.einladung ? [ich.einladung.topic] : [])];
  // Ablage: was liegen blieb, während niemand da war
  function lauschen() {
    quelle?.close();
    funk.abonnieren();
    const seit = ich.seit ? ich.seit - 60 : '12h';
    quelle = new EventSource(`${RELAY}/${themen().join(',')}/sse?since=${seit}`);
    lebt = Date.now();
    const da = () => { lebt = Date.now(); };
    quelle.onopen = da;
    quelle.addEventListener('keepalive', da);
    quelle.onmessage = e => {
      da();
      let d; try { d = JSON.parse(e.data); } catch { return; }
      if (d.event && d.event !== 'message') return;
      nimmAn(d.id, d.message, d.time, true);
    };
  }
  const nimmAn = (kennung, text, zeit, abgelegt) => {
    eingang = eingang.then(() => empfange(kennung, text, zeit, abgelegt)).catch(err => console.warn('Empfang', err));
  };
  function funkStart() {
    funk = Funk(BROKER, themen, (thema, text) => nimmAn(text, text, Date.now() / 1000), () => {
      const da = funk.online;
      if (da === verbunden) return;
      verbunden = da; horcher('stand');
      if (da) setTimeout(nachholen, 300);
    });
    funk.start();
  }

  // beide Vermittler liefern dasselbe, und ntfy nach dem Neuverbinden manches doppelt
  const gesehen = new Set();
  async function empfange(kennung, text, zeit, abgelegt) {
    if (gesehen.has(kennung)) return;
    if (gesehen.size > 3000) gesehen.clear();
    gesehen.add(kennung);
    const [von, rest] = String(text || '').split('.');
    if (!rest) return;
    if (von === 'i') await einladungsPost(rest);
    else {
      const k = kontakte.get(von);
      if (!k) return;
      let m; try { m = await auf(k.key, rest); } catch { return; }
      await post(k, m, zeit);
    }
    // nur die Zeit der Ablage merken, sonst würde dort Liegendes übersprungen
    if (abgelegt && zeit > (ich.seit || 0)) { ich.seit = zeit; await schreib('kv', ich, 'ich'); }
  }

  /* ---------- Verbinden per Code ---------- */
  async function einladen() {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = [...zufall(8)].map(b => abc[b % 32]).join('');
    ich.einladung = { ...await ausCode(code), bis: Date.now() + 86400000 };
    await schreib('kv', ich, 'ich');
    lauschen();
    return code.slice(0, 4) + '-' + code.slice(4);
  }
  async function beitreten(eingabe) {
    const code = eingabe.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 8) throw new Error('Der Code hat 8 Zeichen.');
    const e = await ausCode(code);
    if (ich.einladung?.topic === e.topic) throw new Error('Das ist dein eigener Code. Gib ihn der anderen Person.');
    ich.beitritt = { key: e.key, bis: Date.now() + 86400000 };
    await schreib('kv', ich, 'ich');
    for (let i = 0; i < 20 && !funk.online; i++) await new Promise(ok => setTimeout(ok, 500));
    const hallo = 'i.' + await zu(e.key, { t: 'hallo', id: ich.id, name: ich.name, pub: ich.pub });
    const ok = await funk.sende(e.topic, hallo, true) || await veroeffentliche(e.topic, hallo);
    if (!ok) throw new Error('Keine Verbindung. Bitte prüfe das Internet und versuche es noch einmal.');
  }
  async function einladungsPost(text) {
    for (const art of ['einladung', 'beitritt']) {
      const e = ich[art];
      if (!e || e.bis < Date.now()) continue;
      let m; try { m = await auf(e.key, text); } catch { continue; }
      if (!/^[0-9a-f]{32}$/.test(m.id) || m.id === ich.id) return;
      if (art === 'einladung' && m.t !== 'hallo') return;
      if (art === 'beitritt' && m.t !== 'willkommen') return;
      const k = { id: m.id, name: String(m.name).slice(0, 30), key: await gemeinsam(m.pub), seit: Date.now(), aktiv: Date.now() };
      kontakte.set(k.id, k); await schreib('kontakte', k, k.id);
      funk.sende(art === 'einladung' ? e.topic : 'syz' + ich.id, '', true);   // Liegengebliebenes entfernen
      ich[art] = null; await schreib('kv', ich, 'ich');
      if (art === 'einladung') {
        const w = 'i.' + await zu(e.key, { t: 'willkommen', id: ich.id, name: ich.name, pub: ich.pub });
        if (!await funk.sende('syz' + k.id, w, true)) await veroeffentliche('syz' + k.id, w);
      }
      horcher('verbunden', k.id);
      if (ich.bild) await schickeBild(k.id);
      return;
    }
  }

  /* ---------- Nachrichten ---------- */
  const speichere = m => { nachrichten.set(m.id, m); return schreib('msgs', m, m.id); };
  const paket = m => m.art === 'del' ? { t: 'del', id: m.id, ziel: m.ziel }
    : m.art === 'leer' ? { t: 'leeren', id: m.id, bis: m.bis }
    : m.art === 'bild' ? { t: 'bild', id: m.id, nr: m.nr, i: m.i, n: m.n, d: m.d }
    : { t: 'msg', id: m.id, ts: m.ts, text: m.text, datei: m.datei, name: ich.name };
  async function uebertrage(m) {
    const k = kontakte.get(m.kontakt);
    if (!k) return;
    m.zuletzt = Date.now();
    if (!steht(k.id)) await verbindeDirekt(k);
    const leitung = steht(k.id) ? leitungen.get(k.id) : null;
    await anKontakt(k, paket(m));
    if (nachrichten.has(m.id)) { await speichere(m); horcher('msg', m.kontakt); }
    setTimeout(() => nachfassen(k, m.id, leitung), 8000);
  }
  const offenNoch = id => { const n = nachrichten.get(id); return n && n.stand !== 'da' && n.stand !== 'gelesen' ? n : null; };
  // Keine Bestätigung: tote Leitung kappen, noch einmal funken, sonst in die Ablage
  async function nachfassen(k, id, leitung) {
    let n = offenNoch(id);
    if (!n || !kontakte.has(k.id)) return;
    if (leitung && leitungen.get(k.id) === leitung) {
      trennLeitung(k.id); await perFunk(k, paket(n));
      await new Promise(ok => setTimeout(ok, 4000));
      if (!(n = offenNoch(id))) return;
    }
    const jetzt = Date.now();
    if (jetzt - (n.abgelegt || 0) < 11 * 3600000 || jetzt - (n.ablageVersuch || 0) < 600000) return;
    n.ablageVersuch = jetzt;
    if (await perAblage(k, paket(n))) { n.abgelegt = jetzt; if (n.stand === 'wartet') n.stand = 'gesendet'; }
    if (nachrichten.has(id)) { await speichere(n); horcher('msg', n.kontakt); }
  }
  const unterwegs = new Set();
  function sicherSenden(m) {
    if (unterwegs.has(m.id)) return;
    unterwegs.add(m.id);
    uebertrage(m).finally(() => unterwegs.delete(m.id));
  }
  // Unbestätigtes erneut senden
  function offenes(kontakt) {
    const jetzt = Date.now();
    for (const m of nachrichten.values()) {
      if (!m.ich || m.lokal || m.stand === 'da' || m.stand === 'gelesen' || (kontakt && m.kontakt !== kontakt)) continue;
      const alter = jetzt - (m.zuletzt || 0);
      if (alter > (m.stand === 'wartet' ? 60000 : kontakt ? 120000 : 11 * 3600000)) sicherSenden(m);
    }
  }
  // lange Texte teilen, weil ntfy höchstens 4 KB pro Nachricht erlaubt
  function stuecke(text) {
    const t = []; let s = '', n = 0;
    for (const z of text) { const l = enc.encode(JSON.stringify(z)).length - 2; if (n + l > 2400) { t.push(s); s = ''; n = 0; } s += z; n += l; }
    if (s) t.push(s);
    return t;
  }
  const neu = (kontakt, extra) => ({ id: hex(zufall(12)), kontakt, ich: true, ts: Date.now(), stand: 'wartet', ...extra });
  async function sendeText(kontakt, text) {
    for (const s of stuecke(text)) { const m = neu(kontakt, { text: s }); await speichere(m); horcher('msg', kontakt); sicherSenden(m); }
  }
  async function sendeDatei(kontakt, datei) {
    if (datei.size > MAX_DATEI) throw new Error('Höchstens 1 GB pro Datei.');
    const mime = datei.type || (/\.pdf$/i.test(datei.name) ? 'application/pdf' : /\.apk$/i.test(datei.name) ? 'application/vnd.android.package-archive' : 'application/octet-stream');
    const m = neu(kontakt, { text: '', datei: { name: datei.name.slice(-120), size: datei.size, mime }, dstand: 'wartet' });
    // Kopie behalten, bis die Datei drüben ist (Galerie-Zugriff gilt nicht dauerhaft)
    await schreib('blobs', new Blob([await datei.arrayBuffer()], { type: mime }), m.id);
    await speichere(m); horcher('msg', kontakt); sicherSenden(m);
  }
  async function loescheLokal(m) {
    abbrechen(m.id);
    nachrichten.delete(m.id); await weg('msgs', m.id); await weg('blobs', m.id); await req(lager('teile', 'readwrite').delete(bereich(m.id)));
  }
  // Löschen gilt immer für beide Seiten, egal wer die Nachricht geschrieben hat
  async function loesche(id) {
    const m = nachrichten.get(id);
    if (!m) return;
    await schreib('kv', 1, 'del_' + id);
    await loescheLokal(m); horcher('msg', m.kontakt);
    const d = neu(m.kontakt, { art: 'del', ziel: id }); await speichere(d); sicherSenden(d);
  }
  async function leereLokal(k, bis) {
    k.leerBis = Math.max(k.leerBis || 0, bis);
    await schreib('kontakte', k, k.id);
    for (const m of [...nachrichten.values()]) if (m.kontakt === k.id && !m.art && m.ts <= k.leerBis) await loescheLokal(m);
  }
  async function leeren(kontakt) {
    const k = kontakte.get(kontakt);
    if (!k) return;
    const bis = Math.max(Date.now(), ...[...nachrichten.values()].filter(m => m.kontakt === kontakt).map(m => m.ts));
    await leereLokal(k, bis); horcher('msg', kontakt);
    const d = neu(kontakt, { art: 'leer', bis }); await speichere(d); sicherSenden(d);
  }

  /* ---------- Profilfoto ---------- */
  // in Stücken, weil eine Nachricht höchstens 4 KB groß sein darf
  async function schickeBild(kontakt) {
    for (const m of [...nachrichten.values()]) if (m.art === 'bild' && m.kontakt === kontakt) { nachrichten.delete(m.id); await weg('msgs', m.id); }
    const teile = (ich.bild || '').match(/.{1,2400}/g) || [''];
    for (let i = 0; i < teile.length; i++) {
      const m = neu(kontakt, { art: 'bild', nr: ich.bildNr, i, n: teile.length, d: teile[i] });
      await speichere(m); sicherSenden(m);
    }
  }
  async function setzeBild(daten) {
    ich.bild = daten; ich.bildNr = Date.now(); await schreib('kv', ich, 'ich');
    for (const id of kontakte.keys()) await schickeBild(id);
  }
  async function nimmBild(k, m) {
    const nr = +m.nr || 0, n = +m.n || 0, i = +m.i || 0;
    if (nr <= (k.bildNr || 0) || n < 1 || n > 20 || i < 0 || i >= n) return;
    const schluessel = `bild_${k.id}`;
    let s = await lies('kv', schluessel);
    if (!s || s.nr !== nr) { if (s && s.nr > nr) return; s = { nr, teile: {} }; }
    s.teile[i] = String(m.d || '');
    if (Object.keys(s.teile).length < n) return schreib('kv', s, schluessel);
    const daten = Array.from({ length: n }, (_, j) => s.teile[j]).join('');
    k.bild = /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(daten) ? daten : '';
    k.bildNr = nr; await schreib('kontakte', k, k.id); await weg('kv', schluessel);
  }

  /* ---------- Anrufe: Signale und Eintrag im Chat ---------- */
  async function signal(kontakt, obj) { const k = kontakte.get(kontakt); return k ? anKontakt(k, obj) : false; }
  async function eintrag(kontakt, id, ich_, info) {
    if (!kontakte.has(kontakt) || await lies('kv', 'del_' + id)) return;
    const m = { id, kontakt, ich: ich_, ts: Date.now(), stand: 'da', lokal: true, gelesen: true, text: '', info };
    await speichere(m); horcher('msg', kontakt);
  }

  async function gelesen(kontakt) {
    const k = kontakte.get(kontakt);
    const ids = [...nachrichten.values()].filter(m => m.kontakt === kontakt && !m.ich && !m.gelesen && !m.art).slice(0, 80);
    if (!k || !ids.length) return;
    for (const m of ids) { m.gelesen = true; await speichere(m); }
    await anKontakt(k, { t: 'gelesen', ids: ids.map(m => m.id) });
  }
  async function entferne(kontakt) {
    for (const m of [...nachrichten.values()]) if (m.kontakt === kontakt) await loescheLokal(m);
    trennLeitung(kontakt);
    kontakte.delete(kontakt); await weg('kontakte', kontakt);
    horcher('getrennt', kontakt);
  }
  async function trennen(kontakt) {
    const k = kontakte.get(kontakt);
    if (k) await anKontakt(k, { t: 'tschuess' });
    await entferne(kontakt);
  }

  const signale = new Set();   // Anrufsignale kommen auf beiden Wegen, nur einmal verarbeiten
  async function post(k, m, zeit, istDirekt) {
    if (m.t === 'lan') { if (Date.now() / 1000 - zeit < 60) leitungsAngebot(k, m); return; }
    if (m.t === 'lan2') return leitungsAntwort(k, m);
    // Schickt die Gegenseite Nachrichten über den Vermittler, ist unsere Leitung für sie tot
    if (!istDirekt && ['msg', 'del', 'leeren', 'bild'].includes(m.t) && steht(k.id) && Date.now() - leitungen.get(k.id).seit > 15000) trennLeitung(k.id);
    if (['ruf', 'abheben', 'auflegen'].includes(m.t)) {
      const s = m.t + m.rid;
      if (signale.has(s)) return;
      signale.add(s);
    }
    k.aktiv = Math.max(k.aktiv || 0, zeit * 1000); await schreib('kontakte', k, k.id);
    const id = typeof m.id === 'string' && /^[0-9a-f]{24}$/.test(m.id) ? m.id : null;
    const vorhanden = id && nachrichten.get(id);
    if (m.t === 'msg' && id) {
      const geloescht = await lies('kv', 'del_' + id);
      if (!vorhanden && !geloescht && !(+m.ts <= (k.leerBis || 0))) {
        const n = { id, kontakt: k.id, ich: false, ts: Math.min(+m.ts || Date.now(), Date.now()), text: String(m.text || '') };
        if (m.datei) { n.datei = { name: String(m.datei.name).replace(/[\/\\\x00-\x1f]/g, '_'), size: +m.datei.size || 0, mime: String(m.datei.mime) }; n.dstand = 'wartet'; }
        if (m.name && m.name !== k.name) { k.name = String(m.name).slice(0, 30); await schreib('kontakte', k, k.id); }
        await speichere(n);
        horcher('neu', k.id, n);
        if (n.datei) hole(n);
      }
      await anKontakt(k, { t: 'ok', ids: [id] });
    } else if (m.t === 'ok' || m.t === 'gelesen') {
      for (const i of m.ids || []) {
        const n = nachrichten.get(i);
        if (!n?.ich || n.kontakt !== k.id) continue;
        if (n.art) { nachrichten.delete(i); await weg('msgs', i); continue; }
        if (n.stand !== 'gelesen') n.stand = m.t === 'ok' ? 'da' : 'gelesen';
        await speichere(n);
      }
      horcher('msg', k.id);
    } else if (m.t === 'del' && id) {
      const n = nachrichten.get(m.ziel);
      if (n && n.kontakt === k.id && !n.art) await loescheLokal(n);
      await schreib('kv', 1, 'del_' + m.ziel);
      await anKontakt(k, { t: 'ok', ids: [id] });
      horcher('msg', k.id);
    } else if (m.t === 'leeren' && id) {
      await leereLokal(k, Math.min(+m.bis || 0, Date.now() + 86400000));
      await anKontakt(k, { t: 'ok', ids: [id] });
      horcher('msg', k.id);
    } else if (m.t === 'bild' && id) {
      await nimmBild(k, m);
      await anKontakt(k, { t: 'ok', ids: [id] });
      horcher('msg', k.id);
    } else if (['ruf', 'abheben', 'auflegen'].includes(m.t)) {
      horcher('anruf', k.id, { ...m, alter: Date.now() / 1000 - zeit });
    } else if (m.t === 'tschuess') {
      await entferne(k.id); return;
    } else if (m.t === 'will') await liefere(k, m);
    else if (m.t === 'angebot') { if (Date.now() / 1000 - zeit < 90) await nimm(k, m); }
    else if (m.t === 'antwort') await verbinde(m);
    else if (m.t === 'fehlt' && vorhanden && !vorhanden.ich && vorhanden.dstand !== 'da') { vorhanden.dstand = 'fehlt'; await speichere(vorhanden); horcher('msg', k.id); }
    // Lebenszeichen: Gelegenheit, Liegengebliebenes nachzuholen
    offenes(k.id);
    // Die Gegenseite ist erreichbar: Leitung aufbauen
    if (!istDirekt && !steht(k.id) && kontakte.has(k.id)) {
      const v = versuche.get(k.id);
      if (v) v.anzahl = Math.min(v.anzahl, 1);
      setTimeout(() => kontakte.has(k.id) && verbindeDirekt(k), 500);
    }
    for (const n of nachrichten.values()) if (n.kontakt === k.id && !n.ich && n.datei && n.dstand === 'wartet' && Date.now() - (n.versucht || 0) > 60000) hole(n);
  }

  /* ---------- Dateien direkt übertragen ---------- */
  const sendungen = new Map(), empfaenge = new Map(), fortschritt = new Map();
  const ABSTAND = [60, 300, 900, 3600];
  function abbrechen(id) {
    for (const map of [sendungen, empfaenge]) { map.get(id)?.pc.close(); map.delete(id); }
    fortschritt.delete(id);
  }
  const eisFertig = pc => new Promise(ok => {
    if (pc.iceGatheringState === 'complete') return ok();
    pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && ok();
    setTimeout(ok, 4000);
  });
  function waechter(map, id, v) {
    v.zuletzt = Date.now();
    v.uhr = setInterval(() => {
      if (map.get(id) !== v) return clearInterval(v.uhr);
      if (Date.now() - v.zuletzt > 30000 || v.pc.connectionState === 'failed') { clearInterval(v.uhr); abbrechen(id); horcher('lauf', id); }
    }, 3000);
  }
  // Empfänger: beim Absender anfragen
  async function hole(n) {
    const k = kontakte.get(n.kontakt);
    if (!k || empfaenge.has(n.id) || n.dstand !== 'wartet') return;
    n.versucht = Date.now(); n.versuche = (n.versuche || 0) + 1;
    await speichere(n);
    const teile = await req(lager('teile').getAll(bereich(n.id)));
    await anKontakt(k, { t: 'will', id: n.id, ab: teile.reduce((s, b) => s + b.size, 0) });
  }
  // Absender: Verbindung anbieten
  async function liefere(k, m) {
    const n = nachrichten.get(m.id);
    if (!n?.ich || n.kontakt !== k.id || !n.datei) return;
    const blob = await lies('blobs', n.id);
    if (!blob) return anKontakt(k, { t: 'fehlt', id: n.id });
    const alt = sendungen.get(n.id);
    if (alt && (alt.pc.connectionState === 'connected' || Date.now() - alt.start < 20000)) return;
    abbrechen(n.id);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const v = { pc, start: Date.now(), nr: hex(zufall(4)) };
    sendungen.set(n.id, v); waechter(sendungen, n.id, v);
    const kanal = pc.createDataChannel('datei');
    kanal.binaryType = 'arraybuffer';
    kanal.bufferedAmountLowThreshold = 1 << 20;
    kanal.onopen = async () => {
      try {
        for (let o = Math.max(0, +m.ab || 0); o < blob.size; o += 65536) {
          if (sendungen.get(n.id) !== v) return;
          if (kanal.bufferedAmount > 4 << 20) await new Promise(ok => { kanal.onbufferedamountlow = ok; setTimeout(ok, 5000); });
          const stueck = await blob.slice(o, o + 65536).arrayBuffer();
          kanal.send(stueck);
          if (kanal.bufferedAmount < 4 << 20) v.zuletzt = Date.now();
          fortschritt.set(n.id, Math.min(1, (o + 65536) / blob.size)); horcher('lauf', n.id);
        }
        kanal.send('ende');
      } catch { abbrechen(n.id); horcher('lauf', n.id); }
    };
    kanal.onmessage = async e => {
      if (e.data !== 'ok') return;
      n.dstand = 'da'; await speichere(n);
      abbrechen(n.id); horcher('msg', n.kontakt);
    };
    await pc.setLocalDescription(await pc.createOffer());
    await eisFertig(pc);
    if (sendungen.get(n.id) === v) await anKontakt(k, { t: 'angebot', id: n.id, nr: v.nr, sdp: pc.localDescription.sdp });
  }
  async function verbinde(m) {
    const v = sendungen.get(m.id);
    if (v && v.nr === m.nr && v.pc.signalingState === 'have-local-offer') await v.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
  }
  // Empfänger: Angebot annehmen und Stücke speichern
  async function nimm(k, m) {
    const n = nachrichten.get(m.id);
    if (!n || n.ich || n.kontakt !== k.id || !n.datei || n.dstand !== 'wartet') return;
    abbrechen(n.id);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const v = { pc };
    empfaenge.set(n.id, v); waechter(empfaenge, n.id, v);
    pc.ondatachannel = e => {
      const kanal = e.channel; kanal.binaryType = 'arraybuffer';
      let fest = 0, nr = 0, puffer = [], groesse = 0;
      // zuerst die schon gespeicherten Teile zählen; der Empfänger muss aber sofort zuhören,
      // sonst gehen bei kleinen Dateien die ersten Daten verloren
      let kette = req(lager('teile').getAll(bereich(n.id))).then(schon => { fest = schon.reduce((s, b) => s + b.size, 0); nr = schon.length; });
      const sichern = async () => {
        if (!puffer.length) return;
        const b = new Blob(puffer); puffer = []; fest += groesse; groesse = 0;
        await schreib('teile', b, [n.id, nr++]);
      };
      const bearbeite = async data => {
        if (empfaenge.get(n.id) !== v) return;
        v.zuletzt = Date.now();
        if (data !== 'ende') {
          puffer.push(data); groesse += data.byteLength;
          if (fest + groesse > n.datei.size) throw new Error('zu groß');
          if (groesse >= 4 << 20) await sichern();
          fortschritt.set(n.id, (fest + groesse) / (n.datei.size || 1)); horcher('lauf', n.id);
          return;
        }
        await sichern();
        const alle = new Blob(await req(lager('teile').getAll(bereich(n.id))), { type: n.datei.mime });
        if (alle.size !== n.datei.size) throw new Error('unvollständig');
        await schreib('blobs', alle, n.id);
        await req(lager('teile', 'readwrite').delete(bereich(n.id)));
        n.dstand = 'da'; await speichere(n);
        kanal.send('ok'); fortschritt.delete(n.id); horcher('msg', n.kontakt);
        setTimeout(() => { if (empfaenge.get(n.id) === v) abbrechen(n.id); }, 3000);
      };
      kanal.onmessage = ev => { kette = kette.then(() => bearbeite(ev.data)).catch(err => { console.warn(err); abbrechen(n.id); horcher('lauf', n.id); }); };
    };
    await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await eisFertig(pc);
    await anKontakt(k, { t: 'antwort', id: n.id, nr: m.nr, sdp: pc.localDescription.sdp });
  }

  /* ---------- Start und Pflege ---------- */
  // Verbindungen erneuern, wenn sie still geworden sind
  function wecken() {
    if (!ich) return;
    funk.wecken();
    if (Date.now() - lebt > 50000) lauschen();
  }
  function nachholen() {
    verbindeAlle();
    offenes();
    for (const n of nachrichten.values()) if (!n.ich && n.datei && n.dstand === 'wartet' && Date.now() - (n.versucht || 0) > 60000) hole(n);
  }
  function takt() {
    funk.wecken();
    if (Date.now() - lebt > 100000) lauschen();
    offenes();
    for (const n of nachrichten.values()) {
      if (n.ich || !n.datei || n.dstand !== 'wartet') continue;
      const s = ABSTAND[Math.min((n.versuche || 1) - 1, ABSTAND.length - 1)];
      if (Date.now() - (n.versucht || 0) > s * 1000) hole(n);
    }
  }
  async function start(h) {
    horcher = h;
    await oeffneDb();
    ich = await lies('kv', 'ich');
    for (const k of await req(lager('kontakte').getAll())) kontakte.set(k.id, k);
    for (const m of await req(lager('msgs').getAll())) nachrichten.set(m.id, m);
    if (ich) los();
    return !!ich;
  }
  function los() {
    funkStart(); lauschen(); setInterval(takt, 20000); setTimeout(nachholen, 1500);
    window.addEventListener('online', () => {   // neues Netz: alte Leitungen sind wertlos
      for (const id of [...leitungen.keys()]) trennLeitung(id);
      versuche.clear(); funk.start(); lauschen(); setTimeout(verbindeAlle, 1500);
    });
    navigator.storage?.persist?.();
  }
  async function anlegen(name) {
    const paar = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    ich = { id: hex(zufall(16)), name: name.slice(0, 30), priv: await crypto.subtle.exportKey('jwk', paar.privateKey),
      pub: b64(new Uint8Array(await crypto.subtle.exportKey('raw', paar.publicKey))) };
    await schreib('kv', ich, 'ich');
    los();
  }
  return {
    wecken, relay: RELAY, get id() { return ich?.id || ''; },
    leeren, setzeBild, signal, eintrag, eisFertig, ICE, neueId: () => hex(zufall(12)),
    get bild() { return ich?.bild || ''; },
    start, anlegen, einladen, beitreten, sendeText, sendeDatei, loesche, gelesen, trennen, nachholen,
    umbenennen: async name => { ich.name = name.slice(0, 30); await schreib('kv', ich, 'ich'); },
    datei: id => lies('blobs', id),
    erneut: id => { const n = nachrichten.get(id); if (n) { n.versucht = 0; hole(n); } },
    kontakte, nachrichten, fortschritt,
    get name() { return ich?.name || ''; }, get online() { return verbunden; }, get problem() { return ''; }, direktMit: steht,
  };
})();
