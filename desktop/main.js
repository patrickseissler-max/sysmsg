// SyZMsg für Windows: zeigt dieselbe Oberfläche wie die Handy-App und bleibt im Infobereich aktiv.
const { app, BrowserWindow, Tray, Menu, shell, session } = require('electron');
const path = require('path');
let fenster, tray, ende = false;
const seite = app.isPackaged ? path.join(process.resourcesPath, 'www', 'index.html') : path.join(__dirname, '..', 'www', 'index.html');
const zeigen = () => { fenster.show(); fenster.focus(); };

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', zeigen);
  app.setAppUserModelId('de.syz.msg');
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((w, art, ok) => ok(['media', 'notifications', 'clipboard-sanitized-write', 'persistent-storage'].includes(art)));
    fenster = new BrowserWindow({ width: 1050, height: 750, minWidth: 380, backgroundColor: '#0e1116', title: 'SyZMsg',
      icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true,
      webPreferences: { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false, contextIsolation: true, sandbox: true } });
    fenster.removeMenu();
    fenster.loadFile(seite);
    // bei einem Anruf das Fenster aus dem Infobereich holen
    fenster.webContents.on('page-title-updated', (e, titel) => { if (titel.startsWith('📞')) zeigen(); });
    const extern = u => { if (/^https?:/.test(u)) shell.openExternal(u); };
    fenster.webContents.setWindowOpenHandler(({ url }) => { extern(url); return { action: 'deny' }; });
    fenster.webContents.on('will-navigate', (e, url) => { e.preventDefault(); extern(url); });
    fenster.on('close', e => { if (!ende) { e.preventDefault(); fenster.hide(); } });
    tray = new Tray(path.join(__dirname, 'icon.png'));
    tray.setToolTip('SyZMsg');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Öffnen', click: zeigen },
      { label: 'Mit Windows starten', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: i => app.setLoginItemSettings({ openAtLogin: i.checked }) },
      { label: 'Beenden', click: () => { ende = true; app.quit(); } }
    ]));
    tray.on('click', zeigen);
  });
  app.on('before-quit', () => ende = true);
}
