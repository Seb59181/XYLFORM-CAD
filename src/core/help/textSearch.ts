/**
 * Recherche plein texte en français pour l'aide par questions (hors ligne, sans IA).
 *
 * - normalisation : minuscules, sans accents, ligatures (œ, æ), apostrophes ;
 * - mots vides retirés (« comment », « je », « faire », « le »…) ;
 * - racinisation légère (exporter / export / exportation → export) ;
 * - synonymes (effacer ≈ supprimer, trou ≈ perçage, arrondir ≈ congé…) ;
 * - tolérance aux fautes de frappe (distance d'édition 1 ou 2 selon la longueur) et aux débuts de mots ;
 * - classement BM25 avec bonus pour le titre et les mots-clés.
 */

/** Minuscules sans accents ni ligatures. */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`]/g, "'");
}

/** Mots qui n'aident pas à trouver la réponse. */
const STOP = new Set(
  (
    'a au aux avec ce ces cet cette c ca comment d dans de des du elle en est et etre faire fait fais faut il ils j je l la le les leur lui m ma me mes moi mon n ne on ou par peut peux pouvoir pour possible puis puisje qu que quel quelle quelles quels qui quoi s sa se ses si son sur t ta te tes toi ton tu un une vous vos votre y ' +
    'est-ce estce veux voudrais aimerais souhaite dois doit svp merci bonjour stp avoir ai as avez sont the how to do what where why ' +
    'moyen facon maniere trouver trouve logiciel xylform cad aide'
  ).split(/\s+/),
);

/** Terminaisons retirées par la racinisation (de la plus longue à la plus courte). */
const SUFFIXES = [
  'issements', 'issement', 'ements', 'ement', 'ations', 'ation', 'atrices', 'atrice', 'ateurs', 'ateur', 'ables', 'able',
  'ances', 'ance', 'iques', 'ique', 'euses', 'euse', 'eurs', 'eur', 'ages', 'age', 'ions', 'ees', 'ee', 'ers', 'er', 'ez', 'es', 'e', 's', 'x',
];

/** Racine d'un mot déjà normalisé. Les mots courts (sigles, nombres) restent tels quels. */
export function stem(w: string): string {
  if (w.length <= 3 || /\d/.test(w)) return w;
  for (const suf of SUFFIXES) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      let r = w.slice(0, -suf.length);
      // perçage → perc, perce → perc ; doublement final (cotte, cotter) rare : ignoré
      if (r.endsWith('ll') || r.endsWith('tt') || r.endsWith('nn')) r = r.slice(0, -1);
      return r;
    }
  }
  return w;
}

/** Mots normalisés et racinisés, sans les mots vides. */
export function tokenize(s: string, keepStop = false): string[] {
  const out: string[] = [];
  for (const raw of fold(s).split(/[^a-z0-9]+/)) {
    if (!raw) continue;
    if (!keepStop && STOP.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

/**
 * Groupes de synonymes (forme libre, racinisés au chargement). Un mot d'un groupe cherche aussi
 * les autres mots du groupe, avec un poids moindre.
 */
const SYNONYMS: string[][] = [
  ['supprimer', 'effacer', 'enlever', 'retirer', 'gommer', 'detruire', 'suppression'],
  ['trou', 'percage', 'percer', 'alesage', 'taraudage', 'trous', 'perforer'],
  ['arrondir', 'arrondi', 'conge', 'raccord', 'raccorder', 'fillet'],
  ['chanfrein', 'chanfreiner', 'biseau', 'biseauter'],
  ['tourner', 'pivoter', 'rotation', 'orienter', 'rotater'],
  ['agrandir', 'reduire', 'echelle', 'redimensionner', 'taille', 'grossir', 'retrecir'],
  ['deplacer', 'bouger', 'deplacement', 'translater', 'glisser'],
  ['copier', 'dupliquer', 'copie', 'cloner'],
  ['miroir', 'symetrie', 'symetrique', 'retourner'],
  ['couleur', 'teinte', 'colorer', 'colorier', 'peindre'],
  ['calque', 'calques', 'couche', 'niveau'],
  ['texte', 'ecrire', 'ecriture', 'lettre', 'inscription', 'police'],
  ['cote', 'coter', 'cotation', 'dimension', 'dimensionner'],
  ['mesurer', 'mesure', 'distance', 'longueur', 'metre'],
  ['ouvrir', 'charger', 'lire', 'ouverture'],
  ['enregistrer', 'sauvegarder', 'sauver', 'sauvegarde'],
  ['annuler', 'defaire', 'retour', 'arriere', 'undo'],
  ['exporter', 'export', 'convertir', 'conversion'],
  ['imprimer', 'impression', 'imprimante', 'imprimable', 'trancheur', 'slicer'],
  ['plateau', 'lit', 'bed'],
  ['solide', 'volume', 'corps', '3d'],
  ['soustraire', 'soustraction', 'creuser', 'evider', 'difference', 'retrancher'],
  ['unir', 'union', 'fusionner', 'fusion', 'assembler', 'additionner'],
  ['extruder', 'extrusion', 'epaisseur', 'relief'],
  ['coque', 'vider', 'creux', 'paroi'],
  ['vis', 'boulon', 'ecrou', 'visserie', 'rondelle', 'insert'],
  ['filetage', 'filet', 'fileter', 'tarauder'],
  ['ressort', 'helice', 'spirale', 'helicoidal'],
  ['rendu', 'photo', 'photorealiste', 'realiste', 'image', 'rayon'],
  ['materiau', 'matiere', 'texture', 'aspect'],
  ['lumiere', 'eclairage', 'lampe', 'soleil', 'ambiance'],
  ['plan', 'feuille', 'cartouche', 'cadre'],
  ['pdf', 'tracer', 'traceur', 'papier'],
  ['zoom', 'zoomer', 'agrandir', 'loupe'],
  ['vue', 'camera', 'orbite', 'orbiter', 'perspective'],
  ['grille', 'quadrillage', 'carreau'],
  ['accrochage', 'accrocher', 'magnetisme', 'aimanter', 'snap', 'accrobj'],
  ['selectionner', 'selection', 'designer'],
  ['hachure', 'hachurer', 'remplir', 'remplissage', 'motif', 'aplat'],
  ['bloc', 'composant', 'symbole', 'groupe'],
  ['contrainte', 'parametrique', 'parametre', 'piloter', 'pilote', 'variable'],
  ['mettre', 'jour', 'version', 'update', 'nouvelle'],
  ['plantage', 'crash', 'plante', 'bloque', 'recuperer', 'perdu', 'secours'],
  ['raccourci', 'clavier', 'touche', 'shortcut'],
  ['2d', 'plat'],
  ['fermer', 'ferme', 'clore', 'joindre', 'boucler', 'contour'],
  ['decaler', 'parallele', 'offset', 'decalage'],
  ['couper', 'ajuster', 'trancher', 'scinder', 'decouper'],
  ['prolonger', 'allonger', 'etendre', 'rallonger'],
  ['aire', 'surface', 'superficie', 'perimetre'],
  ['masse', 'poids', 'volume', 'gramme'],
  ['cacher', 'masquer', 'isoler', 'invisible'],
  ['theme', 'sombre', 'clair', 'noir', 'blanc'],
  ['ia', 'intelligence', 'artificielle', 'assistant', 'chatbot', 'mcp', 'script'],
  ['metier', 'batiment', 'electricite', 'plomberie', 'chauffage', 'cvc', 'tuyau'],
  ['tole', 'tolerie', 'plier', 'pliage', 'deplier'],
  ['ligne', 'trait', 'segment', 'droite'],
  ['cercle', 'rond', 'disque'],
  ['rectangle', 'carre', 'cadre'],
  ['boite', 'cube', 'pave', 'parallelepipede'],
  ['cylindre', 'tube', 'rond'],
  ['stl', '3mf', 'obj'],
  ['dwg', 'dxf'],
  ['step', 'stp', 'iges', 'igs'],
];

/** Racine → racines synonymes. */
const SYN = (() => {
  const m = new Map<string, Set<string>>();
  for (const group of SYNONYMS) {
    const stems = [...new Set(group.map((w) => stem(fold(w))))];
    for (const s of stems) {
      const set = m.get(s) ?? new Set<string>();
      for (const o of stems) if (o !== s) set.add(o);
      m.set(s, set);
    }
  }
  return m;
})();

/** Distance d'édition (Damerau, transpositions comptées 1), arrêtée au-delà de `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = a.length, m = b.length;
  let prev2 = new Array<number>(m + 1).fill(0);
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = new Array<number>(m + 1);
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[m]!;
}

/** Texte d'un document de l'index, découpé en champs pondérés. */
export interface SearchFields {
  /** Titre (poids fort). */
  title: string;
  /** Mots-clés, questions types, noms de commandes (poids moyen). */
  keys?: string;
  /** Corps du texte (poids normal). */
  body?: string;
  /** Multiplicateur du score (0,5 pour les notes de version, 1,3 pour les questions fréquentes…). */
  boost?: number;
  /** Mots exacts qui valent une correspondance très forte (noms de commande). */
  exact?: string[];
  /** Questions types : une question proche de l'une d'elles reçoit un bonus. */
  phrases?: string[];
}

export interface SearchHit<T> {
  item: T;
  score: number;
  /** Mots de la question retrouvés (racines). */
  matched: string[];
}

const W_TITLE = 3, W_KEYS = 2, W_BODY = 1;
const K1 = 1.2, B = 0.35;

/** Index de recherche plein texte. */
export class TextIndex<T> {
  private docs: { item: T; tf: Map<string, number>; len: number; boost: number; exact: Set<string>; phrases: Set<string>[] }[] = [];
  /** Mots tels qu'écrits dans les textes (normalisés) → racine : sert aux fautes de frappe. */
  private words = new Map<string, string>();
  private df = new Map<string, number>();
  private avgLen = 1;

  constructor(entries: { item: T; fields: SearchFields }[]) {
    let total = 0;
    for (const { item, fields } of entries) {
      const tf = new Map<string, number>();
      const add = (text: string | undefined, w: number) => {
        if (!text) return;
        for (const raw of fold(text).split(/[^a-z0-9]+/)) {
          if (!raw || STOP.has(raw)) continue;
          const t = stem(raw);
          tf.set(t, (tf.get(t) ?? 0) + w);
          if (raw.length >= 3 && !/\d/.test(raw)) this.words.set(raw, t);
        }
      };
      add(fields.title, W_TITLE);
      add(fields.keys, W_KEYS);
      add(fields.body, W_BODY);
      let len = 0;
      for (const v of tf.values()) len += v;
      total += len;
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ item, tf, len: Math.max(1, len), boost: fields.boost ?? 1, exact: new Set((fields.exact ?? []).map(fold)), phrases: (fields.phrases ?? []).map((p) => new Set(tokenize(p))) });
    }
    this.avgLen = this.docs.length ? total / this.docs.length : 1;
  }

  get size(): number {
    return this.docs.length;
  }

  /** Termes de l'index proches d'un mot de la question (synonymes, fautes de frappe, début de mot). */
  private near(t: string, raw: string): { term: string; w: number }[] {
    const best = new Map<string, number>();
    const put = (term: string, w: number) => {
      if (this.df.has(term) && w > (best.get(term) ?? 0)) best.set(term, w);
    };
    put(t, 1);
    for (const s of SYN.get(t) ?? []) put(s, 0.6);
    if (raw.length >= 4 && !/\d/.test(raw)) {
      const max = raw.length >= 8 ? 2 : 1;
      for (const [w, term] of this.words) {
        if (term === t) continue;
        if (w.length >= raw.length + 2 && w.startsWith(raw)) put(term, 0.5);
        else if (Math.abs(w.length - raw.length) <= max && w[0] === raw[0] && editDistance(raw, w, max) <= max) put(term, 0.75);
      }
    }
    return [...best].map(([term, w]) => ({ term, w }));
  }

  /** Documents classés pour une question ; `limit` premiers. */
  search(question: string, limit = 8): SearchHit<T>[] {
    const words = fold(question).split(/[^a-z0-9]+/).filter(Boolean);
    const raw = new Map<string, string>();
    for (const w of words) {
      if (STOP.has(w)) continue;
      const t = stem(w);
      if ((raw.get(t)?.length ?? 0) < w.length) raw.set(t, w);
    }
    const qTokens = [...raw.keys()];
    if (!qTokens.length) return [];
    const N = this.docs.length;
    const expanded = qTokens.map((t) => ({ t, near: this.near(t, raw.get(t)!) }));
    const hits: SearchHit<T>[] = [];
    for (const d of this.docs) {
      let score = 0;
      const matched: string[] = [];
      for (const { t, near } of expanded) {
        let best = 0;
        for (const { term, w } of near) {
          const f = d.tf.get(term);
          if (!f) continue;
          const idf = Math.log(1 + (N - this.df.get(term)! + 0.5) / (this.df.get(term)! + 0.5));
          const s = (w * idf * (f * (K1 + 1))) / (f + K1 * (1 - B + (B * d.len) / this.avgLen));
          if (s > best) best = s;
        }
        if (best > 0) {
          score += best;
          matched.push(t);
        }
      }
      for (const w of words) if (d.exact.has(w)) score += 6;
      if (score && d.phrases.length) {
        let sim = 0;
        for (const p of d.phrases) {
          let inter = 0;
          for (const t of matched) if (p.has(t)) inter++;
          sim = Math.max(sim, inter / (p.size + qTokens.length - inter));
        }
        score += 6 * sim;
      }
      if (!score) continue;
      // couverture : une réponse qui reprend tous les mots de la question passe devant
      score *= d.boost * (0.5 + (0.5 * matched.length) / qTokens.length);
      hits.push({ item: d.item, score, matched });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }
}
