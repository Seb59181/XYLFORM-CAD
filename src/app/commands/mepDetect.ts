/**
 * Module métier — lecture d'un plan d'architecte et implantation automatique :
 *   DETECTERPLAN : murs, portes, fenêtres et pièces reconnus sur un DWG/DXF ouvert (ou un fond de
 *                  plan), créés en objets métier colorés pour vérification ;
 *   IMPLANTERAUTO : équipements électriques et CVC posés pièce par pièce selon les règles
 *                  d'implantation (symboles des bibliothèques, sinon symboles du module métier).
 */
import type { Vec3 } from '../../core/commands';
import type { Entity, NewEntity } from '../../core/document/Document';
import { defaultRoom, openingSymbol, usageOf, wallOutline } from '../../core/mep/building';
import { DEVICES, deviceSymbol } from '../../core/mep/elec';
import { OPENING_U, PAROIS, uValue } from '../../core/mep/parois';
import { detectPlan, detectPlanAuto, inPoly, layerRole, planSourceOf, type DetectResult, type LayerRole, type PlanSource } from '../../core/mep/planDetect';
import { roomPoses, type AutoRoom, type Need } from '../../core/mep/autoLayout';
import { checkLayout, dwellingRules, LAYOUT_LABELS, layoutKinds, MAIN_ROOMS, roomRules, type LayoutKind, type LayoutPlaced } from '../../core/mep/layoutRules';
import type { DeviceType, OpeningInfo, OpeningType, RoomInfo, WallInfo } from '../../core/mep/types';
import { underlayEntities } from '../../core/entities/underlay';
import { libraries, loadLibraries } from '../biblio';
import type { BiblioFamily, BiblioLibrary } from '../../core/biblio/library';
import type { AppHost } from '../AppHost';
import { placeFamilyAt } from './biblio';
import { getKeyword, getPoint, getPointOrKeyword, kw, selectObjects } from './helpers';
import { attachOpenings, layer, LAYERS, mepCmd, mepObjects, mmPerUnit, updateDeviceLabel, updateRoomLabel, type Insert, type Poly } from './mepCommon';
import { layoutPlaced, layoutText } from './mepLayout';

const fr = (x: number, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');

/** Unités ($INSUNITS) ↔ millimètres par unité. */
const UNIT_OF_MM: Record<number, number> = { 1: 4, 10: 5, 1000: 6 };
const UNIT_LABEL: Record<number, string> = { 1: 'mm', 10: 'cm', 1000: 'm' };

/** Couleurs de vérification. */
const COLORS = {
  ext: '#ff6b6b',
  int: '#7aa2ff',
  lnc: '#66bb6a',
  door: '#e040fb',
  window: '#00e5ff',
  frenchWindow: '#40c4ff',
  unnamed: '#ff9800',
} as const;
const USAGE_COLORS: Record<string, string> = {
  sejour: '#ffd54f',
  sejourcuisine: '#ffca28',
  chambre: '#81c784',
  cuisine: '#ffb74d',
  sdb: '#4fc3f7',
  wc: '#4dd0e1',
  bureau: '#aed581',
  circulation: '#ce93d8',
  cellier: '#a1887f',
  garage: '#90a4ae',
  commun: '#b0bec5',
  autre: '#e0e0e0',
};

// ---------------------------------------------------------------------------------------------
// Lecture du plan
// ---------------------------------------------------------------------------------------------

/** Objets du dessin et des fonds de plan / blocs, ramenés dans le repère du dessin. */
function* sourceEntities(app: AppHost): Generator<Entity> {
  const walk = function* (e: Entity, depth: number): Generator<Entity> {
    if (e.type !== 'UNDERLAY') return yield e;
    const def = app.doc.underlays[e.ref];
    if (!def?.entities || !def.loaded || depth > 4 || (def.kind !== 'dwg' && def.kind !== 'dxf' && def.kind !== 'block')) return;
    for (const sub of underlayEntities(e, def)) yield* walk(sub, depth + 1);
  };
  for (const e of app.visible()) {
    if (e.mep) continue;
    yield* walk(e, 0);
  }
}

function firstPoint(e: Entity): { x: number; y: number } | null {
  switch (e.type) {
    case 'LINE':
      return e.start;
    case 'POLYLINE':
      return e.points[0] ?? null;
    case 'ARC':
    case 'CIRCLE':
    case 'ELLIPSE':
      return e.center;
    case 'TEXT':
      return e.position;
    case 'SPLINE':
      return e.fitPoints[0] ?? null;
    default:
      return null;
  }
}

/** Traits, arcs et textes à lire (dans une zone si `zone`). */
export function planSource(app: AppHost, zone?: { x0: number; y0: number; x1: number; y1: number }): PlanSource {
  const keep = function* () {
    for (const e of sourceEntities(app)) {
      if (zone) {
        const p = firstPoint(e);
        if (!p || p.x < zone.x0 || p.x > zone.x1 || p.y < zone.y0 || p.y > zone.y1) continue;
      }
      yield e;
    }
  };
  return planSourceOf(keep());
}

/** Lecture automatique (commande et outils). */
export function readPlan(app: AppHost, opts: { zone?: { x0: number; y0: number; x1: number; y1: number }; roles?: Record<string, LayerRole>; mmPerUnit?: number } = {}): DetectResult {
  const src = planSource(app, opts.zone);
  if (opts.mmPerUnit) return detectPlan(src, { mmPerUnit: opts.mmPerUnit, ...(opts.roles ? { roles: opts.roles } : {}) });
  return detectPlanAuto(src, mmPerUnit(app), opts.roles);
}

/** Objets d'une lecture précédente (et leurs étiquettes). */
function autoObjects(app: AppHost): string[] {
  const out = new Set<string>();
  for (const e of app.doc.all()) {
    const m = e.mep as { auto?: boolean } | undefined;
    if (m?.auto) out.add(e.handle);
  }
  for (const e of app.doc.all()) if (e.mep?.kind === 'label' && out.has(e.mep.of)) out.add(e.handle);
  return [...out];
}

/** Crée les objets métier d'une lecture ; renvoie le nombre d'objets par nature. */
export function createDetected(app: AppHost, r: DetectResult): { walls: number; openings: number; rooms: number } {
  const h = (mm: number) => mm / r.mmPerUnit;
  const extWall = PAROIS[0]!, intWall = PAROIS.find((p) => /cloison/i.test(p.name)) ?? PAROIS[0]!;
  const wallHandles: string[] = [];
  let nOpen = 0;
  app.doc.transaction('Lecture du plan', () => {
    const wl = layer(app, LAYERS.walls), ol = layer(app, LAYERS.openings), rl = layer(app, LAYERS.rooms);
    for (const w of r.walls) {
      const p = w.side === 'int' ? intWall : extWall;
      const info: WallInfo = { kind: 'wall', height: h(2500), side: w.side, U: uValue(p, w.side === 'int'), compo: p.name, auto: true };
      const a = { ...w.a, z: 0 }, b = { ...w.b, z: 0 };
      wallHandles.push(app.addEntity({ type: 'POLYLINE', points: wallOutline({ a, b, thickness: w.thickness }), closed: true, layer: wl, color: COLORS[w.side], mep: info }));
    }
    for (const o of r.openings) {
      if (o.type === 'passage') continue;
      const w = r.walls[o.wall]!;
      const geom = { a: { ...w.a, z: 0 }, b: { ...w.b, z: 0 }, thickness: w.thickness };
      const type = o.type as OpeningType;
      const sym = openingSymbol(geom, { type, at: o.at, width: o.width, swing: o.swing });
      const info: OpeningInfo = {
        kind: 'opening',
        type,
        height: h(type === 'window' ? 1150 : type === 'door' ? 2040 : 2150),
        sill: h(type === 'window' ? 1000 : 0),
        U: OPENING_U[type],
        ...(type === 'door' ? { swing: o.swing } : {}),
        auto: true,
      };
      app.addEntity({ type: 'POLYLINE', points: sym.points, bulges: sym.bulges, closed: false, layer: ol, color: COLORS[type], mep: info });
      nOpen++;
    }
    let n = mepObjects(app).rooms.length;
    let unnamed = 0;
    for (const room of r.rooms) {
      n++;
      const base = defaultRoom(room.usage, n);
      const name = room.unnamed ? `Pièce à nommer ${++unnamed}` : room.name;
      const info: RoomInfo = { ...base, name, height: h(2500), auto: true };
      const pts = room.pts.map((p) => ({ x: p.x, y: p.y, z: 0 }));
      const handle = app.addEntity({ type: 'POLYLINE', points: pts, closed: true, layer: rl, color: room.unnamed ? COLORS.unnamed : (USAGE_COLORS[room.usage] ?? USAGE_COLORS.autre), mep: info });
      updateRoomLabel(app, { handle, points: pts, info });
    }
  });
  return { walls: wallHandles.length, openings: nOpen, rooms: r.rooms.length };
}

const detect = mepCmd(
  'MEPDETECT',
  'DETECTERPLAN',
  ['RECONNAITREPLAN', 'DETECTERPIECES', 'LECTUREPLAN'],
  'Lit un plan d’architecte (DWG/DXF ouvert ou fond de plan) : murs (traits parallèles des calques de murs), portes, fenêtres, pièces fermées au droit des portes, noms et usages lus sur le plan ; résultat en couleur à vérifier, puis IMPLANTERAUTO',
  async (ctx, app) => {
    let roles: Record<string, LayerRole> | undefined;
    let unit = 0; // 0 = automatique
    let zone: { x0: number; y0: number; x1: number; y1: number } | undefined;
    for (;;) {
      const r = await getPointOrKeyword(ctx, `Premier coin de la zone à lire, Entrée pour tout le dessin (unité : ${unit ? UNIT_LABEL[unit] : 'automatique'})`, {
        allowNone: true,
        noRubberBand: true,
        keywords: [kw('Layers', 'Calques', 'C', 'Désigner les calques des murs'), kw('Unit', 'Unité', 'U', 'mm, cm ou m (automatique par défaut)')],
      });
      if (r.keyword === 'Layers') {
        const hs = await selectObjects(ctx, 'Désignez un trait de chaque calque de murs (cloisons comprises)', undefined, true);
        const chosen = new Set(hs.map((x) => app.doc.get(x)?.layer).filter((x): x is string => !!x));
        if (!chosen.size) continue;
        roles = {};
        for (const l of app.doc.layers) roles[l.name] = chosen.has(l.name) ? 'wall' : layerRole(l.name) === 'wall' ? 'other' : layerRole(l.name);
        ctx.print(`Calques des murs : ${[...chosen].join(', ')}.`);
        continue;
      }
      if (r.keyword === 'Unit') {
        const u = await getKeyword(ctx, 'Unité du plan', [kw('Auto', 'Automatique', 'A'), kw('Mm', 'mm', 'MM'), kw('Cm', 'cm', 'CM'), kw('M', 'm', 'M')], 'Auto');
        unit = u === 'Mm' ? 1 : u === 'Cm' ? 10 : u === 'M' ? 1000 : 0;
        continue;
      }
      if (r.point) {
        const a = r.point;
        const b = await getPoint(ctx, 'Coin opposé', {
          basePoint: a,
          noRubberBand: true,
          preview: (p) => [[a, { x: p.x, y: a.y, z: a.z }, p, { x: a.x, y: p.y, z: a.z }, a]],
        });
        zone = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
      }
      break;
    }
    ctx.print('Lecture du plan…');
    await new Promise((res) => setTimeout(res, 0));
    const res = readPlan(app, { ...(zone ? { zone } : {}), ...(roles ? { roles } : {}), ...(unit ? { mmPerUnit: unit } : {}) });
    if (!res.walls.length && !res.rooms.length) {
      ctx.print('Aucun mur reconnu. Vérifiez que le plan est affiché (calques des murs visibles), ou désignez les calques des murs (option Calques), ou précisez l’unité (option Unité).');
      return;
    }
    const previous = autoObjects(app);
    if (previous.length) {
      const k = await getKeyword(ctx, 'Une lecture précédente est dans le dessin. La remplacer', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], 'Yes');
      if (k === 'Yes') app.doc.transaction('Lecture précédente retirée', () => previous.forEach((x) => app.doc.removeEntity(x)));
    }
    // unité du dessin réglée sur celle reconnue : aires, hauteurs et calculs justes
    const was = mmPerUnit(app);
    if (Math.abs(was - res.mmPerUnit) > 1e-9 && UNIT_OF_MM[res.mmPerUnit]) {
      app.sysvars.INSUNITS = UNIT_OF_MM[res.mmPerUnit]!;
      ctx.print(`Unité du plan : ${UNIT_LABEL[res.mmPerUnit]} (le fichier indiquait ${UNIT_LABEL[was] ?? 'une autre unité'}) : unités du dessin réglées en ${UNIT_LABEL[res.mmPerUnit]}.`);
    }
    const made = createDetected(app, res);
    const kinds = (t: string) => res.openings.filter((o) => o.type === t).length;
    const named = res.rooms.filter((x) => !x.unnamed);
    ctx.print(`Plan lu (${UNIT_LABEL[res.mmPerUnit] ?? res.mmPerUnit + ' mm'}) : ${made.walls} murs (${res.walls.filter((w) => w.side === 'ext').length} extérieurs), ${kinds('door')} portes, ${kinds('window') + kinds('frenchWindow')} fenêtres, ${kinds('passage')} passages, ${made.rooms} pièces dont ${named.length} nommées${res.exteriors.length ? `, ${res.exteriors.length} espace(s) extérieur(s) ignoré(s) (balcons, terrasses)` : ''}.`);
    ctx.print(`Calques des murs : ${res.wallLayers.slice(0, 12).join(', ')}${res.wallLayers.length > 12 ? '…' : ''}.`);
    for (const r of named.slice(0, 60)) ctx.print(`  ${r.name} — ${usageOf(r.usage).label}, ${fr(r.areaM2, 2)} m²${r.areaText !== undefined ? ` (plan : ${fr(r.areaText, 2)} m²)` : ''}`);
    if (named.length > 60) ctx.print(`  … et ${named.length - 60} autres.`);
    if (res.rooms.length > named.length) ctx.print(`${res.rooms.length - named.length} pièce(s) sans nom (en orange) : LOCAL dans la pièce pour la nommer et choisir son usage, ou EFFACER.`);
    ctx.print('Couleurs : murs extérieurs en rouge, intérieurs en bleu, portes en violet, fenêtres en cyan, pièces par usage. Corrigez au besoin (LOCAL, MUR, PORTE, FENETRE, EFFACER), puis IMPLANTERAUTO.');
    const keep = await getKeyword(ctx, 'Garder le résultat', [kw('Keep', 'Garder', 'G'), kw('Cancel', 'Annuler', 'A', 'Retire les objets créés')], 'Keep');
    if (keep === 'Cancel') {
      const hs = autoObjects(app);
      app.doc.transaction('Lecture du plan annulée', () => hs.forEach((x) => app.doc.removeEntity(x)));
      ctx.print('Lecture retirée.');
    }
  },
);

// ---------------------------------------------------------------------------------------------
// Implantation automatique
// ---------------------------------------------------------------------------------------------

const ELEC: LayoutKind[] = ['socket', 'worktopSocket', 'socket20', 'socket32', 'light', 'switch', 'rj45', 'tv', 'daaf', 'panel'];
const CVC: LayoutKind[] = ['extract', 'airInlet', 'emitter'];

/** Appareil du module métier pour chaque élément (symbole de secours). */
const NATIVE: Partial<Record<LayoutKind, DeviceType>> = { socket: 'socket', worktopSocket: 'socket', socket20: 'socket20', socket32: 'socket32', light: 'light', switch: 'switch', rj45: 'rj45', tv: 'tv', panel: 'panel', emitter: 'heater' };
const SHORT: Partial<Record<LayoutKind, string>> = { extract: 'VMC', airInlet: 'EA', daaf: 'DAAF' };

/** Symbole de bibliothèque qui sert pour un élément (appareil électrique d'abord, puis nom et mots-clés). */
export function familyFor(kind: LayoutKind, libs: BiblioLibrary[] = libraries() ?? []): { lib: BiblioLibrary; family: BiblioFamily } | null {
  const k = kind === 'worktopSocket' ? 'socket' : kind;
  let best: { lib: BiblioLibrary; family: BiblioFamily; score: number } | null = null;
  for (const lib of libs)
    for (const family of lib.families) {
      if (!family.symbols.some((s) => s.entities.length)) continue;
      const kinds = layoutKinds(family.device, family);
      if (!kinds.includes(k as LayoutKind)) continue;
      const score = (family.device ? 10 : 0) - kinds.length - family.name.length / 100;
      if (!best || score > best.score) best = { lib, family, score };
    }
  return best ? { lib: best.lib, family: best.family } : null;
}

const implant = mepCmd(
  'MEPAUTOLAYOUT',
  'IMPLANTERAUTO',
  ['IMPLANTATIONAUTO', 'EQUIPERPIECES', 'EQUIPERAUTO'],
  'Pose automatiquement ce qui manque dans chaque pièce (LOCAL ou DETECTERPLAN) selon les règles d’implantation : prises, éclairage, commandes, RJ45, TV, DAAF, bouches VMC, entrées d’air, émetteurs ; symboles des bibliothèques, sinon ceux du module métier',
  async (ctx, app) => {
    const o = mepObjects(app);
    if (!o.rooms.length) throw new Error('Aucune pièce dans le dessin : DETECTERPLAN (plan d’architecte ouvert) ou LOCAL (clic dans chaque pièce).');
    const what = await getKeyword(ctx, 'Équiper', [kw('All', 'Tout', 'T', 'Électricité et CVC'), kw('Elec', 'Electricite', 'E'), kw('Hvac', 'Cvc', 'C', 'Ventilation et chauffage')], 'All');
    const allowed = new Set<LayoutKind>(what === 'Elec' ? ELEC : what === 'Hvac' ? CVC : [...ELEC, ...CVC]);
    await loadLibraries();
    const r = implantAuto(app, allowed);
    for (const line of r.lines) ctx.print(line);
    const after = layoutText(app, { controleSeul: true }).text.split('\n').filter((x) => /À compléter|point\(s\) à compléter|Plan complet|Équipement minimal complet/.test(x));
    const todo = after.filter((x) => x.startsWith('À compléter'));
    ctx.print(todo.length ? `Reste à compléter : ${todo.length} point(s) (IMPLANTATION C pour le détail).` : 'Contrôle : équipement minimal complet pour les règles contrôlées.');
  },
);

/** Implantation automatique : ce qui manque dans chaque pièce, puis les exigences du logement. */
export function implantAuto(app: AppHost, allowed: Set<LayoutKind>): { placed: number; lines: string[] } {
  const o = mepObjects(app);
  const u = mmPerUnit(app);
  const mm = (v: number) => v / u;
  const opens = attachOpenings(o.walls, o.openings).map((x) => {
    const w = o.walls.find((q) => q.handle === x.wall)!;
    const { a, b } = w.geom;
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const s = x.at + x.width / 2;
    return { type: x.info.type, c: { x: a.x + ((b.x - a.x) / L) * s, y: a.y + ((b.y - a.y) / L) * s }, w: x.width };
  });
  const placedBefore = layoutPlaced(app);
  const planned: LayoutPlaced[] = [];
  const rooms = o.rooms.map((r) => ({
    r,
    name: `${r.info.number ? r.info.number + ' ' : ''}${r.info.name}`,
    usage: r.info.usage,
    areaM2: (Math.abs(polySigned(r.points)) * u * u) / 1e6,
    contains: (p: { x: number; y: number }) => inPoly(p, r.points),
  }));
  const check = checkLayout(rooms, placedBefore);
  const poses: { kind: LayoutKind; at: Vec3; rot: number; heightMm?: number; ceiling?: boolean }[] = [];
  const near = (p: { x: number; y: number }, pts: { x: number; y: number }[]) => distToContour(p, pts) <= mm(450);
  rooms.forEach((room, i) => {
    const c = check.rooms[i]!;
    const need: Need[] = c.missing.filter((m) => allowed.has(m.kind)).map((m) => ({ kind: m.kind, count: m.need - m.have, heightMm: ruleHeight(room.usage, room.areaM2, m.kind) }));
    if (!need.length) return;
    const ar: AutoRoom = {
      pts: room.r.points,
      doors: opens.filter((x) => x.type === 'door' && near(x.c, room.r.points)),
      windows: opens.filter((x) => x.type !== 'door' && near(x.c, room.r.points)),
    };
    for (const p of roomPoses(ar, need, u)) {
      poses.push({ ...p, at: { x: p.at.x, y: p.at.y, z: room.r.points[0]?.z ?? 0 } });
      planned.push({ at: p.at, kinds: [p.kind] });
    }
  });
  // exigences du logement (tableau, DAAF, circuits spécialisés, TV) après les pièces
  const dwelling = checkLayout(rooms, [...placedBefore, ...planned]).dwelling.filter((d) => allowed.has(d.kind) && ['panel', 'daaf', 'socket20', 'tv'].includes(d.kind));
  for (const d of dwelling) {
    const prefer: Record<string, string[]> = { panel: ['circulation', 'cellier', 'sejour', 'sejourcuisine'], daaf: ['circulation', 'sejour', 'sejourcuisine'], socket20: ['cellier', 'cuisine', 'sejourcuisine', 'sdb'], tv: ['chambre', 'sejour', 'sejourcuisine'] };
    const pick = prefer[d.kind]!.map((us) => rooms.filter((x) => x.usage === us).sort((a, b) => b.areaM2 - a.areaM2)[0]).find(Boolean) ?? rooms.filter((x) => MAIN_ROOMS.includes(x.usage))[0] ?? rooms[0]!;
    const ar: AutoRoom = { pts: pick.r.points, doors: opens.filter((x) => x.type === 'door' && near(x.c, pick.r.points)), windows: opens.filter((x) => x.type !== 'door' && near(x.c, pick.r.points)) };
    for (const p of roomPoses(ar, [{ kind: d.kind, count: d.need - d.have, heightMm: ruleHeight(pick.usage, pick.areaM2, d.kind) }], u)) poses.push({ ...p, at: { x: p.at.x, y: p.at.y, z: pick.r.points[0]?.z ?? 0 } });
  }
  // pose : symbole de bibliothèque, sinon symbole du module métier
  const byKind = new Map<LayoutKind, typeof poses>();
  for (const p of poses) (byKind.get(p.kind) ?? byKind.set(p.kind, []).get(p.kind)!).push(p);
  const lines: string[] = [];
  const counts: string[] = [];
  let placed = 0;
  app.doc.transaction('Implantation automatique', () => {
    for (const [kind, list] of byKind) {
      const fam = familyFor(kind);
      const lift = (p: (typeof list)[number]) => ({ ...p.at, z: p.at.z + mm(p.heightMm ?? (p.ceiling ? 2500 : 0)) });
      if (fam) {
        const hs = placeFamilyAt(app, fam.lib, fam.family, list.map((p) => ({ at: lift(p), rot: p.rot })));
        for (const h of hs) {
          const e = app.doc.get(h);
          if (e?.mep) updateDeviceLabel(app, e as Insert);
        }
        placed += hs.length;
        counts.push(`${hs.length} × ${LAYOUT_LABELS[kind]} (« ${fam.family.name} »)`);
        continue;
      }
      const dev = NATIVE[kind];
      const r = mm(120);
      for (const p of list) {
        const at = lift(p);
        if (dev) {
          const s = deviceSymbol(dev, at, r);
          const cs = Math.cos(p.rot), sn = Math.sin(p.rot);
          const pts = s.points.map((q) => ({ x: at.x + (q.x - at.x) * cs - (q.y - at.y) * sn, y: at.y + (q.x - at.x) * sn + (q.y - at.y) * cs, z: q.z }));
          const h = app.addEntity({ type: 'POLYLINE', points: pts, bulges: s.bulges, closed: s.closed, layer: layer(app, LAYERS.elec), mep: { kind: 'device', device: dev, circuit: '', power: DEVICES[dev].power } });
          updateDeviceLabel(app, app.doc.get(h) as Poly);
        } else {
          // repère d'équipement (bouche, entrée d'air, détecteur) : cercle et sigle
          const k = 1;
          const pts = [{ x: at.x - r, y: at.y, z: at.z }, { x: at.x + r, y: at.y, z: at.z }];
          const lay = kind === 'daaf' ? layer(app, LAYERS.elec) : layer(app, ['Ventilation', '#56ccf2'] as const);
          app.addEntity({ type: 'POLYLINE', points: pts, bulges: [k, k], closed: true, layer: lay, mep: { kind: 'equipment', layout: kind } });
          app.addEntity({ type: 'TEXT', position: { x: at.x + r * 1.4, y: at.y, z: at.z }, height: r, text: SHORT[kind] ?? kind, rotation: 0, align: 'left', valign: 'middle', layer: lay });
        }
        placed++;
      }
      counts.push(`${list.length} × ${LAYOUT_LABELS[kind]} (symbole du module métier)`);
    }
  });
  lines.push(placed ? `${placed} équipement(s) posé(s) dans ${new Set(poses.map((p) => rooms.findIndex((x) => x.contains(p.at)))).size} pièce(s) :` : 'Rien à poser : chaque pièce a déjà son équipement minimal.');
  for (const c of counts) lines.push(`  ${c}`);
  if (placed) lines.push('Emplacements proposés selon les règles usuelles : déplacez au besoin (glisser-déposer), puis IMPLANTATION pour le contrôle.');
  return { placed, lines };
}

function polySigned(pts: { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    s += p.x * q.y - q.x * p.y;
  }
  return s / 2;
}

function distToContour(p: { x: number; y: number }, pts: { x: number; y: number }[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/** Hauteur de pose conseillée d'un élément dans une pièce. */
function ruleHeight(usage: string, areaM2: number, kind: LayoutKind): number | undefined {
  return roomRules(usage, areaM2).find((r) => r.kind === kind)?.heightMm ?? dwellingRules(areaM2, 1).find((r) => r.kind === kind)?.heightMm;
}

export const mepDetectCommands = [detect, implant];
