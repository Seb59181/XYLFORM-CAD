/**
 * Xylform CAD, by Seb. — version bureau (Electron).
 *
 * L'application web compilée (dossier dist/) est servie par un protocole privé `app://sebcad`
 * (nom d'hôte hérité de SebCad, gardé pour conserver les réglages enregistrés par le navigateur)
 * (origine sécurisée : modules, workers et WebAssembly fonctionnent comme sur un serveur).
 * Le préchargement expose `window.sebcadDesktop` : boîtes Enregistrer natives, lecture et
 * écriture de fichiers par chemin, ouverture des dessins par double-clic dans l'Explorateur,
 * mise à jour automatique depuis GitHub Releases (electron/updater.cjs).
 */
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } = require('electron');
const fs = require('fs/promises');
const fsSync = require('fs');
const path = require('path');
const updater = require('./updater.cjs');
const mcp = require('./mcp.cjs');
const projectFs = require('./projectFs.cjs');
const { execFile } = require('child_process');

/**
 * Polices installées sur l'ordinateur : sous Windows, registre (polices du système et de
 * l'utilisateur, avec leur nom) ; ailleurs, fichiers des dossiers de polices habituels.
 */
async function listFonts() {
  const out = new Map();
  const add = (name, file) => {
    if (!/\.(ttf|otf|ttc|otc)$/i.test(file)) return;
    if (!out.has(name)) out.set(name, file);
  };
  if (process.platform === 'win32') {
    const winFonts = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
    const query = (key) =>
      new Promise((resolve) => execFile('reg', ['query', key], { windowsHide: true, maxBuffer: 8 << 20 }, (_err, stdout) => resolve(String(stdout || ''))));
    for (const key of ['HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts', 'HKCU\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts']) {
      for (const line of (await query(key)).split(/\r?\n/)) {
        const m = /^\s{2,}(.+?)\s{2,}REG_SZ\s{2,}(.+)$/.exec(line);
        if (!m) continue;
        const name = m[1].replace(/\s*\((TrueType|OpenType)\)\s*$/i, '').trim();
        add(name, path.isAbsolute(m[2]) ? m[2].trim() : path.join(winFonts, m[2].trim()));
      }
    }
  }
  if (!out.size) {
    const home = process.env.HOME || process.env.USERPROFILE || '';
    const dirs = [path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Fonts'), '/System/Library/Fonts', '/Library/Fonts', path.join(home, 'Library', 'Fonts'), '/usr/share/fonts', '/usr/local/share/fonts', path.join(home, '.fonts'), path.join(home, '.local', 'share', 'fonts')];
    const walk = async (d, depth) => {
      let entries = [];
      try {
        entries = await fs.readdir(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const p = path.join(d, e.name);
        if (e.isDirectory() && depth < 3) await walk(p, depth + 1);
        else if (e.isFile()) add(path.basename(e.name).replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '), p);
      }
    };
    for (const d of dirs) await walk(d, 0);
  }
  return [...out].map(([name, file]) => ({ name, file })).sort((a, b) => a.name.localeCompare(b.name));
}

const NAME = 'Xylform CAD';

const DIST = path.join(__dirname, '..', 'dist');
const DEV_URL = process.env.XYLFORM_DEV_URL || process.env.SEBCAD_DEV_URL; // ex. http://localhost:5173 (npm run desktop:dev)
const OPENABLE = /\.(xcad|sebcad|ncad|dwg|dxf|step|stp|stl|3mf|pdf|png|jpe?g|xscr|scr)$/i;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
};

/**
 * Première ouverture de Xylform CAD sur un PC où SebCad était installé : on reprend son dossier de
 * données (réglages, ruban personnalisé, dessins récents, copies de secours). L'ancien est conservé.
 */
function migrateFromSebCad() {
  try {
    const target = app.getPath('userData');
    const old = path.join(app.getPath('appData'), 'SebCad');
    if (fsSync.existsSync(target) || !fsSync.existsSync(old)) return;
    fsSync.cpSync(old, target, {
      recursive: true,
      // verrous et caches de Chromium : inutiles et parfois verrouillés
      filter: (src) => !/[\\/](Singleton\w*|lockfile|Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|Crashpad)$/.test(src),
    });
  } catch {
    /* sans importance : on démarre avec des réglages neufs */
  }
}
migrateFromSebCad();

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

/** Fichiers à ouvrir (ligne de commande ou seconde instance) en attendant l'interface. */
let pending = [];
let ready = false;
let win = null;
/** L'interface sait demander l'enregistrement des dessins modifiés avant de quitter. */
let closeGuard = false;
let allowClose = false;

const filesFromArgs = (argv) => argv.slice(1).filter((a) => !a.startsWith('-') && OPENABLE.test(a));

async function sendFile(p) {
  try {
    const data = await fs.readFile(p);
    win?.webContents.send('open-file', { name: path.basename(p), path: p, data: new Uint8Array(data) });
  } catch (e) {
    dialog.showErrorBox(NAME, `Impossible d’ouvrir « ${p} » :\n${e.message}`);
  }
}

function queue(paths) {
  if (ready) paths.forEach(sendFile);
  else pending.push(...paths);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'Xylform CAD, by Seb.',
    backgroundColor: '#1b1f24',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });
  updater.attach(win);
  // fermeture : l'interface propose d'enregistrer chaque dessin modifié, puis confirme
  let asked = 0;
  win.on('close', (event) => {
    if (allowClose || !closeGuard) return;
    // interface bloquée (aucune réponse depuis 15 s) : on laisse fermer au second essai
    if (asked && Date.now() - asked > 15000) return;
    event.preventDefault();
    if (!asked || Date.now() - asked > 1500) win.webContents.send('close-request');
    asked = Date.now();
  });
  win.webContents.on('render-process-gone', () => {
    closeGuard = false;
  });
  ipcMain.removeAllListeners('close-cancelled');
  ipcMain.on('close-cancelled', () => {
    asked = 0;
  });
  // le dessin n'est pas enregistré : on demande avant de fermer
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: NAME,
      message: 'Un ou plusieurs dessins ouverts contiennent des modifications non enregistrées.',
      detail: 'Quitter sans enregistrer ? (Pour enregistrer : Annuler, puis ENREGTOUT ou clic droit sur un onglet › Enregistrer tout.)',
      buttons: ['Quitter sans enregistrer', 'Annuler'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (choice === 0) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://') && !(DEV_URL && url.startsWith(DEV_URL))) e.preventDefault();
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && input.control && input.shift) win.webContents.toggleDevTools();
  });
  win.on('closed', () => {
    win = null;
    ready = false;
    closeGuard = false;
    allowClose = false;
  });
  void win.loadURL(DEV_URL || 'app://sebcad/index.html');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    queue(filesFromArgs(argv));
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('fr.seb.xylformcad');
    Menu.setApplicationMenu(null);
    protocol.handle('app', async (request) => {
      const url = new URL(request.url);
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const file = path.normalize(path.join(DIST, rel));
      if (!file.startsWith(DIST)) return new Response('Interdit', { status: 403 });
      try {
        const data = await fs.readFile(file);
        return new Response(data, { headers: { 'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': String(data.length) } });
      } catch {
        return new Response('Introuvable', { status: 404 });
      }
    });

    ipcMain.handle('read-file', async (_e, p) => new Uint8Array(await fs.readFile(p)));
    // polices installées (texte 3D « flip ») : nom affiché et fichier
    ipcMain.handle('list-fonts', () => listFonts());
    // dessins récents : signale ceux qui ont été déplacés ou supprimés (date de modification sinon)
    ipcMain.handle('file-stats', async (_e, paths) =>
      Promise.all(
        (Array.isArray(paths) ? paths : []).map(async (p) => {
          try {
            const st = await fs.stat(String(p));
            return { exists: st.isFile(), mtime: st.mtimeMs, size: st.size };
          } catch {
            return { exists: false };
          }
        }),
      ),
    );
    // dossier d'une bibliothèque piloté par script (BIBLIODOSSIER dossier="…") : fichiers des sous-dossiers
    ipcMain.handle('list-dir', async (_e, dir) => {
      const out = [];
      const walk = async (abs, rel, depth) => {
        if (depth > 8 || out.length >= 5000) return;
        const items = await fs.readdir(abs, { withFileTypes: true });
        items.sort((a, b) => a.name.localeCompare(b.name));
        for (const it of items) {
          if (it.name.startsWith('.')) continue;
          const r = rel ? `${rel}/${it.name}` : it.name;
          if (it.isDirectory()) await walk(path.join(abs, it.name), r, depth + 1);
          else if (it.isFile() && out.length < 5000) out.push(r);
        }
      };
      await walk(String(dir), '', 0);
      return out;
    });
    ipcMain.handle('write-file', async (_e, p, data) => {
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, Buffer.from(data));
    });
    ipcMain.handle('save-dialog', async (_e, opts) => {
      const r = await dialog.showSaveDialog(win, {
        defaultPath: opts.name,
        filters: [{ name: opts.description, extensions: opts.extensions.map((x) => x.replace(/^\./, '')) }, { name: 'Tous les fichiers', extensions: ['*'] }],
      });
      return r.canceled ? null : r.filePath;
    });
    // projets partagés : verrous exclusifs, écriture sûre, nom de session (electron/projectFs.cjs)
    ipcMain.handle('project-fs', (_e, op, ...args) => projectFs.run(op, ...args));
    ipcMain.handle('pick-folder', async (_e, opts) => {
      const r = await dialog.showOpenDialog(win, { title: (opts && opts.title) || 'Choisir un dossier', properties: ['openDirectory', 'createDirectory'] });
      return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
    });
    ipcMain.handle('check-updates', (_e, manual) => updater.check(!!manual));
    ipcMain.handle('app-info', () => ({ version: app.getVersion(), packaged: app.isPackaged, portable: !!process.env.PORTABLE_EXECUTABLE_FILE, updates: updater.available() }));
    ipcMain.on('close-guard', () => {
      closeGuard = true;
    });
    ipcMain.on('close-confirmed', () => {
      allowClose = true;
      win?.close();
    });
    ipcMain.on('renderer-ready', () => {
      ready = true;
      const list = pending;
      pending = [];
      list.forEach(sendFile);
    });

    mcp.attach(() => win);
    queue(filesFromArgs(process.argv));
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
