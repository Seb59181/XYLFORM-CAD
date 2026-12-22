/**
 * Module métier — ventilation et dimensionnement :
 *   GAINE        gaines de ventilation 3D (ronde ou rectangulaire, par réseau), raccordement aux
 *                gaines existantes ; les raccords (coudes, tés, réductions, transitions) sont
 *                trouvés par RACCORDS et dessinés en volume par MAQUETTE3D ;
 *   DIMENSIONNER diamètres des tuyaux et sections des gaines d'après le débit : vitesse, pertes de
 *                charge linéaires et singulières, diamètre conseillé, application en un clic.
 */
import type { CommandContext, Vec3 } from '../../core/commands';
import type { Entity, NewEntity } from '../../core/document/Document';
import { detectDuctFittings, DUCT_NETWORK_IDS, DUCT_NETWORKS, ductLayer, ductRadius, ROUND_SIZES, sectionLabel } from '../../core/mep/ducts';
import { detectFittings, pathLength, PIPE_SERIES, sizeLabel } from '../../core/mep/pipes';
import { DRAW_OFF, ductResult, gravityCapacity, heatingFlow, isGravity, pipeResult, probableFlow, sizeDuct, sizeGravity, sizePipe, ZETA_AIR, ZETA_WATER, type SizingResult } from '../../core/mep/sizing';
import type { DuctInfo, DuctNetwork, PipeInfo } from '../../core/mep/types';
import type { AppHost } from '../AppHost';
import { getDistance, getKeyword, getPointOrKeyword, kw, selectObjects } from './helpers';
import { makeTable, outputTable } from './mep';
import { fromMm, mepCmd, mepObjects, mepOf, toM } from './mepCommon';

const fr = (x: number, d = 2) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');

// ---------------------------------------------------------------------------------------------
// GAINE
// ---------------------------------------------------------------------------------------------

const ductSet: { network: DuctNetwork; shape: 'round' | 'rect'; w: number; h: number; height: number } = { network: 'SOU', shape: 'round', w: 160, h: 160, height: 2400 };

const ductInfo = (): DuctInfo => ({ kind: 'duct', network: ductSet.network, shape: ductSet.shape, w: ductSet.w, h: ductSet.shape === 'round' ? ductSet.w : ductSet.h });

async function ductParams(app: AppHost): Promise<void> {
  const v = await app.ui.form({
    title: 'Gaine de ventilation',
    intro: 'Hauteur : axe de la gaine au-dessus du plan de travail (en faux plafond, par exemple 2 400 mm). Section ronde (diamètre) ou rectangulaire (largeur × hauteur).',
    fields: [
      { key: 'network', label: 'Réseau', type: 'select', value: ductSet.network, options: DUCT_NETWORK_IDS.map((n) => ({ value: n, label: `${n} — ${DUCT_NETWORKS[n].label}` })) },
      { key: 'shape', label: 'Section', type: 'select', value: ductSet.shape, options: [{ value: 'round', label: 'Ronde' }, { value: 'rect', label: 'Rectangulaire' }] },
      { key: 'd', label: 'Diamètre (mm, ronde)', type: 'select', value: String(ductSet.shape === 'round' ? ductSet.w : 160), options: ROUND_SIZES.map((d) => ({ value: String(d), label: `Ø${d}` })) },
      { key: 'w', label: 'Largeur (mm, rectangulaire)', type: 'number', value: ductSet.shape === 'rect' ? ductSet.w : 400, min: 50, step: 50 },
      { key: 'h', label: 'Hauteur (mm, rectangulaire)', type: 'number', value: ductSet.shape === 'rect' ? ductSet.h : 200, min: 50, step: 50 },
      { key: 'height', label: 'Hauteur d’axe (mm)', type: 'number', value: ductSet.height, step: 50 },
    ],
  });
  if (!v) return;
  ductSet.network = v.network as DuctNetwork;
  ductSet.shape = v.shape === 'rect' ? 'rect' : 'round';
  if (ductSet.shape === 'round') ductSet.w = ductSet.h = Number(v.d) || 160;
  else (ductSet.w = Math.max(50, Number(v.w) || 400)), (ductSet.h = Math.max(50, Number(v.h) || 200));
  ductSet.height = Number(v.height) || 0;
}

/** Gaine existante sous un point (en plan, à moins de son encombrement) : altitude et données. */
function ductUnder(app: AppHost, p: Vec3): { z: number; info: DuctInfo } | null {
  for (const x of mepObjects(app).ducts) {
    const r = Math.max(fromMm(app, ductRadius(x.info)), 1e-6);
    for (let i = 1; i < x.points.length; i++) {
      const a = x.points[i - 1]!, b = x.points[i]!;
      const dx = b.x - a.x, dy = b.y - a.y;
      const L2 = dx * dx + dy * dy;
      const t = L2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
      if (Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)) <= r) return { z: a.z + (b.z - a.z) * t, info: x.info };
    }
  }
  return null;
}

const NETWORK_KW = DUCT_NETWORK_IDS.map((n) => kw(n, n, n, DUCT_NETWORKS[n].label));

const duct = mepCmd('MEPDUCT', 'GAINE', ['GAINES', 'CONDUIT', 'VENTILATION'], 'Gaine de ventilation 3D (soufflage, reprise, extraction, air neuf, rejet) : ronde ou rectangulaire, hauteur d’axe ; part d’une gaine existante en reprenant son réseau (piquage)', async (ctx, app) => {
  const params = kw('Settings', 'Paramètres', 'P', 'Réseau, section, hauteur');
  const net = kw('Network', 'Réseau', 'R', 'Soufflage, reprise, extraction…');
  const status = () => ctx.print(`Gaine ${ductSet.network} (${DUCT_NETWORKS[ductSet.network].label}), ${sectionLabel(ductInfo())}, hauteur ${ductSet.height} mm`);
  status();
  let start: Vec3;
  for (;;) {
    const r = await getPointOrKeyword(ctx, 'Point de départ (sur une gaine existante pour un piquage)', { keywords: [net, params] });
    if (r.keyword === 'Network') {
      ductSet.network = (await getKeyword(ctx, 'Réseau', NETWORK_KW, ductSet.network)) as DuctNetwork;
      status();
      continue;
    }
    if (r.keyword === 'Settings') {
      await ductParams(app);
      status();
      continue;
    }
    if (!r.point) return;
    const on = ductUnder(app, r.point);
    if (on) {
      ductSet.network = on.info.network;
      start = { ...r.point, z: on.z };
      ctx.print(`Piquage sur la gaine ${on.info.network} ${sectionLabel(on.info)}.`);
      status();
    } else start = { ...r.point, z: r.point.z + fromMm(app, ductSet.height) };
    break;
  }
  let pts: Vec3[] = [start];
  for (;;) {
    const last = pts[pts.length - 1]!;
    const r = await getPointOrKeyword(ctx, 'Point suivant, Entrée pour terminer', {
      basePoint: last,
      keywords: [kw('Vertical', 'Vertical', 'V', 'Montée ou descente verticale'), kw('Undo', 'annUler', 'U'), params],
      allowNone: true,
    });
    if (r.keyword === 'Settings') {
      await ductParams(app);
      continue;
    }
    if (r.keyword === 'Undo') {
      if (pts.length > 1) pts = pts.slice(0, -1);
      continue;
    }
    if (r.keyword === 'Vertical') {
      const dz = (await getDistance(ctx, 'Dénivelé (positif : monte, négatif : descend)', { allowNegative: true, allowZero: false })) as number;
      pts.push({ ...last, z: last.z + dz });
      continue;
    }
    if (!r.point) break;
    if (Math.hypot(r.point.x - last.x, r.point.y - last.y) < 1e-9) continue;
    pts.push({ ...r.point, z: last.z });
  }
  if (pts.length < 2) return;
  const info = ductInfo();
  app.addEntity({ type: 'POLYLINE', points: pts, closed: false, layer: app.doc.addLayer(ductLayer(info.network), DUCT_NETWORKS[info.network].color), mep: info });
  ctx.print(`Gaine ${info.network} ${sectionLabel(info)} : ${fr(pathLength(pts) * toM(app))} m. RACCORDS liste les coudes et tés, MAQUETTE3D la montre en volume.`);
});

// ---------------------------------------------------------------------------------------------
// DIMENSIONNER
// ---------------------------------------------------------------------------------------------

export interface SizingLine {
  handle: string;
  kind: 'pipe' | 'duct';
  network: string;
  /** Section actuelle et conseillée. */
  current: string;
  advised: string;
  /** Débit (l/h pour l'eau, m³/h pour l'air, l/s pour une évacuation). */
  flow: number;
  flowUnit: string;
  length: number;
  zeta: number;
  result: SizingResult | null;
  /** Vrai si la section actuelle convient. */
  ok: boolean;
  note: string;
  /** Section conseillée à appliquer (absente si inchangée ou introuvable). */
  apply?: { de?: number; ep?: number; w?: number; h?: number };
}

/** Somme des ζ des raccords d'un objet (tuyaux ou gaines) : chaque raccord compté pour chaque objet qui y arrive. */
function zetaOf(handle: string, fittings: { type: string; pipes?: string[]; ducts?: string[] }[], table: Record<string, number>): number {
  let z = 0;
  for (const f of fittings) if ((f.pipes ?? f.ducts ?? []).includes(handle)) z += table[f.type] ?? 0;
  return z;
}

/** Calcul de dimensionnement des tuyaux et gaines choisis (débits lus sur les objets). */
export function sizingStudy(app: AppHost, handles: string[]): SizingLine[] {
  const o = mepObjects(app);
  const k = toM(app);
  const tol = Math.max(fromMm(app, 5), 1e-6);
  const pf = detectFittings(o.pipes, tol);
  const df = detectDuctFittings(o.ducts, tol);
  const set = new Set(handles);
  const out: SizingLine[] = [];
  for (const p of o.pipes) {
    if (!set.has(p.handle)) continue;
    const L = pathLength(p.points) * k;
    const flow = p.info.flow ?? 0;
    const zeta = zetaOf(p.handle, pf, ZETA_WATER);
    const base = { handle: p.handle, kind: 'pipe' as const, network: p.info.network, current: `${PIPE_SERIES[p.info.material]?.label ?? p.info.material} ${sizeLabel(p.info.de, p.info.ep)}`, length: L, zeta };
    if (isGravity(p.info.network)) {
      const ls = flow / 3600;
      const cap = gravityCapacity(p.info.de - 2 * p.info.ep, p.info.slope);
      const minDe = p.info.network === 'EV' ? 100 : 0;
      const best = flow > 0 ? sizeGravity(ls, p.info.slope || 1, minDe) : null;
      const ok = flow <= 0 ? true : cap >= ls && p.info.de >= minDe;
      out.push({ ...base, advised: best ? `PVC ${sizeLabel(best.de, best.ep)}` : '—', flow: ls, flowUnit: 'l/s', result: null, ok, note: flow <= 0 ? 'débit non renseigné' : `capacité à mi-hauteur ${fr(cap)} l/s à ${fr(p.info.slope || 0)} %${minDe ? ', Ø100 minimum (WC)' : ''}`, ...(best && best.de !== p.info.de ? { apply: { de: best.de, ep: best.ep } } : {}) });
      continue;
    }
    if (p.info.network === 'GAZ') {
      out.push({ ...base, advised: '—', flow, flowUnit: 'l/h', result: null, ok: true, note: 'gaz : dimensionnement selon les règles propres aux installations de gaz (non traité)' });
      continue;
    }
    if (flow <= 0) {
      out.push({ ...base, advised: '—', flow: 0, flowUnit: 'l/h', result: null, ok: true, note: 'débit non renseigné (option Débit)' });
      continue;
    }
    const res = pipeResult(p.info.network, p.info.material, p.info.de, p.info.ep, flow, L, zeta);
    const best = sizePipe(p.info, flow, L, zeta);
    out.push({ ...base, advised: best ? `${PIPE_SERIES[p.info.material]?.label ?? ''} ${sizeLabel(best.de, best.ep)}` : 'hors série', flow, flowUnit: 'l/h', result: res, ok: res.ok, note: res.why ?? `${fr(res.state.v)} m/s, ${fr(res.state.R, 0)} Pa/m`, ...(best && best.de !== p.info.de ? { apply: { de: best.de, ep: best.ep } } : {}) });
  }
  for (const d of o.ducts) {
    if (!set.has(d.handle)) continue;
    const L = pathLength(d.points) * k;
    const flow = d.info.flow ?? 0;
    const zeta = zetaOf(d.handle, df, ZETA_AIR);
    const base = { handle: d.handle, kind: 'duct' as const, network: d.info.network, current: sectionLabel(d.info), length: L, zeta, flowUnit: 'm³/h' };
    if (flow <= 0) {
      out.push({ ...base, advised: '—', flow: 0, result: null, ok: true, note: 'débit non renseigné (option Débit)' });
      continue;
    }
    const res = ductResult(d.info.network, d.info, flow, L, zeta);
    const best = sizeDuct(d.info.network, d.info.shape, flow, L, zeta, d.info.shape === 'rect' ? d.info.h : 0);
    const changed = best && (best.w !== d.info.w || best.h !== d.info.h);
    out.push({ ...base, advised: best ? sectionLabel({ shape: d.info.shape, w: best.w, h: best.h }) : 'hors série', flow, result: res, ok: res.ok, note: res.why ?? `${fr(res.state.v)} m/s, ${fr(res.state.R)} Pa/m`, ...(changed ? { apply: { w: best!.w, h: best!.h } } : {}) });
  }
  return out;
}

export function sizingRows(lines: SizingLine[]): string[][] {
  const rows = [['Réseau', 'Section actuelle', 'Débit', 'Longueur (m)', 'Vitesse (m/s)', 'Pertes lin. (Pa/m)', 'Σζ', 'ΔP total (Pa)', 'Conseillé', 'Avis']];
  for (const l of lines)
    rows.push([
      `${l.kind === 'duct' ? 'Gaine ' : ''}${l.network}`,
      l.current,
      l.flow ? `${fr(l.flow, l.flowUnit === 'l/s' ? 2 : 0)} ${l.flowUnit}` : '—',
      fr(l.length),
      l.result ? fr(l.result.state.v) : '',
      l.result ? fr(l.result.state.R, l.kind === 'duct' ? 2 : 0) : '',
      fr(l.zeta, 1),
      l.result ? fr(l.result.dpTotal, 0) : '',
      l.advised,
      `${l.ok ? 'OK' : 'À revoir'} — ${l.note}`,
    ]);
  return rows;
}

/** Débit saisi pour les objets choisis : direct, d'après une puissance (chauffage) ou des points de puisage. */
async function askFlow(ctx: CommandContext, app: AppHost, ents: Entity[]): Promise<boolean> {
  const pipes = ents.filter((e) => e.mep?.kind === 'pipe');
  const ducts = ents.filter((e) => e.mep?.kind === 'duct');
  const first = (pipes[0]?.mep ?? ducts[0]?.mep) as PipeInfo | DuctInfo | undefined;
  if (!first) return false;
  const heating = pipes.some((e) => ['CHA', 'CHR'].includes((e.mep as PipeInfo).network));
  const sanitary = pipes.some((e) => ['EF', 'ECS', 'BECS'].includes((e.mep as PipeInfo).network));
  const gravity = pipes.some((e) => isGravity((e.mep as PipeInfo).network));
  const fields = [
    ...(ducts.length ? [{ key: 'air', label: 'Débit d’air (m³/h)', type: 'number' as const, value: (ducts[0]!.mep as DuctInfo).flow ?? 0, min: 0, step: 5 }] : []),
    ...(pipes.length && !gravity ? [{ key: 'water', label: 'Débit d’eau (l/h)', type: 'number' as const, value: (pipes[0]!.mep as PipeInfo).flow ?? 0, min: 0, step: 10 }] : []),
    ...(gravity ? [{ key: 'drain', label: 'Débit d’évacuation (l/s)', type: 'number' as const, value: ((pipes[0]!.mep as PipeInfo).flow ?? 0) / 3600, min: 0, step: 0.1 }] : []),
    ...(heating ? [{ key: 'power', label: 'ou puissance transportée (W)', type: 'number' as const, value: 0, min: 0, step: 100 }, { key: 'dT', label: 'Écart aller / retour (K)', type: 'number' as const, value: 10, min: 1, step: 1 }] : []),
    ...(sanitary ? DRAW_OFF.map((d) => ({ key: `n_${d.key}`, label: `ou nombre : ${d.label} (${fr(d.ls)} l/s)`, type: 'number' as const, value: 0, min: 0, step: 1 })) : []),
  ];
  const v = await app.ui.form({
    title: 'Débit de calcul',
    intro: 'Le débit est enregistré sur les objets choisis. Chauffage : la puissance donne le débit (Q = P / 1,163·Δθ). Eau sanitaire : les points de puisage desservis donnent le débit probable (simultanéité 0,8/√(n−1)).',
    fields,
    ok: 'Appliquer',
  });
  if (!v) return false;
  let water = Number(v.water) || 0;
  if (heating && Number(v.power) > 0) water = heatingFlow(Number(v.power), Number(v.dT) || 10);
  if (sanitary) {
    const counts = Object.fromEntries(DRAW_OFF.map((d) => [d.key, Number(v[`n_${d.key}`]) || 0]));
    const q = probableFlow(counts);
    if (q > 0) water = q * 3600;
  }
  app.doc.transaction('Débits', () => {
    for (const e of pipes) {
      const m = e.mep as PipeInfo;
      const f = isGravity(m.network) ? (Number(v.drain) || 0) * 3600 : water;
      app.doc.replaceEntity(e.handle, { mep: { ...m, flow: Math.round(f * 10) / 10 } } as Partial<NewEntity>);
    }
    for (const e of ducts) app.doc.replaceEntity(e.handle, { mep: { ...(e.mep as DuctInfo), flow: Math.max(0, Number(v.air) || 0) } } as Partial<NewEntity>);
  });
  const air = Math.max(0, Number(v.air) || 0);
  const parts = [
    ...(water && pipes.length && !gravity ? [`${fr(water, 0)} l/h`] : []),
    ...(air && ducts.length ? [`${fr(air, 0)} m³/h`] : []),
  ];
  ctx.print(parts.length || gravity
    ? `Débit enregistré sur ${pipes.length + ducts.length} objet(s)${parts.length ? ` : ${parts.join(', ')}` : ''}.`
    : 'Débit nul : rien à dimensionner tant qu’aucun débit n’est saisi.');
  return true;
}

/** Applique les sections conseillées. */
export function applySizing(app: AppHost, lines: SizingLine[]): number {
  let n = 0;
  app.doc.transaction('Dimensionnement', () => {
    for (const l of lines) {
      if (!l.apply) continue;
      const e = app.doc.get(l.handle);
      if (!e?.mep) continue;
      if (e.mep.kind === 'pipe' && l.apply.de) app.doc.replaceEntity(l.handle, { mep: { ...e.mep, de: l.apply.de, ep: l.apply.ep ?? e.mep.ep, ...(isGravity(e.mep.network) ? { material: 'pvc' } : {}) } } as Partial<NewEntity>);
      else if (e.mep.kind === 'duct' && l.apply.w) app.doc.replaceEntity(l.handle, { mep: { ...e.mep, w: l.apply.w, h: e.mep.shape === 'round' ? l.apply.w : (l.apply.h ?? e.mep.h) } } as Partial<NewEntity>);
      else continue;
      n++;
    }
  });
  return n;
}

const sizing = mepCmd('MEPSIZING', 'DIMENSIONNER', ['DIMENSIONNEMENT', 'PERTESDECHARGE', 'CALCULRESEAU'], 'Dimensionnement des tuyaux et des gaines : débit (saisi, d’après la puissance ou les points de puisage), vitesse, pertes de charge linéaires et singulières, diamètre conseillé, application ; tableau ou CSV', async (ctx, app) => {
  const pick = (e: Entity) => !!mepOf(e, 'pipe') || !!mepOf(e, 'duct');
  let hs = await selectObjects(ctx, 'Choisissez les tuyaux et gaines (Entrée = tous)', pick, true);
  if (!hs.length) hs = [...mepObjects(app).pipes.map((p) => p.handle), ...mepObjects(app).ducts.map((d) => d.handle)];
  if (!hs.length) throw new Error('Aucun tuyau ni gaine dans le dessin (TUYAU, GAINE).');
  for (;;) {
    const lines = sizingStudy(app, hs);
    for (const l of lines) ctx.print(`${l.kind === 'duct' ? 'Gaine' : 'Tuyau'} ${l.network} ${l.current} : ${l.flow ? `${fr(l.flow, l.flowUnit === 'l/s' ? 2 : 0)} ${l.flowUnit}, ` : ''}${l.ok ? 'OK' : '⚠ à revoir'} (${l.note})${l.advised !== '—' ? ` — conseillé ${l.advised}` : ''}`);
    const todo = lines.filter((l) => l.apply).length;
    const k = await getKeyword(
      ctx,
      todo ? `${todo} section(s) à changer` : 'Dimensionnement',
      [kw('Flow', 'Débit', 'D', 'Saisir le débit des objets choisis'), ...(todo ? [kw('Apply', 'Appliquer', 'A', 'Prendre les sections conseillées')] : []), kw('Table', 'Tableau', 'T', 'Tableau dans le dessin ou CSV'), kw('Exit', 'Quitter', 'Q')],
      lines.some((l) => !l.flow) ? 'Flow' : todo ? 'Apply' : 'Table',
    );
    if (k === 'Flow') {
      await askFlow(ctx, app, hs.map((h) => app.doc.get(h)!).filter(Boolean));
      continue;
    }
    if (k === 'Apply') {
      ctx.print(`${applySizing(app, lines)} section(s) changée(s).`);
      continue;
    }
    if (k === 'Table') return outputTable(ctx, app, makeTable(app, 'Dimensionnement des réseaux', sizingRows(lines)), 'dimensionnement');
    return;
  }
});

export const mepDuctCommands = [duct, sizing];
