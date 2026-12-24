/**
 * Règles d'implantation d'un logement, pièce par pièce : équipement électrique minimal
 * (NF C 15-100 : prises, points lumineux, commandes, RJ45, TV, circuits spécialisés, DAAF) et
 * ventilation / chauffage (extraction dans les pièces de service, entrées d'air dans les pièces
 * principales, un émetteur par pièce chauffée), avec hauteurs de pose et emplacements conseillés.
 * Sert à l'assistant IA (outil d'implantation) et au contrôle d'un plan équipé (IMPLANTATION).
 * Règles usuelles résumées : vérifier avec les textes en vigueur pour une installation réelle.
 */
import type { DeviceType } from './types';

/** Ce qu'on compte dans une pièce : appareils électriques et équipements CVC. */
export type LayoutKind =
  | 'socket'
  | 'worktopSocket'
  | 'socket20'
  | 'socket32'
  | 'light'
  | 'switch'
  | 'rj45'
  | 'tv'
  | 'daaf'
  | 'panel'
  | 'extract'
  | 'airInlet'
  | 'emitter';

export const LAYOUT_LABELS: Record<LayoutKind, string> = {
  socket: 'Prise de courant 16 A',
  worktopSocket: 'Prise de courant 16 A au-dessus du plan de travail',
  socket20: 'Prise spécialisée 20 A',
  socket32: 'Sortie cuisson 32 A',
  light: 'Point lumineux (DCL)',
  switch: 'Commande d’éclairage (interrupteur, va-et-vient, poussoir)',
  rj45: 'Prise de communication RJ45',
  tv: 'Prise TV',
  daaf: 'Détecteur de fumée (DAAF)',
  panel: 'Tableau de répartition (GTL)',
  extract: 'Bouche d’extraction VMC',
  airInlet: 'Entrée d’air',
  emitter: 'Émetteur de chauffage',
};

/** Mots à donner à la recherche de la bibliothèque pour trouver le symbole. */
export const LAYOUT_SEARCH: Record<LayoutKind, string> = {
  socket: 'prise courant',
  worktopSocket: 'prise courant',
  socket20: 'prise specialisee',
  socket32: '32 A',
  light: 'DCL',
  switch: 'interrupteur',
  rj45: 'RJ45',
  tv: 'prise TV',
  daaf: 'DAAF',
  panel: 'tableau',
  extract: 'bouche',
  airInlet: 'entree air',
  emitter: 'radiateur',
};

/** Appareil électrique compté pour chaque élément (symboles marqués d'un appareil). */
const DEVICE_OF: Partial<Record<LayoutKind, DeviceType[]>> = {
  socket: ['socket'],
  worktopSocket: ['socket'],
  socket20: ['socket20'],
  socket32: ['socket32'],
  light: ['light'],
  switch: ['switch', 'twoWay'],
  rj45: ['rj45'],
  tv: ['tv'],
  panel: ['panel'],
  emitter: ['heater'],
};

export interface LayoutItem {
  kind: LayoutKind;
  what: string;
  /** Nombre minimal. */
  count: number;
  /** Hauteur de pose conseillée (axe au-dessus du sol fini, mm) ; absent = au plafond. */
  heightMm?: number;
  /** Où le poser. */
  where: string;
  /** Exigence (obligatoire) ou conseil. */
  required: boolean;
}

/** Pièces principales (RJ45, entrées d'air, détection) et pièces de service (extraction). */
export const MAIN_ROOMS = ['sejour', 'sejourcuisine', 'chambre', 'bureau'];
export const SERVICE_ROOMS = ['cuisine', 'sejourcuisine', 'sdb', 'wc', 'cellier'];

const H = { socket: 300, worktop: 1100, switch: 1100, rj45: 300, tv: 300, extract: 2400, inlet: 2100, emitter: 150, panel: 1300 };

const it = (kind: LayoutKind, count: number, where: string, heightMm?: number, required = true): LayoutItem => ({ kind, what: LAYOUT_LABELS[kind], count, where, required, ...(heightMm !== undefined ? { heightMm } : {}) });

/** Équipement d'une pièce selon son usage (ids de ROOM_USAGES) et son aire (m²). */
export function roomRules(usage: string, areaM2: number): LayoutItem[] {
  const light = it('light', 1, 'au plafond, au centre de la pièce (ou en applique murale à 2,00 m)');
  const sw = (n = 1) => it('switch', n, 'à l’entrée, côté poignée de la porte, à 0,20 m environ du chambranle ; une commande à chaque accès (va-et-vient)', H.switch);
  const emitter = it('emitter', 1, 'sous la fenêtre (ou sur le mur le plus froid), à 0,15 m du sol', H.emitter);
  const inlets = (n: number) => it('airInlet', n, 'en partie haute des menuiseries ou des murs extérieurs, à 1,80 m au moins', H.inlet);
  switch (usage) {
    case 'sejour':
      return [
        it('socket', Math.min(7, Math.max(5, Math.ceil(areaM2 / 4))), 'réparties sur le pourtour (une par 4 m², 5 au minimum, 7 suffisent), dont une près de l’emplacement TV et une près de l’entrée', H.socket),
        light,
        sw(),
        it('rj45', 1, 'près de l’emplacement TV (une seconde près du coin bureau est conseillée)', H.rj45),
        it('tv', 1, 'à l’emplacement TV, à côté d’une prise de courant et de la RJ45', H.tv),
        inlets(areaM2 > 25 ? 2 : 1),
        emitter,
      ];
    case 'sejourcuisine': {
      // séjour (aire hors coin cuisine, 8 m² comptés pour la cuisine) + cuisine ouverte
      const living = Math.max(0, areaM2 - 8);
      return [
        it('socket', Math.min(7, Math.max(5, Math.ceil(living / 4))) + 2, 'réparties sur le pourtour du séjour (une par 4 m², 5 au minimum, 7 suffisent), plus 2 hors plan de travail côté cuisine (réfrigérateur, hotte)', H.socket),
        it('worktopSocket', 4, 'au-dessus du plan de travail, pas au-dessus de l’évier ni des plaques', H.worktop),
        it('socket32', 1, 'sortie de câble derrière l’emplacement des plaques de cuisson', 120),
        it('socket20', 2, 'lave-vaisselle et four', H.socket),
        it('light', 2, 'au plafond : un au centre du séjour, un au-dessus de la cuisine'),
        sw(),
        it('rj45', 1, 'près de l’emplacement TV', H.rj45),
        it('tv', 1, 'à l’emplacement TV, à côté d’une prise de courant et de la RJ45', H.tv),
        it('extract', 1, 'bouche d’extraction cuisine en partie haute, près de la hotte, loin des entrées d’air', H.extract),
        inlets(living > 25 ? 2 : 1),
        emitter,
      ];
    }
    case 'chambre':
    case 'bureau':
      return [
        it('socket', 3, usage === 'chambre' ? 'une de chaque côté du lit et une près de l’entrée ou du bureau' : 'près du poste de travail et réparties sur le pourtour', H.socket),
        light,
        sw(),
        it('rj45', 1, usage === 'chambre' ? 'près d’une prise de courant, côté bureau ou TV' : 'au poste de travail', H.rj45),
        inlets(1),
        emitter,
      ];
    case 'cuisine':
      return areaM2 > 4
        ? [
            it('worktopSocket', 4, 'au-dessus du plan de travail, pas au-dessus de l’évier ni des plaques', H.worktop),
            it('socket', 2, 'hors plan de travail (réfrigérateur, hotte…)', H.socket),
            it('socket32', 1, 'sortie de câble derrière l’emplacement des plaques de cuisson', 120),
            it('socket20', 2, 'lave-vaisselle et four (le 3e circuit spécialisé du logement va souvent au lave-linge)', H.socket),
            light,
            sw(),
            it('extract', 1, 'bouche d’extraction cuisine en partie haute (à 1,80 m au moins), loin de l’entrée d’air, de préférence près de la hotte', H.extract),
            emitter,
          ]
        : [
            it('worktopSocket', 3, 'au-dessus du plan de travail (cuisine de 4 m² au plus)', H.worktop),
            it('socket32', 1, 'sortie de câble derrière l’emplacement des plaques de cuisson', 120),
            light,
            sw(),
            it('extract', 1, 'bouche d’extraction cuisine en partie haute', H.extract),
          ];
    case 'sdb':
      return [
        it('socket', 1, 'hors des volumes 0, 1 et 2 (à 0,60 m au moins de la baignoire ou de la douche)', 1000),
        light,
        sw(),
        it('extract', 1, 'bouche d’extraction salle de bains en partie haute, au-dessus ou près de la douche ou de la baignoire', H.extract),
        it('emitter', 1, 'sèche-serviettes hors des volumes 0 et 1', 900),
      ];
    case 'wc':
      return [light, sw(), it('extract', 1, 'bouche d’extraction WC en partie haute, au-dessus de la cuvette', H.extract)];
    case 'circulation':
      return [
        ...(areaM2 >= 4 ? [it('socket', 1, 'près de l’entrée', H.socket)] : []),
        light,
        sw(),
        it('daaf', 1, 'au plafond de la circulation qui dessert les chambres, à 0,50 m au moins des murs et des luminaires', undefined, false),
      ];
    case 'cellier':
      return [it('socket20', 1, 'lave-linge ou sèche-linge', H.socket), it('socket', 1, 'sur le pourtour', H.socket), light, sw()];
    case 'garage':
      return [it('socket', 1, 'sur le pourtour', H.socket, false), light, sw()];
    // parties communes d'un immeuble : équipées par le lot des communs, pas par le logement
    case 'commun':
      return [];
    default:
      return [light, sw()];
  }
}

/** Exigences du logement entier (et non d'une pièce). */
export function dwellingRules(habitableM2: number, mainRooms: number): LayoutItem[] {
  return [
    it('panel', 1, 'dans la gaine technique logement (GTL), près de l’entrée ; organes de commande entre 1,00 et 1,80 m', H.panel),
    it('daaf', 1, 'au moins un par logement (un par niveau), dans la circulation qui dessert les chambres'),
    it('socket20', 3, 'trois circuits spécialisés au moins : lave-linge, lave-vaisselle, four (ou sèche-linge, congélateur)', H.socket),
    it('socket32', 1, 'une sortie cuisson 32 A', 120),
    it('tv', habitableM2 > 35 ? 2 : 1, habitableM2 > 35 ? 'séjour et une chambre (logement de plus de 35 m²)' : 'séjour', H.tv),
    it('rj45', mainRooms, 'une par pièce principale (séjour, chambres, bureau)', H.rj45),
  ];
}

/** Équipement posé, rapporté à un élément compté. */
export interface LayoutPlaced {
  at: { x: number; y: number };
  kinds: LayoutKind[];
}

/**
 * Éléments comptés pour un symbole posé : d'après l'appareil électrique qu'il porte, sinon
 * d'après le nom, le type et les mots-clés de son symbole de bibliothèque.
 */
export function layoutKinds(device: DeviceType | undefined, symbol?: { name: string; type?: string; tags?: string[] }): LayoutKind[] {
  const out = new Set<LayoutKind>();
  if (device) for (const [k, ds] of Object.entries(DEVICE_OF) as [LayoutKind, DeviceType[]][]) if (ds.includes(device) && k !== 'worktopSocket') out.add(k);
  if (symbol) {
    const t = fold(`${symbol.name} ${symbol.type ?? ''} ${(symbol.tags ?? []).join(' ')}`);
    const n = fold(symbol.name);
    if (/\bdaaf\b|detecteur de fumee/.test(t)) out.add('daaf');
    if (/\bbouche\b/.test(n) && !/liaison|coupe feu/.test(n)) out.add('extract');
    if (/entree d.?air/.test(n)) out.add('airInlet');
    if (/\bradiateur|seche serviette|emetteur|convecteur|plancher chauffant/.test(n)) out.add('emitter');
    if (!device) {
      if (/\bprise\b.*\b(2p ?\+ ?t|de courant|16 ?a)\b/.test(n)) out.add('socket');
      if (/\brj ?45\b/.test(n)) out.add('rj45');
      if (/\bprise tv\b/.test(n)) out.add('tv');
      if (/\bdcl\b|point lumineux/.test(n)) out.add('light');
      if (/\binter(rupteur)?\b|va et vient|variateur/.test(n)) out.add('switch');
    }
  }
  return [...out];
}

export interface RoomCheck {
  room: string;
  usage: string;
  areaM2: number;
  /** Ce qui manque (exigences seulement). */
  missing: { kind: LayoutKind; what: string; have: number; need: number }[];
  /** Ce qui est posé, par élément compté. */
  have: Partial<Record<LayoutKind, number>>;
}

/** Contrôle d'un plan équipé : chaque pièce, puis le logement. */
export function checkLayout(
  rooms: { name: string; usage: string; areaM2: number; contains: (p: { x: number; y: number }) => boolean }[],
  placed: LayoutPlaced[],
): { rooms: RoomCheck[]; dwelling: { kind: LayoutKind; what: string; have: number; need: number }[] } {
  const out: RoomCheck[] = [];
  for (const r of rooms) {
    const here = placed.filter((p) => r.contains(p.at));
    const have: Partial<Record<LayoutKind, number>> = {};
    for (const p of here) for (const k of p.kinds) have[k] = (have[k] ?? 0) + 1;
    const rules = roomRules(r.usage, r.areaM2);
    const missing: RoomCheck['missing'] = [];
    // les prises du plan de travail comptent dans les prises, pas l'inverse
    const worktop = rules.find((x) => x.kind === 'worktopSocket')?.count ?? 0;
    for (const rule of rules) {
      if (!rule.required) continue;
      let n = have[rule.kind] ?? 0;
      if (rule.kind === 'worktopSocket') n = have.socket ?? 0;
      if (rule.kind === 'socket' && worktop) n = Math.max(0, (have.socket ?? 0) - worktop);
      if (n < rule.count) missing.push({ kind: rule.kind, what: rule.what, have: n, need: rule.count });
    }
    out.push({ room: r.name, usage: r.usage, areaM2: r.areaM2, missing, have });
  }
  const total = (k: LayoutKind) => placed.reduce((s, p) => s + (p.kinds.includes(k) ? 1 : 0), 0);
  const habitable = rooms.filter((r) => r.usage !== 'garage').reduce((s, r) => s + r.areaM2, 0);
  const main = rooms.filter((r) => MAIN_ROOMS.includes(r.usage)).length;
  const dwelling = rooms.length
    ? dwellingRules(habitable, main)
        .filter((d) => d.required && d.count > 0)
        .map((d) => ({ kind: d.kind, what: d.what, have: total(d.kind), need: d.count }))
        .filter((d) => d.have < d.need)
    : [];
  return { rooms: out, dwelling };
}

/** Texte comparé sans accents ni casse, ponctuation lue comme des espaces. */
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’'_\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const mm = (v: number) => `${String(v / 1000).replace('.', ',')} m`;

/** Une ligne lisible par élément (texte de l'outil IA et de la commande). */
export function ruleLine(r: LayoutItem): string {
  return `${r.count} × ${r.what}${r.heightMm !== undefined ? ` à ${mm(r.heightMm)}` : ''} — ${r.where}${r.required ? '' : ' (conseillé)'} [recherche : « ${LAYOUT_SEARCH[r.kind]} »]`;
}
