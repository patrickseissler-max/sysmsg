'use strict';
const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const android = window.Android || null;
const touch = matchMedia('(pointer: coarse)').matches;
const merke = {
  get: k => { try { return localStorage.getItem('syz_' + k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem('syz_' + k) : localStorage.setItem('syz_' + k, v); } catch {} }
};
let offen = null;
function melde(t) {
  const m = $('#meldung'); m.textContent = t; m.hidden = false;
  clearTimeout(melde.t); melde.t = setTimeout(() => m.hidden = true, 3500);
}
const sichtbar = () => android ? android.sichtbar() : !document.hidden && document.hasFocus();
const uhr = ts => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const groesse = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB';
const vorschau = m => !m ? 'Noch keine Nachrichten' : m.info ? m.info : m.datei
  ? (m.datei.mime.startsWith('image/') ? '🖼️ Foto' : m.datei.mime.startsWith('video/') ? '🎥 Video' : '📎 ' + m.datei.name) : m.text;
const chatMit = id => [...Netz.nachrichten.values()].filter(m => m.kontakt === id && !m.art).sort((a, b) => a.ts - b.ts);

/* ---------- Ereignisse aus dem Netz ---------- */
function ereignis(art, id, m) {
  if (art === 'anruf') return anrufSignal(id, m);
  if (art === 'lauf') { const p = document.querySelector(`progress[data-id="${id}"]`); if (p && Netz.fortschritt.has(id)) p.value = Netz.fortschritt.get(id); else if (p || Netz.fortschritt.has(id)) zeigeVerlauf(); return; }
  if (art === 'verbunden') { $('#dlg').close(); melde('Verbunden mit ' + Netz.kontakte.get(id).name); oeffnen(id); }
  if (art === 'getrennt' && ruf?.id === id) beende(false);
  if (art === 'getrennt' && offen === id) { schliessen(); melde('Die Verbindung wurde getrennt'); }
  if (art === 'neu') benachrichtige(id, m);
  if (id === offen) zeigeVerlauf();
  zeigeKontakte();
  if (offen && sichtbar()) Netz.gelesen(offen);
}
function benachrichtige(id, m) {
  if (sichtbar()) return;
  const name = Netz.kontakte.get(id)?.name || 'SyZMsg';
  if (android) android.benachrichtige(name, vorschau(m).slice(0, 120));
  else if (window.Notification) { const n = new Notification(name, { body: vorschau(m).slice(0, 120), icon: 'icon.png' }); n.onclick = () => { window.focus(); oeffnen(id); }; }
}
function zurueck() { // für die Zurück-Taste
  if (ruf) return false;
  const d = document.querySelector('dialog[open]');
  if (d) { d.close(); return true; }
  if (offen) { schliessen(); return true; }
  return false;
}
window.wecken = id => Netz.wecken(id);
// der Android-Dienst hört selbst mit und braucht dafür Adresse und Namen
function meldeDienst() {
  if (!android?.anmelden || !Netz.id) return;
  const namen = {};
  for (const k of Netz.kontakte.values()) namen[k.id] = { name: k.name, bild: k.bild || '' };
  android.anmelden(Netz.relay, 'syz' + Netz.id, JSON.stringify(namen));
}
/* ---------- Von anderen Apps geteilt (Android „Teilen“-Menü) ---------- */
let teilt = false;
window.geteilt = async () => {
  if (!android?.geteilt || !Netz.id || teilt) return;
  const roh = android.geteilt(); if (!roh) return;
  const g = JSON.parse(roh), anzahl = (g.dateien || []).length;
  if (!Netz.kontakte.size) { melde('Erst mit jemandem verbinden, dann kannst du teilen'); return; }
  teilt = true;
  const was = g.text && !anzahl ? 'Text' : anzahl === 1 ? g.dateien[0].name : anzahl + ' Dateien';
  const knoepfe = [...Netz.kontakte.values()].map(k => {
    const b = el('button', 'kontakt'); const mitte = el('span', 'mitte'); mitte.append(el('b', '', k.name));
    b.append(avatar(k.name, k.bild), mitte);
    b.onclick = async () => {
      $('#dlg').close(); oeffnen(k.id); melde('Wird gesendet …');
      try {
        if (g.text && !anzahl) await Netz.sendeText(k.id, g.text);
        const dateien = [];
        for (const d of g.dateien || []) {
          const r = await fetch('/__teilen/' + d.k); if (!r.ok) throw new Error('nicht lesbar');
          dateien.push(new File([await r.blob()], d.name, { type: d.mime }));
        }
        await sendeDateien(dateien, k.id);
      } catch (e) { melde('Teilen fehlgeschlagen: ' + (e.message || e)); }
    };
    return b;
  });
  const d = $('#dlg');
  dialog('Senden an …', el('p', '', was), ...knoepfe);
  d.addEventListener('close', () => { teilt = false; }, { once: true });
};
function aktiv() { Netz.wecken(); Netz.nachholen(); if (offen) Netz.gelesen(offen); }
window.addEventListener('focus', aktiv);
document.addEventListener('visibilitychange', () => { if (!document.hidden) aktiv(); });

/* ---------- Anzeige ---------- */
function avatar(name, bild) {
  if (bild) { const i = el('img', 'av'); i.src = bild; i.alt = ''; return i; }
  const a = el('span', 'av', (Array.from(name)[0] || '?').toUpperCase());
  let h = 0; for (const c of name) h = (h * 31 + c.codePointAt(0)) % 360;
  a.style.background = `hsl(${h} 65% 65%)`;
  return a;
}
function zeigeKontakte() {
  meldeDienst();
  const liste = [...Netz.kontakte.values()].map(k => {
    const c = chatMit(k.id);
    return { k, letzte: c.at(-1), neu: c.filter(m => !m.ich && !m.gelesen).length };
  }).sort((a, b) => (b.letzte?.ts || b.k.seit) - (a.letzte?.ts || a.k.seit));
  const box = $('#kontakte'); box.textContent = '';
  if (!liste.length) box.append(el('p', 'hinweis', 'Noch niemand verbunden. Tippe unten auf „Verbinden“.'));
  for (const { k, letzte, neu } of liste) {
    const b = el('button', 'kontakt' + (k.id === offen ? ' an' : ''));
    const mitte = el('span', 'mitte'); mitte.append(el('b', '', k.name), el('small', '', vorschau(letzte)));
    b.append(avatar(k.name, k.bild), mitte);
    if (neu) b.append(el('span', 'zahl', neu));
    b.onclick = () => oeffnen(k.id);
    box.append(b);
  }
  const banner = Netz.problem || (Netz.online ? '' : 'Keine Verbindung – wird erneut versucht …');
  $('#banner').textContent = banner; $('#banner').hidden = !banner;
  kopf();
}
function kopf() {
  const k = Netz.kontakte.get(offen); if (!k) return;
  $('#c-name').textContent = k.name;
  $('#c-bild').replaceChildren(avatar(k.name, k.bild));
  $('#c-status').textContent = Netz.direktMit(k.id) ? '⚡ direkt verbunden' : !Netz.online ? 'keine Verbindung …'
    : 'zuletzt aktiv ' + new Date(k.aktiv).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/* ---------- Dateien öffnen und speichern ---------- */
const adressen = new Map();
async function adresse(id) {
  if (!adressen.has(id)) { const b = await Netz.datei(id); if (!b) return null; adressen.set(id, URL.createObjectURL(b)); }
  return adressen.get(id);
}
async function speichern(m) {
  const blob = await Netz.datei(m.id);
  if (!blob) return melde('Die Datei ist nicht mehr da');
  if (!android) {
    const a = el('a'); a.href = await adresse(m.id); a.download = m.datei.name; document.body.append(a); a.click(); a.remove();
    return;
  }
  // Android: stückweise an die App übergeben, die speichert in "Downloads" und öffnet
  const nr = android.dateiStart(m.datei.name, m.datei.mime);
  if (!nr) return melde('Speichern nicht möglich');
  melde('Wird gespeichert …');
  for (let o = 0; o < blob.size; o += 393216) {
    const url = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob.slice(o, o + 393216)); });
    if (!android.dateiTeil(nr, url.slice(url.indexOf(',') + 1))) return melde('Speichern fehlgeschlagen (Speicher voll?)');
  }
  android.dateiFertig(nr);
}

function textMitLinks(ziel, text) {
  for (const [i, t] of text.split(/(https?:\/\/[^\s<>"]+)/g).entries()) {
    if (i % 2) { const a = el('a', 'link', t); a.href = t; a.target = '_blank'; a.rel = 'noopener noreferrer'; ziel.append(a); }
    else ziel.append(t);
  }
}
function anhang(m) {
  const d = m.datei, box = el('div');
  const da = m.ich || m.dstand === 'da';
  const bild = /^image\/(jpeg|png|gif|webp|avif)$/.test(d.mime), video = d.mime.startsWith('video/');
  if (da && bild) { const i = el('img'); i.alt = d.name; i.onclick = () => gross(m); i.onload = () => { if (unten) nachUnten(); }; adresse(m.id).then(u => u ? i.src = u : 0); box.append(i); }
  else if (da && video) {
    const v = el('video'); v.controls = true; v.preload = 'metadata'; v.playsInline = true; adresse(m.id).then(u => u ? v.src = u + '#t=0.1' : 0);
    const s = el('button', '', '⬇ Video speichern'); s.onclick = () => speichern(m); box.append(v, s);
  } else {
    const a = el('div', 'datei'); const t = el('span');
    t.append(el('b', '', d.name), el('small', '', groesse(d.size) + (da ? ' · tippen zum Speichern' : '')));
    a.append(el('i', '', /\.apk$/i.test(d.name) ? '🤖' : d.mime === 'application/pdf' ? '📕' : bild ? '🖼️' : video ? '🎥' : '📄'), t);
    if (da) a.onclick = () => speichern(m);
    box.append(a);
  }
  if (Netz.fortschritt.has(m.id)) { const p = el('progress'); p.dataset.id = m.id; p.max = 1; p.value = Netz.fortschritt.get(m.id); box.append(p); }
  else if (m.dstand === 'fehlt') box.append(el('div', 'status', 'Der Absender hat die Datei nicht mehr.'));
  else if (m.dstand === 'wartet') {
    const s = el('div', 'status', m.ich ? '⏳ Datei wartet, bis die andere Seite online ist ' : '⏳ Wartet, bis der Absender online ist ');
    if (!m.ich) { const n = el('button', '', 'Jetzt versuchen'); n.onclick = () => { Netz.erneut(m.id); melde('Anfrage gesendet'); }; s.append(n); }
    box.append(s);
  }
  return box;
}
function blase(m) {
  const d = el('div', 'msg' + (m.ich ? ' ich' : ''));
  if (m.datei) d.append(anhang(m));
  if (m.info) d.append(el('div', 't', m.info));
  if (m.text) { const t = el('div', 't'); textMitLinks(t, m.text); d.append(t); }
  const f = el('div', 'fuss');
  const x = el('button', '', '✕'); x.title = 'Löschen';
  x.onclick = async () => { if (await frage('Nachricht bei euch beiden löschen?', 'Löschen')) Netz.loesche(m.id); };
  f.append(x, el('span', '', uhr(m.ts)));
  if (m.ich && !m.lokal) { const h = el('span', m.stand === 'gelesen' ? 'gelesen' : '', { wartet: '🕓', gesendet: '✓', da: '✓✓', gelesen: '✓✓' }[m.stand]); f.append(h); }
  d.append(f);
  return d;
}
let unten = true;
const nachUnten = () => { const v = $('#verlauf'); v.scrollTop = v.scrollHeight; };
$('#verlauf').onscroll = e => { const v = e.target; unten = v.scrollHeight - v.scrollTop - v.clientHeight < 60; };
// vorhandene Blasen bleiben stehen, damit laufende Videos nicht neu starten
const blasen = new Map();
function zeigeVerlauf() {
  if (!offen) return;
  const soll = []; let tag = '';
  for (const m of chatMit(offen)) {
    const t = new Date(m.ts).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    const s = [m.stand, m.dstand, Netz.fortschritt.has(m.id)].join();
    let b = blasen.get(m.id);
    if (!b || b.s !== s) { b = { s, n: blase(m) }; blasen.set(m.id, b); }
    if (t !== tag) { tag = t; if (!blasen.has(t)) blasen.set(t, { n: el('div', 'tag', t) }); soll.push(blasen.get(t).n); }
    soll.push(b.n);
  }
  const v = $('#verlauf'), behalten = new Set(soll);
  for (const n of [...v.children]) if (!behalten.has(n)) n.remove();
  soll.forEach((n, i) => { if (v.children[i] !== n) v.insertBefore(n, v.children[i] || null); });
  if (unten) nachUnten();
}
function oeffnen(id) {
  offen = id; unten = true; blasen.clear(); $('#verlauf').textContent = '';
  $('#app').classList.add('offen'); $('#leer').hidden = true; $('#chatinhalt').hidden = false; $('#anhang').hidden = true;
  $('#text').value = merke.get('entwurf' + id) || ''; hoehe();
  zeigeVerlauf(); zeigeKontakte(); if (sichtbar()) Netz.gelesen(id);
  if (!touch) $('#text').focus();
}
function schliessen() {
  offen = null; $('#app').classList.remove('offen'); $('#leer').hidden = false; $('#chatinhalt').hidden = true;
  zeigeKontakte();
}
$('#b-zurueck').onclick = schliessen;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && offen && !document.querySelector('dialog[open]')) schliessen(); });

/* ---------- Senden ---------- */
const hoehe = () => { const t = $('#text'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
$('#text').oninput = () => { merke.set('entwurf' + offen, $('#text').value || null); hoehe(); };
$('#text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !touch && !e.isComposing) { e.preventDefault(); $('#eingabe').requestSubmit(); } };
$('#eingabe').onsubmit = async e => {
  e.preventDefault();
  const t = $('#text'), text = t.value.trim(); if (!text || !offen) return;
  t.value = ''; merke.set('entwurf' + offen, null); hoehe(); t.focus(); unten = true;
  await Netz.sendeText(offen, text);
};
async function sendeDateien(dateien, an = offen) {
  if (!an) return;
  for (const d of dateien) {
    unten = true;
    try { await Netz.sendeDatei(an, d); } catch (e) { melde(d.name + ': ' + (e.message || 'Datei kann nicht gelesen werden')); }
  }
}
$('#b-anhang').onclick = () => $('#anhang').hidden = !$('#anhang').hidden;
let ziel = null;
$('#anhang').onclick = e => {
  const w = e.target.closest('button')?.dataset.w; if (!w) return;
  $('#anhang').hidden = true; ziel = offen;
  // Am PC gibt es keine Kamera-App, deshalb eigene Kamera
  if (!touch && (w === 'foto' || w === 'video')) kamera(w); else $('#f-' + w).click();
};
for (const i of document.querySelectorAll('input[type=file]')) i.onchange = () => { sendeDateien([...i.files], ziel || offen); i.value = ''; };
const chat = $('#chat');
chat.ondragover = e => { e.preventDefault(); if (offen) chat.classList.add('zieh'); };
chat.ondragleave = e => { if (!chat.contains(e.relatedTarget)) chat.classList.remove('zieh'); };
chat.ondrop = e => { e.preventDefault(); chat.classList.remove('zieh'); sendeDateien([...e.dataTransfer.files]); };
document.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length && offen) { e.preventDefault(); sendeDateien(f); } });
/* ---------- Kamera am PC ---------- */
async function kamera(art) {
  const dlg = $('#kamera'), video = $('#k-bild'), los = $('#k-los'), an = offen;
  let strom, rec = null, teile = [], verwerfen = false;
  try { strom = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: art === 'video' }); }
  catch { melde('Kamera nicht verfügbar oder nicht erlaubt'); return; }
  video.srcObject = strom;
  const name = end => `${art === 'foto' ? 'Foto' : 'Video'}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${end}`;
  const ende = () => { strom.getTracks().forEach(t => t.stop()); video.srcObject = null; dlg.onclose = null; if (dlg.open) dlg.close(); };
  const sende = datei => sendeDateien([datei], an);
  los.textContent = art === 'foto' ? '📷 Aufnehmen und senden' : '⏺ Aufnahme starten';
  los.onclick = () => {
    if (art === 'foto') {
      if (!video.videoWidth) return;
      const c = el('canvas'); c.width = video.videoWidth; c.height = video.videoHeight; c.getContext('2d').drawImage(video, 0, 0);
      c.toBlob(b => { ende(); sende(new File([b], name('jpg'), { type: 'image/jpeg' })); }, 'image/jpeg', 0.92);
    } else if (!rec) {
      const typ = ['video/mp4;codecs=avc1,mp4a', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
      rec = new MediaRecorder(strom, typ ? { mimeType: typ } : {});
      rec.ondataavailable = e => teile.push(e.data);
      rec.onstop = () => {
        const mime = rec.mimeType.split(';')[0];
        ende(); if (!verwerfen) sende(new File(teile, name(mime.includes('mp4') ? 'mp4' : 'webm'), { type: mime }));
      };
      rec.start(1000); los.textContent = '⏹ Stopp und senden';
    } else if (rec.state === 'recording') rec.stop();
  };
  const abbrechen = () => { verwerfen = true; if (rec && rec.state === 'recording') rec.stop(); else ende(); };
  $('#k-ab').onclick = abbrechen;
  dlg.onclose = abbrechen;
  dlg.showModal();
}

/* ---------- Bild groß ---------- */
async function gross(m) {
  const i = el('img'); i.src = await adresse(m.id); i.alt = m.datei.name;
  $('#g-inhalt').replaceChildren(i);
  $('#g-laden').onclick = () => speichern(m);
  $('#gross').showModal();
}
$('#g-zu').onclick = () => $('#gross').close();

/* ---------- Dialoge ---------- */
function dialog(titel, ...inhalt) {
  const d = $('#dlg'), s = el('div', 'stapel');
  const zu = el('button', '', 'Schließen'); zu.onclick = () => d.close();
  s.append(el('h2', '', titel), ...inhalt, zu);
  d.replaceChildren(s); if (!d.open) d.showModal();
}
function knopf(text, cls, fn) { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; }
function frage(text, ja) {
  return new Promise(ok => {
    const d = $('#dlg');
    const r = el('div', 'reihe');
    r.append(knopf('Abbrechen', '', () => d.close()), knopf(ja, 'haupt', () => { ok(true); d.close(); }));
    d.replaceChildren(el('p', '', text), r);
    d.addEventListener('close', () => ok(false), { once: true });
    d.showModal();
  });
}
async function kopieren(t) { try { await navigator.clipboard.writeText(t); melde('Kopiert'); } catch { melde('Bitte den Code abtippen'); } }
async function codeZeigen() {
  const warte = el('p', '', 'Code wird erzeugt …'); dialog('Dein Einladungscode', warte);
  const code = await Netz.einladen();
  const text = `Schreib mir auf SyZMsg! Mein Code: ${code}`;
  dialog('Dein Einladungscode', el('p', '', 'Gib diesen Code der anderen Person. Er gilt 24 Stunden und nur einmal.'), el('div', 'code', code),
    knopf(android ? 'Code teilen' : 'Code kopieren', 'haupt', () => android ? android.teile(text) : kopieren(code)));
}
async function verbinden(code) {
  try {
    melde('Code wird geprüft …');
    await Netz.beitreten(code);
    dialog('Fast verbunden', el('p', '', 'Sobald die andere Person SyZMsg offen hat, erscheint sie in deiner Liste. Kommt nichts, ist der Code falsch oder abgelaufen.'));
  } catch (e) { melde(e.message); }
}
$('#b-neu').onclick = () => {
  const i = el('input'); i.placeholder = 'XXXX-XXXX'; i.maxLength = 9; i.autocapitalize = 'characters'; i.id = 's-code';
  dialog('Verbinden', knopf('Code erzeugen (ich lade ein)', 'haupt', codeZeigen),
    el('p', 'klein', 'oder du hast einen Code bekommen:'), i, knopf('Mit Code verbinden', '', () => verbinden(i.value)));
};
$('#b-menue').onclick = () => {
  const k = Netz.kontakte.get(offen);
  dialog(k.name,
    knopf('🧹 Chat leeren', '', async () => {
      if (await frage('Alle Nachrichten in diesem Chat bei euch beiden löschen? Ihr bleibt verbunden.', 'Leeren')) Netz.leeren(k.id);
    }),
    knopf('🗑️ Verbindung trennen', '', async () => {
      if (await frage(`Verbindung mit ${k.name} trennen? Der Chat mit allen Dateien wird gelöscht.`, 'Trennen')) Netz.trennen(k.id);
    }));
};
// Profilfoto: quadratisch zuschneiden und verkleinern
$('#f-profil').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const b = await createImageBitmap(f), s = Math.min(b.width, b.height);
    const c = el('canvas'); c.width = c.height = 160;
    c.getContext('2d').drawImage(b, (b.width - s) / 2, (b.height - s) / 2, s, s, 0, 0, 160, 160);
    await Netz.setzeBild(c.toDataURL('image/jpeg', 0.75));
    melde('Profilfoto gespeichert'); einstellungen();
  } catch { melde('Dieses Bild kann nicht gelesen werden'); }
};
function einstellungen() {
  const n = el('input'); n.value = Netz.name; n.maxLength = 30;
  const bild = el('div', 'profil'); bild.append(avatar(Netz.name, Netz.bild));
  const teile = [bild, knopf('📷 Profilfoto wählen', '', () => $('#f-profil').click())];
  if (Netz.bild) teile.push(knopf('Profilfoto entfernen', '', async () => { await Netz.setzeBild(''); einstellungen(); }));
  teile.push(el('p', 'klein', 'Dein Name'), n,
    knopf('Name speichern', '', async () => { if (n.value.trim()) { await Netz.umbenennen(n.value.trim()); melde('Gespeichert'); } }));
  if (android) teile.push(knopf('🔋 Dauerbetrieb einrichten', '', dauerbetrieb));
  teile.push(el('p', 'klein', 'Jedes Gerät ist ein eigener Teilnehmer. Willst du von Handy zu PC schicken, verbinde beide per Code.'));
  dialog('Einstellungen', ...teile);
}
$('#b-einstellungen').onclick = einstellungen;

// Android beendet Apps gern im Hintergrund; diese Freigaben verhindern das
function dauerbetrieb() {
  merke.set('dauer', '1');
  const versteckt = merke.get('versteckt') === '1';
  dialog('Immer erreichbar',
    el('p', 'klein', 'Damit Anrufe auch ankommen, wenn du SyZMsg aus der App-Liste wischst, erlaube bitte alle Punkte.'),
    knopf(android.akkuFrei() ? '✅ Akku: keine Einschränkung' : '1. Akku: keine Einschränkung', android.akkuFrei() ? '' : 'haupt', () => android.akku()),
    knopf('2. Autostart einschalten', '', () => android.autostart()),
    knopf('3. App-Einstellungen öffnen', '', () => android.appInfo()),
    el('p', 'klein', 'Bei Xiaomi dort: Akkusparer „Keine Beschränkungen“ und unter „Weitere Berechtigungen“ Anzeige auf dem Sperrbildschirm und Pop-ups im Hintergrund erlauben.'),
    knopf('4. Anrufbildschirm erlauben', '', () => android.vollbild()),
    knopf(versteckt ? 'Wieder in der App-Liste zeigen' : 'Aus der App-Liste ausblenden', '', () => {
      merke.set('versteckt', versteckt ? null : '1'); android.ausListe(!versteckt); dauerbetrieb();
    }),
    el('p', 'klein', 'Ausgeblendet kann man die App nicht versehentlich wegwischen. „Beenden erzwingen“ stoppt sie trotzdem.'));
}

/* ---------- Start ---------- */
$('#startform').onsubmit = async e => {
  e.preventDefault();
  const name = $('#s-name').value.trim(); if (!name) return;
  await Netz.anlegen(name);
  $('#willkommen').hidden = true; $('#app').hidden = false; zeigeKontakte();
  android?.einrichten();
  if (android) dauerbetrieb();
};
(async () => {
  if (window.Notification && !android && Notification.permission === 'default') Notification.requestPermission();
  const da = await Netz.start(ereignis);
  $('#willkommen').hidden = da; $('#app').hidden = !da;
  if (da) { zeigeKontakte(); window.geteilt(); }
  // nach einem Update einmal zeigen
  if (da && android?.akkuFrei && !merke.get('dauer')) { android.einrichten(); dauerbetrieb(); }
})();
