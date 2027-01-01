/**
 * Fichiers d'un projet partagé (processus principal) : dossier local, partage réseau Windows ou
 * NAS. Verrou = création exclusive (échoue si un autre poste a déjà créé le fichier) ; écriture
 * sûre = fichier temporaire puis renommage. Utilisé aussi par les tests (vrai disque).
 */
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Renommage avec quelques essais (Windows : fichier lu au même instant par un autre poste). */
async function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (e) {
      if (i >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await sleep(40 * (i + 1));
    }
  }
}

const ops = {
  async read(p) {
    return new Uint8Array(await fs.readFile(String(p)));
  },
  async write(p, data) {
    p = String(p);
    await fs.mkdir(path.dirname(p), { recursive: true });
    const tmp = `${p}.tmp-${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    await fs.writeFile(tmp, Buffer.from(data));
    try {
      await renameRetry(tmp, p);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    }
  },
  async createExclusive(p, data) {
    p = String(p);
    await fs.mkdir(path.dirname(p), { recursive: true });
    try {
      await fs.writeFile(p, Buffer.from(data), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code === 'EEXIST') return false;
      throw e;
    }
  },
  async remove(p) {
    await fs.rm(String(p), { force: true });
  },
  async rename(a, b) {
    await fs.mkdir(path.dirname(String(b)), { recursive: true });
    await renameRetry(String(a), String(b));
  },
  async mkdir(p) {
    await fs.mkdir(String(p), { recursive: true });
  },
  async stat(p) {
    try {
      const st = await fs.stat(String(p));
      return { exists: true, dir: st.isDirectory(), mtime: st.mtimeMs, size: st.size };
    } catch {
      return { exists: false, dir: false, mtime: 0, size: 0 };
    }
  },
  async list(dir) {
    let items;
    try {
      items = await fs.readdir(String(dir), { withFileTypes: true });
    } catch {
      return [];
    }
    const out = [];
    for (const it of items) {
      if (it.name.includes('.tmp-')) continue;
      let mtime = 0;
      try {
        mtime = (await fs.stat(path.join(String(dir), it.name))).mtimeMs;
      } catch {
        continue;
      }
      out.push({ name: it.name, dir: it.isDirectory(), mtime });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
  async identity() {
    let user = '';
    try {
      user = os.userInfo().username;
    } catch {
      user = process.env.USERNAME || process.env.USER || '';
    }
    return { user: user || 'Utilisateur', host: os.hostname() || '' };
  },
};

/** Appel d'une opération par son nom (IPC « project-fs »). */
async function run(op, ...args) {
  const fn = ops[op];
  if (!fn) throw new Error(`Opération de projet inconnue : ${op}`);
  return fn(...args);
}

module.exports = { run, ops };
