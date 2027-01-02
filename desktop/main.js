// Aplikasi Windows Apotek Naura Farma: membuka situs toko di jendela aplikasi.
const { app, BrowserWindow, shell, Menu } = require('electron');

const URL_APLIKASI = 'https://naurafarma.vercel.app/';

// Hanya satu jendela yang terbuka. Kalau dibuka lagi, jendela yang ada difokuskan.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let jendela = null;

function buatJendela() {
  jendela = new BrowserWindow({
    width: 430,
    height: 900,
    minWidth: 360,
    minHeight: 640,
    title: 'Apotek Naura Farma',
    icon: __dirname + '/icon.png',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  jendela.loadURL(URL_APLIKASI);

  // Tautan dari luar situs (misalnya WhatsApp) dibuka di browser, bukan di dalam aplikasi
  jendela.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  jendela.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(URL_APLIKASI)) {
      e.preventDefault();
      if (url.startsWith('https://')) shell.openExternal(url);
    }
  });

  jendela.on('closed', () => { jendela = null; });
}

app.on('second-instance', () => {
  if (jendela) {
    if (jendela.isMinimized()) jendela.restore();
    jendela.focus();
  }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  buatJendela();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) buatJendela();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
