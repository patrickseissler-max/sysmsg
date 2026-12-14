'use strict';
/* Sprach- und Videoanrufe: Ton und Bild laufen direkt zwischen den Geräten (WebRTC). */
let ruf = null;                 // der eine laufende Anruf
let rechteAntwort = null;
window.rechte = ok => { rechteAntwort?.(ok); rechteAntwort = null; };   // Antwort der Android-App

const dauer = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

/* ---------- Klingelton ---------- */
let tonUhr = null, tonKontext = null;
function piep(frequenz, ab = 0, lang = 0.8) {
  tonKontext ||= new AudioContext();
  tonKontext.resume();
  const t = tonKontext.currentTime + ab, o = tonKontext.createOscillator(), g = tonKontext.createGain();
  o.frequency.value = frequenz;
  g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + lang);
  o.connect(g).connect(tonKontext.destination);
  o.start(t); o.stop(t + lang);
}
// PC: eigene kleine Melodie für eingehende Anrufe, Freizeichen beim Anrufen
function klingeln(eingehend, name, video, bild) {
  if (eingehend && android) return android.klingeln(name, video, bild || '');
  const spiele = eingehend
    ? () => [659, 784, 988, 784, 659, 784, 988, 1319].forEach((f, i) => piep(f, i * 0.16, 0.22))
    : () => piep(425, 0, 1);
  spiele(); tonUhr = setInterval(spiele, eingehend ? 2400 : 4000);
}
function ruhe() { clearInterval(tonUhr); tonKontext?.close(); tonKontext = null; android?.klingelnAus(); }

/* ---------- Geräte ---------- */
async function medien(video) {
  if (android) {
    const ok = await new Promise(r => { rechteAntwort = r; android.rechte(video); });
    if (!ok) throw new Error('Bitte Mikrofon und Kamera erlauben');
  }
  const ton = { echoCancellation: true, noiseSuppression: true };
  try { return await navigator.mediaDevices.getUserMedia({ audio: ton, video: video ? { facingMode: 'user', width: { ideal: 1280 } } : false }); }
  catch (e) {
    if (!video) throw new Error('Mikrofon nicht verfügbar');
    try { return await navigator.mediaDevices.getUserMedia({ audio: ton }); }   // PC ohne Kamera
    catch { throw new Error('Mikrofon nicht verfügbar'); }
  }
}

/* ---------- Ablauf ---------- */
function zeige(status) {
  const k = Netz.kontakte.get(ruf.id);
  const a = $('#anruf');
  a.hidden = false;
  a.classList.toggle('bild', ruf.video);
  a.classList.toggle('laeuft', !!ruf.seit);
  $('#a-bild').replaceChildren(avatar(k.name, k.bild));
  $('#a-name').textContent = k.name;
  if (status) $('#a-status').textContent = status;
  const klingelt = ruf.eingehend && !ruf.angenommen;
  $('#a-an').hidden = !klingelt;
  $('#a-stumm').hidden = klingelt;
  $('#a-kamera').hidden = klingelt || !ruf.video;
  $('#a-wechsel').hidden = klingelt || !ruf.video || !touch;
  $('#a-laut').hidden = klingelt || !android;
  $('#a-selbst').hidden = !ruf.video || klingelt;
}
function verbindung() {
  const pc = new RTCPeerConnection({ iceServers: Netz.ICE });
  const r = ruf;
  for (const t of r.strom.getTracks()) pc.addTrack(t, r.strom);
  // bei Videoanruf ohne eigene Kamera trotzdem das Bild der Gegenseite empfangen
  if (r.video && !r.strom.getVideoTracks().length && !r.eingehend) pc.addTransceiver('video', { direction: 'recvonly' });
  pc.ontrack = e => { const v = $('#a-fern'); v.srcObject = e.streams[0] || new MediaStream([e.track]); v.play().catch(() => {}); };
  pc.onconnectionstatechange = () => {
    if (ruf !== r) return;
    if (pc.connectionState === 'connected' && !r.seit) {
      r.seit = Date.now(); clearTimeout(r.frist);
      zeige('0:00');
      r.uhr = setInterval(() => $('#a-status').textContent = dauer(Math.round((Date.now() - r.seit) / 1000)), 1000);
    }
    if (pc.connectionState === 'failed') { melde('Keine direkte Verbindung möglich (anderes Netz oder WLAN versuchen)'); beende(true); }
    if (pc.connectionState === 'disconnected') setTimeout(() => { if (ruf === r && pc.connectionState === 'disconnected') beende(true); }, 12000);
  };
  return pc;
}
function neuerRuf(werte) {
  ruf = werte;
  document.activeElement?.blur();
  $('#dlg').close();
  $('#a-stumm').classList.remove('aktiv'); $('#a-kamera').classList.remove('aktiv'); $('#a-laut').classList.toggle('aktiv', werte.video);
}
async function anrufen(video) {
  if (ruf || !offen) return;
  const r = { id: offen, rid: Netz.neueId(), video, eingehend: false };
  neuerRuf(r); zeige('Wird aufgebaut …');
  try {
    r.strom = await medien(video);
    if (ruf !== r) return r.strom.getTracks().forEach(t => t.stop());
    $('#a-selbst').srcObject = r.strom;
    android?.anruf(true, video);
    r.pc = verbindung();
    await r.pc.setLocalDescription(await r.pc.createOffer());
    await Netz.eisFertig(r.pc);
    if (ruf !== r) return;
    if (!await Netz.signal(r.id, { t: 'ruf', rid: r.rid, video, sdp: r.pc.localDescription.sdp })) throw new Error('Keine Verbindung zum Internet');
    if (ruf !== r) return;
    zeige('Klingelt …'); klingeln(false);
    r.frist = setTimeout(() => { if (ruf === r) { melde('Keine Antwort'); beende(true); } }, 45000);
  } catch (e) { if (ruf === r) { melde(e.message || 'Anruf nicht möglich'); beende(false); } }
}
async function annehmen() {
  const r = ruf;
  if (!r?.eingehend || r.angenommen) return;
  r.angenommen = true; ruhe(); clearTimeout(r.frist); zeige('Verbinde …');
  try {
    r.strom = await medien(r.video);
    if (ruf !== r) return r.strom.getTracks().forEach(t => t.stop());
    $('#a-selbst').srcObject = r.strom;
    android?.anruf(true, r.video);
    r.pc = verbindung();
    await r.pc.setRemoteDescription({ type: 'offer', sdp: r.angebot });
    await r.pc.setLocalDescription(await r.pc.createAnswer());
    await Netz.eisFertig(r.pc);
    if (ruf !== r) return;
    await Netz.signal(r.id, { t: 'abheben', rid: r.rid, sdp: r.pc.localDescription.sdp });
    r.frist = setTimeout(() => { if (ruf === r) { melde('Keine direkte Verbindung möglich'); beende(true); } }, 30000);
  } catch (e) { if (ruf === r) { melde(e.message || 'Anruf nicht möglich'); beende(true); } }
}
function beende(melden) {
  const r = ruf;
  if (!r) return;
  ruf = null;
  ruhe(); clearTimeout(r.frist); clearInterval(r.uhr);
  r.strom?.getTracks().forEach(t => t.stop());
  r.pc?.close();
  $('#a-fern').srcObject = null; $('#a-selbst').srcObject = null;
  $('#anruf').hidden = true;
  document.title = 'SyZMsg';
  android?.anruf(false, r.video);
  if (melden) Netz.signal(r.id, { t: 'auflegen', rid: r.rid });
  const art = r.video ? '🎥 Videoanruf' : '📞 Anruf';
  const info = r.seit ? `${art} · ${dauer(Math.round((Date.now() - r.seit) / 1000))}`
    : r.eingehend && !r.angenommen ? `${art} verpasst` : `${art} nicht verbunden`;
  Netz.eintrag(r.id, r.rid, !r.eingehend, info);
}
async function anrufSignal(id, m) {
  if (!/^[0-9a-f]{24}$/.test(m.rid)) return;
  if (m.t === 'ruf') {
    if (m.alter > 60) return Netz.eintrag(id, m.rid, false, (m.video ? '🎥 Videoanruf' : '📞 Anruf') + ' verpasst');
    if (ruf) { if (ruf.rid !== m.rid) Netz.signal(id, { t: 'auflegen', rid: m.rid, besetzt: true }); return; }
    const r = { id, rid: m.rid, video: !!m.video, eingehend: true, angebot: String(m.sdp) };
    neuerRuf(r); zeige(r.video ? 'Videoanruf …' : 'Anruf …');
    const name = Netz.kontakte.get(id).name;
    document.title = '📞 ' + name;       // holt am PC das Fenster nach vorne
    klingeln(true, name, r.video, Netz.kontakte.get(id).bild);
    if (!android && !sichtbar() && window.Notification) new Notification(name, { body: r.video ? 'Videoanruf' : 'Anruf', icon: Netz.kontakte.get(id).bild || 'icon.png', requireInteraction: true });
    r.frist = setTimeout(() => { if (ruf === r) beende(false); }, 50000);
  } else if (ruf && ruf.rid === m.rid && ruf.id === id) {
    if (m.t === 'auflegen') { if (m.besetzt) melde('Besetzt'); beende(false); }
    else if (m.t === 'abheben' && !ruf.eingehend && ruf.pc?.signalingState === 'have-local-offer') {
      ruhe(); clearTimeout(ruf.frist); zeige('Verbinde …');
      const r = ruf;
      await r.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
      if (!r.seit) r.frist = setTimeout(() => { if (ruf === r && !r.seit) { melde('Keine direkte Verbindung möglich'); beende(true); } }, 30000);
    }
  }
}

/* ---------- Knöpfe ---------- */
$('#b-anruf').onclick = () => anrufen(false);
$('#b-video').onclick = () => anrufen(true);
$('#a-an').onclick = annehmen;
$('#a-aus').onclick = () => beende(true);
const schalte = (knopf, spuren) => { if (!spuren?.length) return; const an = !spuren[0].enabled; spuren.forEach(t => t.enabled = an); knopf.classList.toggle('aktiv', !an); };
$('#a-stumm').onclick = e => schalte(e.currentTarget, ruf?.strom?.getAudioTracks());
$('#a-kamera').onclick = e => schalte(e.currentTarget, ruf?.strom?.getVideoTracks());
$('#a-laut').onclick = e => android.lautsprecher(e.currentTarget.classList.toggle('aktiv'));
$('#a-wechsel').onclick = async () => {
  const r = ruf, alt = r?.strom?.getVideoTracks()[0];
  if (!alt) return;
  const seite = alt.getSettings().facingMode === 'environment' ? 'user' : 'environment';
  alt.stop();
  try {
    const neu = (await navigator.mediaDevices.getUserMedia({ video: { facingMode: seite } })).getVideoTracks()[0];
    if (ruf !== r) return neu.stop();
    await r.pc.getSenders().find(s => s.track === alt)?.replaceTrack(neu);
    r.strom.removeTrack(alt); r.strom.addTrack(neu);
    $('#a-selbst').srcObject = r.strom;
  } catch { melde('Kamera kann nicht gewechselt werden'); }
};
