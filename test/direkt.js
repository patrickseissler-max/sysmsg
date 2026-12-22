// node test/direkt.js  – nach dem Verbinden darf der Vermittler nicht mehr gebraucht werden
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), cp = require('child_process');
const wurzel = path.join(__dirname, '..', 'www');
let relais;
(async () => {
  relais = cp.fork(path.join(__dirname, 'relay.js'), { stdio: 'inherit' });
  const web = require('http').createServer((q, r) => {
    const f = path.join(wurzel, new URL(q.url, 'http://x').pathname.replace(/^\/$/, '/index.html'));
    r.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' }[path.extname(f)] || '');
    fs.createReadStream(f).on('error', () => r.end()).pipe(r);
  }).listen(8221, '127.0.0.1');
  const b = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const errs = [];
  const neu = async () => {
    const c = await b.newContext({ viewport: { width: 420, height: 800 } });
    await c.addInitScript(() => localStorage.setItem('syz_relay', 'http://127.0.0.1:8200'));
    const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://127.0.0.1:8221/'); return p;
  };
  const A = await neu(), B = await neu();
  const warte = (p, f, a) => p.waitForFunction(f, a, { timeout: 40000 });
  const zahl = async () => +(await (await fetch('http://127.0.0.1:8200/zahl')).text()).trim().split('\n').pop();
  for (const [p, n] of [[A, 'Alex'], [B, 'Mia']]) { await p.fill('#s-name', n); await p.click('#startform .haupt'); await p.waitForSelector('#app:not([hidden])'); }
  await A.click('#b-neu'); await A.click('text=Code erzeugen'); await A.waitForSelector('.code'); const code = await A.textContent('.code');
  await B.click('#b-neu'); await B.fill('#s-code', code); await B.click('text=Mit Code verbinden');
  for (const p of [A, B]) await warte(p, () => Netz.kontakte.size === 1 && Netz.direktMit([...Netz.kontakte.keys()][0]));
  await A.waitForTimeout(3000);
  const vorher = await zahl(); console.log('Leitung steht, Vermittler-Nachrichten bisher:', vorher);
  for (let i = 0; i < 100; i++) await (i % 2 ? A : B).evaluate(i => Netz.sendeText([...Netz.kontakte.keys()][0], 'Nachricht ' + i), i);
  for (const p of [A, B]) await warte(p, () => Netz.nachrichten.size === 100 && [...Netz.nachrichten.values()].filter(m => m.ich).every(m => m.stand === 'gelesen'));
  await B.setInputFiles('#f-datei', { name: 'App.apk', mimeType: 'application/vnd.android.package-archive', buffer: require('crypto').randomBytes(3 * 1024 * 1024) });
  await warte(B, () => [...Netz.nachrichten.values()].some(m => m.datei && m.dstand === 'da'));
  await A.click('.msg.ich .fuss button >> nth=0'); await A.click('#dlg button:text-is("Löschen")');
  await warte(B, () => Netz.nachrichten.size === 100);
  console.log('100 Texte, Datei und Löschen: zusätzliche Vermittler-Nachrichten =', await zahl() - vorher);
  console.log('Anzeige:', await A.textContent('#c-status'));
  if (await zahl() !== vorher) throw new Error('Vermittler wurde benutzt');
  // Leitung still kaputt (nimmt an, liefert nichts): muss über den Vermittler ankommen
  await B.evaluate(() => { RTCDataChannel.prototype.send = function () {}; });
  await A.evaluate(() => { RTCDataChannel.prototype.send = function () {}; });
  await A.evaluate(() => Netz.sendeText([...Netz.kontakte.keys()][0], 'trotz toter Leitung'));
  await warte(B, () => [...Netz.nachrichten.values()].some(m => m.text === 'trotz toter Leitung'));
  await warte(A, () => [...Netz.nachrichten.values()].some(m => m.text === 'trotz toter Leitung' && (m.stand === 'da' || m.stand === 'gelesen')));
  console.log('Ersatzweg funktioniert');
  console.log('Fehler:', errs); if (errs.length) throw new Error('Fehler');
  console.log('OK');
})().catch(e => { console.error('FEHLER', e.message); process.exitCode = 1; }).finally(() => { relais?.kill(); setTimeout(() => process.exit(), 300); });
