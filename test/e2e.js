// node test/e2e.js  (braucht playwright)
const { chromium, devices } = require('playwright'), fs = require('fs'), path = require('path'), crypto = require('crypto'), cp = require('child_process');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const wurzel = path.join(__dirname, '..', 'www'), tmp = fs.mkdtempSync('/tmp/syz-');
(async () => {
  const relay = cp.fork(path.join(__dirname, 'relay.js'), { stdio: 'inherit' });
  const web = require('http').createServer((q, r) => {
    const f = path.join(wurzel, new URL(q.url, 'http://x').pathname.replace(/^\/$/, '/index.html'));
    r.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' }[path.extname(f)] || '');
    fs.createReadStream(f).on('error', () => r.end()).pipe(r);
  }).listen(8201, '127.0.0.1');
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const errs = [];
  const neu = async (opt) => {
    const c = await b.newContext(opt); await c.addInitScript(() => localStorage.setItem('syz_relay', 'http://127.0.0.1:8200'));
    const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => ['error', 'warning'].includes(m.type()) && errs.push(m.text()));
    await p.goto('http://127.0.0.1:8201/'); return p;
  };
  const A = await neu({ viewport: { width: 1100, height: 760 }, permissions: ['camera', 'microphone'], acceptDownloads: true });
  const B = await neu({ ...devices['Pixel 7'], acceptDownloads: true });
  const warte = (p, f, a) => p.waitForFunction(f, a, { timeout: 40000 });
  for (const [p, n] of [[A, 'Alex'], [B, 'Mia']]) { await p.fill('#s-name', n); await p.click('#startform .haupt'); await p.waitForSelector('#app:not([hidden])'); }
  await A.click('#b-neu'); await A.click('text=Code erzeugen'); await A.waitForSelector('.code'); const code = await A.textContent('.code');
  await B.click('#b-neu'); await B.fill('#s-code', code); await B.click('text=Mit Code verbinden');
  await warte(A, () => Netz.kontakte.size === 1); await warte(B, () => Netz.kontakte.size === 1); console.log('verbunden', code);
  await A.fill('#text', 'Hallo Mia https://example.org <b>x</b>'); await A.press('#text', 'Enter');
  await B.waitForSelector('.msg'); await B.fill('#text', 'Hi Alex 👋 ' + 'ä€😀'.repeat(900)); await B.click('.senden');
  await warte(A, () => [...Netz.nachrichten.values()].filter(m => !m.ich).length >= 2);
  console.log('Teile langer Text:', await A.evaluate(() => [...Netz.nachrichten.values()].filter(m => !m.ich).length));
  await warte(A, () => [...Netz.nachrichten.values()].filter(m => m.ich).every(m => m.stand === 'gelesen')); console.log('gelesen ok');
  fs.writeFileSync(tmp + '/App.apk', crypto.randomBytes(30 * 1024 * 1024));
  await B.setInputFiles('#f-datei', [tmp + '/App.apk']);
  await warte(A, () => [...Netz.nachrichten.values()].some(m => !m.ich && m.dstand === 'da'));
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('.datei:has-text("App.apk")')]);
  console.log('apk 30 MB gleich:', sha(fs.readFileSync(await dl.path())) === sha(fs.readFileSync(tmp + '/App.apk')));
  await warte(B, () => [...Netz.nachrichten.values()].some(m => m.ich && m.datei && m.dstand === 'da')); console.log('Absender sieht: angekommen');
  await A.click('#b-anhang'); await A.click('[data-w=foto]'); await A.waitForTimeout(1000); await A.click('#k-los');
  await A.click('#b-anhang'); await A.click('[data-w=video]'); await A.waitForTimeout(800); await A.click('#k-los'); await A.waitForTimeout(1500); await A.click('#k-los');
  await warte(B, () => [...Netz.nachrichten.values()].filter(m => !m.ich && m.datei && m.dstand === 'da').length === 2); console.log('Foto und Video angekommen');
  // Empfänger ist offline, während gesendet wird
  const ctx = B.context(); await B.close();
  await A.fill('#text', 'bist du offline?'); await A.press('#text', 'Enter'); await A.setInputFiles('#f-datei', { name: 'Plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await A.waitForTimeout(1500);
  const B2 = await ctx.newPage(); B2.on('pageerror', e => errs.push(e.message)); await B2.goto('http://127.0.0.1:8201/');
  await warte(B2, () => [...Netz.nachrichten.values()].some(m => m.datei?.name === 'Plan.pdf' && m.dstand === 'da')); console.log('nach Offline-Zeit angekommen');
  await B2.click('.kontakt'); await warte(A, () => [...Netz.nachrichten.values()].filter(m => m.ich).every(m => m.stand === 'gelesen' && (!m.datei || m.dstand === 'da')));
  await A.waitForTimeout(500); await A.screenshot({ path: tmp + '/pc.png' }); await B2.screenshot({ path: tmp + '/handy.png' });
  await A.locator('.msg.ich .fuss button').first().click(); await A.click('#dlg button:text-is("Löschen")');
  const vorher = await B2.evaluate(() => Netz.nachrichten.size); await warte(B2, v => Netz.nachrichten.size < v, vorher); console.log('bei beiden gelöscht');
  await A.click('#b-trennen'); await A.click('#dlg button:text-is("Trennen")');
  await warte(B2, () => Netz.kontakte.size === 0 && Netz.nachrichten.size === 0); console.log('getrennt');
  console.log('Vermittler-Nachrichten gesamt:', await (await fetch('http://127.0.0.1:8200/zahl')).text());
  console.log('Fehler:', errs, 'Bilder:', tmp);
  await b.close(); web.close(); relay.kill(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
