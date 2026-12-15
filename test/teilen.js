// node test/teilen.js  – prüft „Teilen aus anderer App“ (Android-Brücke wird nachgebaut)
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), cp = require('child_process');
const wurzel = path.join(__dirname, '..', 'www');
let relais;
(async () => {
  relais = cp.fork(path.join(__dirname, 'relay.js'), { stdio: 'inherit' });
  const web = require('http').createServer((q, r) => {
    const f = path.join(wurzel, new URL(q.url, 'http://x').pathname.replace(/^\/$/, '/index.html'));
    r.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' }[path.extname(f)] || '');
    fs.createReadStream(f).on('error', () => r.end()).pipe(r);
  }).listen(8211, '127.0.0.1');
  const b = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const errs = [];
  const neu = async mock => {
    const c = await b.newContext({ viewport: { width: 420, height: 800 } });
    await c.addInitScript(m => {
      localStorage.setItem('syz_relay', 'http://127.0.0.1:8200');
      if (m) { const o = { sichtbar: () => true, geteilt() { const t = window.__teil; window.__teil = null; return t || ''; } }; window.Android = new Proxy(o, { get: (z, k) => k in z ? z[k] : () => false }); }
    }, mock);
    const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://127.0.0.1:8211/'); return p;
  };
  const A = await neu(false), B = await neu(true);
  const warte = (p, f, a) => p.waitForFunction(f, a, { timeout: 40000 });
  for (const [p, n] of [[A, 'Alex'], [B, 'Mia']]) { await p.fill('#s-name', n); await p.click('#startform .haupt'); await p.waitForSelector('#app:not([hidden])'); }
  await B.evaluate(() => document.querySelector('#dlg').close()); await B.waitForTimeout(300);
  await A.click('#b-neu'); await A.click('text=Code erzeugen'); await A.waitForSelector('.code'); const code = await A.textContent('.code');
  await B.click('#b-neu'); await B.fill('#s-code', code); await B.click('text=Mit Code verbinden');
  await warte(A, () => Netz.kontakte.size === 1); await warte(B, () => Netz.kontakte.size === 1);
  // Mia teilt ein Bild und ein PDF aus der Galerie
  const png = fs.readFileSync(path.join(wurzel, 'icon.png'));
  await B.route('**/__teilen/*', r => r.fulfill({ status: 200, contentType: r.request().url().endsWith('t1') ? 'image/png' : 'application/pdf', body: r.request().url().endsWith('t1') ? png : Buffer.from('%PDF-1.4 test') }));
  await B.evaluate(() => { window.__teil = JSON.stringify({ dateien: [{ k: 't1', name: 'Urlaub.png', mime: 'image/png', size: 1 }, { k: 't2', name: 'Plan.pdf', mime: 'application/pdf', size: 13 }] }); window.geteilt(); });
  await B.waitForSelector('#dlg[open] .kontakt'); console.log('Auswahl:', await B.textContent('#dlg'));
  await B.screenshot({ path: '/tmp/teilen.png' });
  await B.click('#dlg .kontakt');
  await warte(A, () => [...Netz.nachrichten.values()].filter(m => !m.ich && m.datei).length === 2 && [...Netz.nachrichten.values()].filter(m => m.datei).every(m => m.dstand === 'da'));
  const dat = await A.evaluate(async () => { const o = []; for (const m of Netz.nachrichten.values()) if (m.datei) o.push([m.datei.name, m.datei.mime, (await Netz.datei(m.id)).size]); return o.sort(); });
  console.log('angekommen:', JSON.stringify(dat));
  if (dat[0][0] !== 'Plan.pdf' || dat[1][0] !== 'Urlaub.png' || dat[1][2] !== png.length) throw new Error('falsch');
  // geteilter Text
  await B.evaluate(() => { window.__teil = JSON.stringify({ text: 'Schau mal https://example.org' }); window.geteilt(); });
  await B.click('#dlg .kontakt');
  await warte(A, () => [...Netz.nachrichten.values()].some(m => !m.ich && m.text === 'Schau mal https://example.org')); console.log('Text angekommen');
  console.log('Fehler:', errs); if (errs.length) throw new Error('Fehler');
  console.log('OK');
})().catch(e => { console.error('FEHLER', e); process.exitCode = 1; }).finally(() => { relais?.kill(); setTimeout(() => process.exit(), 300); });
