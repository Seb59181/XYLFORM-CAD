/**
 * Réponses des fenêtres dans les scripts : valeurs nommées `clé=valeur` d'une ligne.
 *
 *   BIBLIOAJOUTER $coude 0,0,0 nom="Coude 45" onglet=CVC motscles="pvc, évacuation"
 *   BIBLIOIMPORT fichier="C:\Plans\Bibliothèque CVC.dwg" nom="CVC"
 *
 * La clé est celle du champ ou le début de son libellé, sans accent ni espace (« nom », « onglet »,
 * « hauteur »…) ; une liste accepte la valeur ou le libellé d'une option. `fichier=` et `dossier=`
 * répondent aux boîtes « Ouvrir » (chemin sur cet ordinateur, version bureau).
 */
import type { FormField, FormSpec, FormValues } from '../AppHost';

/** Texte sans accent, en minuscules, sans espace ni ponctuation. */
export const slug = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/[^a-z0-9]/g, '');

/** Clés réservées aux boîtes « Ouvrir ». */
export const FILE_KEYS = ['fichier', 'fichiers', 'dossier', 'file', 'folder'];

/** Valeurs nommées d'une ligne, avec celles qui ont servi et les fenêtres rencontrées. */
export class FieldBag {
  readonly used = new Set<string>();
  /** Fenêtres ouvertes par la ligne : titre et clés possibles (pour les messages d'erreur). */
  readonly forms: { title: string; keys: string[] }[] = [];
  constructor(readonly values: Record<string, string>) {}

  get size(): number {
    return Object.keys(this.values).length;
  }

  /** Valeur d'une des clés données (insensible à la casse et aux accents) ; marquée utilisée. */
  take(...keys: string[]): string | undefined {
    const want = keys.map(slug);
    for (const [k, v] of Object.entries(this.values)) {
      if (!want.includes(slug(k))) continue;
      this.used.add(k);
      return v;
    }
    return undefined;
  }

  /** Clés jamais utilisées par la ligne. */
  unused(): string[] {
    return Object.keys(this.values).filter((k) => !this.used.has(k));
  }
}

const STOP = new Set(['du', 'de', 'des', 'la', 'le', 'les', 'l', 'd', 'dans', 'par', 'en', 'a', 'au', 'aux', 'pour', 'et', 'un', 'une']);

/** Libellé sans les précisions entre parenthèses, en slug. */
const labelSlug = (f: FormField) => slug(f.label.replace(/\(.*?\)/g, ' '));

/** Clé conseillée d'un champ : début de son libellé (sans petits mots) qui le distingue des autres. */
export function fieldKey(f: FormField, all: FormField[]): string {
  const words = f.label
    .replace(/\(.*?\)/g, ' ')
    .split(/[\s’'\-]+/)
    .map(slug)
    .filter((w) => w && !STOP.has(w));
  const others = all.filter((g) => g !== f);
  for (let n = 1; n <= words.length; n++) {
    const k = words.slice(0, n).join('');
    // le libellé entier est prioritaire ; sinon aucun autre libellé ne doit commencer pareil
    if (k === labelSlug(f) && !others.some((g) => labelSlug(g) === k)) return k;
    if (!others.some((g) => labelSlug(g).startsWith(k) || slug(g.key) === k)) return k;
  }
  return slug(f.key) || f.key;
}

/** Champ désigné par une clé : clé conseillée, clé interne, libellé exact, ou début de libellé sans ambiguïté. */
export function findField(fields: FormField[], key: string): FormField | 'ambiguous' | null {
  const k = slug(key);
  if (!k) return null;
  const exact = fields.find((f) => fieldKey(f, fields) === k) ?? fields.find((f) => slug(f.key) === k || labelSlug(f) === k);
  if (exact) return exact;
  const pre = fields.filter((f) => labelSlug(f).startsWith(k) || fieldKey(f, fields).startsWith(k));
  if (pre.length === 1) return pre[0]!;
  return pre.length ? 'ambiguous' : null;
}

const YES = ['oui', 'o', 'vrai', 'true', 'yes', 'y', '1', 'on', 'coche'];
const NO = ['non', 'n', 'faux', 'false', 'no', '0', 'off', 'decoche'];

/** Valeur d'un champ à partir du texte du script ; message d'erreur si refusée. */
export function convertField(f: FormField, raw: string): string | number | boolean | { error: string } {
  const t = raw.trim();
  switch (f.type) {
    case 'number': {
      const n = Number(t.replace(',', '.'));
      if (!Number.isFinite(n)) return { error: `« ${raw} » n'est pas un nombre` };
      if (f.min !== undefined && n < f.min) return { error: `${n} est inférieur au minimum ${f.min}` };
      if (f.max !== undefined && n > f.max) return { error: `${n} est supérieur au maximum ${f.max}` };
      return n;
    }
    case 'checkbox': {
      const s = slug(t);
      if (YES.includes(s)) return true;
      if (NO.includes(s)) return false;
      return { error: `« ${raw} » : répondez oui ou non` };
    }
    case 'select': {
      const opts = f.options ?? [];
      const s = slug(t);
      const hit =
        opts.find((o) => o.value === t) ??
        opts.find((o) => slug(o.value) === s || slug(o.label) === s) ??
        (() => {
          const pre = opts.filter((o) => slug(o.label).startsWith(s) || slug(o.value).startsWith(s));
          return s && pre.length === 1 ? pre[0] : undefined;
        })();
      if (!hit) return { error: `« ${raw} » : choix possibles ${opts.map((o) => `« ${o.label} »`).join(', ')}` };
      return hit.value;
    }
    case 'color':
      if (!/^#[0-9a-f]{6}$/i.test(t)) return { error: `« ${raw} » : couleur attendue au format #RRGGBB` };
      return t;
    default:
      return raw;
  }
}

/** Texte d'une valeur pour le compte rendu. */
function shown(f: FormField, v: string | number | boolean): string {
  if (f.type === 'checkbox') return v ? 'oui' : 'non';
  if (f.type === 'select') {
    const o = f.options?.find((x) => x.value === v);
    return o ? (/\s/.test(o.label) ? `"${o.label}"` : o.label) : String(v);
  }
  const s = String(v);
  return s === '' ? '""' : /\s/.test(s) ? `"${s}"` : s;
}

/**
 * Remplit une fenêtre avec les valeurs nommées de la ligne (les autres champs gardent leur valeur
 * proposée). Renvoie les valeurs et la ligne de compte rendu ; lève une erreur si une valeur est
 * refusée ou désigne plusieurs champs.
 */
export function answerForm(spec: FormSpec, bag: FieldBag | null): { values: FormValues; report: string } {
  const values: FormValues = Object.fromEntries(spec.fields.map((f) => [f.key, f.value]));
  const given = new Set<string>();
  const fileKeys = FILE_KEYS.map(slug);
  if (bag) {
    for (const [k, raw] of Object.entries(bag.values)) {
      if (fileKeys.includes(slug(k))) continue;
      const f = findField(spec.fields, k);
      if (f === 'ambiguous') throw new Error(`« ${k}= » désigne plusieurs champs de la fenêtre « ${spec.title} » : ${spec.fields.map((x) => fieldKey(x, spec.fields)).join(', ')}.`);
      if (!f) continue;
      const v = convertField(f, raw);
      if (typeof v === 'object') throw new Error(`Fenêtre « ${spec.title} », ${fieldKey(f, spec.fields)} : ${v.error}.`);
      values[f.key] = v;
      given.add(f.key);
      bag.used.add(k);
    }
    bag.forms.push({ title: spec.title, keys: spec.fields.map((f) => fieldKey(f, spec.fields)) });
  }
  const parts = spec.fields.map((f) => {
    const opts = f.type === 'select' && f.options?.length && f.options.length <= 12 ? ` (${f.options.map((o) => o.label).join(' | ')})` : '';
    return `${fieldKey(f, spec.fields)}=${shown(f, values[f.key]!)}${given.has(f.key) ? '' : opts}`;
  });
  return { values, report: `Fenêtre « ${spec.title} » : ${parts.join(', ')}` };
}
