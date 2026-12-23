/**
 * Volumes 3D au format texte SAT (DXF et DWG antérieurs à 2013) : le modeleur écrit ses
 * enregistrements dans les codes 1 et 3 du 3DSOLID, chiffrés caractère par caractère. On les
 * déchiffre, on les relit en enregistrements identiques à ceux du binaire SAB, et on les maille
 * avec le même code.
 */
import { meshRecords, type Rec, type SabHeader, type SabMesh, type Tok } from './sab';

/** Déchiffre une ligne de données du modeleur écrite dans un DXF (159 − code, espaces gardés). */
export function decodeAcisLine(line: string): string {
  let out = '';
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    out += c === 32 ? ' ' : String.fromCharCode(159 - c);
  }
  return out;
}

/** Lignes du modèle d'un 3DSOLID : code 1 = nouvelle ligne, code 3 = suite de la ligne. */
export function acisText(pairs: { code: number; value: string }[]): string {
  const lines: string[] = [];
  for (const p of pairs) {
    if (p.code === 1) lines.push(p.value);
    else if (p.code === 3 && lines.length) lines[lines.length - 1] += p.value;
  }
  if (!lines.length) return '';
  // texte déjà en clair (certains écrivains ne chiffrent pas) : la première ligne commence par la version
  const clear = /^\s*\d{3,5}\s/.test(lines[0]!);
  return lines.map((l) => (clear ? l : decodeAcisLine(l))).join('\n');
}

/** Nombre de vecteurs (x y z) en tête des données, par type d'enregistrement. */
const VECTORS: Record<string, number> = { point: 1, 'plane-surface': 3, 'cone-surface': 3, 'ellipse-curve': 3, 'straight-curve': 2, 'sphere-surface': 1, 'torus-surface': 2, transform: 4 };
/** Mots qui valent « inversé » (sens d'une arête, d'une face, d'une demi-arête). */
const TRUE_WORDS = new Set(['reversed', 'I', 'T', 'TRUE']);
const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** Relit un modèle SAT texte en enregistrements. */
export function parseSat(text: string): { header: SabHeader; recs: Rec[] } | null {
  const lines = text.split(/\r?\n/);
  const v = lines[0]?.trim().split(/\s+/);
  const version = Number(v?.[0]);
  if (!Number.isFinite(version) || version < 100) return null;
  const unitsMm = Number(lines[2]?.trim().split(/\s+/)[0]) || 1;
  const body = lines.slice(3).join(' ');
  const recs: Rec[] = [];
  for (const raw of body.split('#')) {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    // numéro d'enregistrement éventuel (« -12 face … »)
    if (/^-\d+$/.test(words[0]!) && words.length > 1) words.shift();
    let type = words.shift()!;
    if (type.startsWith('End-of-')) break;
    const f: Tok[] = [];
    for (const w of words) {
      if (w.startsWith('$')) f.push({ k: 'p', v: parseInt(w.slice(1), 10) });
      else if (NUM.test(w)) f.push(/^[-+]?\d+$/.test(w) ? { k: 'i', v: parseInt(w, 10) } : { k: 'd', v: parseFloat(w) });
      else if (w === '{' || w === '}') continue;
      else f.push({ k: 'b', v: TRUE_WORDS.has(w) });
    }
    // vecteurs : les premiers nombres après les pointeurs d'en-tête, regroupés par trois
    const nv = VECTORS[type];
    if (nv) {
      const start = f.findIndex((t) => t.k !== 'p');
      const nums = f.slice(start, start + 3 * nv);
      if (start >= 0 && nums.length === 3 * nv && nums.every((t) => t.k === 'd' || t.k === 'i')) {
        const vecs: Tok[] = [];
        for (let k = 0; k < nv; k++) vecs.push({ k: 'v', v: [nums[3 * k]!.v as number, nums[3 * k + 1]!.v as number, nums[3 * k + 2]!.v as number] });
        f.splice(start, 3 * nv, ...vecs);
      } else if (type === 'transform') type = 'transform-identity';
    }
    // sens : le premier mot de l'enregistrement, ou « reversed » où qu'il soit (faces)
    if (type === 'face') {
      const i = f.findIndex((t) => t.k === 'b');
      if (i >= 0) f[i] = { k: 'b', v: /\breversed\b/.test(raw) };
    }
    recs.push({ type, f });
  }
  return { header: { version, product: '', unitsMm }, recs };
}

/** Maille un volume écrit en SAT texte (déjà déchiffré). */
export function satToMesh(text: string): SabMesh | null {
  const parsed = parseSat(text);
  return parsed ? meshRecords(parsed.recs, parsed.header) : null;
}
