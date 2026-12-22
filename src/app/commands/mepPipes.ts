/**
 * Module métier — tuyauteries : TUYAU (tracé 3D par réseau, pente automatique des évacuations,
 * raccordement aux tuyaux existants), PENTE, RACCORDS (détection automatique et repérage).
 */
import type { Vec3 } from '../../core/commands';
import type { NewEntity } from '../../core/document/Document';
import { applySlope, countFittings, DEFAULT_SLOPE, detectFittings, fittingLabel, NETWORK_IDS, NETWORKS, PIPE_SERIES, pipeLayer, sizeLabel } from '../../core/mep/pipes';
import { countDuctFittings, detectDuctFittings, ductFittingLabel, ductRadius } from '../../core/mep/ducts';
import { countTrayFittings, detectTrayFittings, trayFittingLabel } from '../../core/mep/trays';
import type { Network, PipeInfo } from '../../core/mep/types';
import { getDistance, getKeyword, getNumber, getPointOrKeyword, kw, selectObjects } from './helpers';
import type { AppHost } from '../AppHost';
import { fromMm, layer, LAYERS, mepCmd, mepObjects, mepOf, toM, toMm, trayRuns } from './mepCommon';

const fr = (x: number, d = 2) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');

/** Diamètre proposé par réseau (mm). */
const DEFAULT_SIZE: Record<Network, [string, number, number]> = {
  EF: ['multicouche', 16, 2],
  ECS: ['multicouche', 16, 2],
  BECS: ['multicouche', 16, 2],
  CHA: ['multicouche', 20, 2],
  CHR: ['multicouche', 20, 2],
  EU: ['pvc', 40, 3],
  EV: ['pvc', 100, 3],
  EP: ['pvc', 100, 3],
  GAZ: ['cuivre', 22, 1],
};

const pipeSet: { network: Network; material: string; de: number; ep: number; height: number; slope: number } = { network: 'EF', material: 'multicouche', de: 16, ep: 2, height: 0, slope: 0 };

function setNetwork(n: Network): void {
  const [material, de, ep] = DEFAULT_SIZE[n];
  Object.assign(pipeSet, { network: n, material, de, ep, slope: NETWORKS[n].gravity ? DEFAULT_SLOPE : 0 });
}

const NETWORK_KW = NETWORK_IDS.map((n) => kw(n, n, n === 'CHA' ? 'CA' : n === 'CHR' ? 'CR' : n === 'BECS' ? 'B' : n === 'GAZ' ? 'G' : n, NETWORKS[n].label));

async function pipeParams(app: AppHost): Promise<void> {
  const v = await app.ui.form({
    title: 'Tuyau',
    intro: 'Hauteur : axe du tuyau au-dessus du plan de travail. Les évacuations (EU, EV, EP) descendent de la pente dans le sens du tracé.',
    fields: [
      { key: 'network', label: 'Réseau', type: 'select', value: pipeSet.network, options: NETWORK_IDS.map((n) => ({ value: n, label: `${n} — ${NETWORKS[n].label}` })) },
      { key: 'material', label: 'Matériau', type: 'select', value: pipeSet.material, options: Object.entries(PIPE_SERIES).map(([k, s]) => ({ value: k, label: s.label })) },
      { key: 'size', label: 'Diamètre ext. × épaisseur (mm)', type: 'select', value: sizeLabel(pipeSet.de, pipeSet.ep), options: Object.values(PIPE_SERIES).flatMap((s) => s.sizes.map(([d, t]) => ({ value: sizeLabel(d, t), label: `${s.label} ${sizeLabel(d, t)}` }))).filter((o, i, a) => a.findIndex((x) => x.value === o.value) === i) },
      { key: 'height', label: 'Hauteur d’axe (mm)', type: 'number', value: pipeSet.height, step: 10 },
      { key: 'slope', label: 'Pente (%)', type: 'number', value: pipeSet.slope, min: 0, max: 20, step: 0.5 },
    ],
  });
  if (!v) return;
  const network = v.network as Network;
  if (network !== pipeSet.network) setNetwork(network);
  const material = String(v.material);
  const sizes = PIPE_SERIES[material]?.sizes ?? [];
  const [de, ep] = String(v.size).replace(/,/g, '.').split('×').map(Number);
  const exact = sizes.find(([d, t]) => d === de && t === ep);
  const near = exact ?? sizes.find(([d]) => d >= (de ?? 0)) ?? sizes[sizes.length - 1];
  Object.assign(pipeSet, { material, de: near?.[0] ?? pipeSet.de, ep: near?.[1] ?? pipeSet.ep, height: Number(v.height) || 0, slope: Math.max(0, Number(v.slope) || 0) });
}

/** Point d'un tuyau existant sous `p` (en plan, à moins de son rayon) : altitude et données. */
function pipeUnder(app: AppHost, p: Vec3): { z: number; info: PipeInfo } | null {
  for (const x of mepObjects(app).pipes) {
    const r = Math.max(fromMm(app, x.info.de / 2), 1e-6) * 1.5;
    for (let i = 1; i < x.points.length; i++) {
      const a = x.points[i - 1]!, b = x.points[i]!;
      const dx = b.x - a.x, dy = b.y - a.y;
      const L2 = dx * dx + dy * dy;
      const t = L2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
      const q = { x: a.x + dx * t, y: a.y + dy * t };
      if (Math.hypot(p.x - q.x, p.y - q.y) <= r) return { z: a.z + (b.z - a.z) * t, info: x.info };
    }
  }
  return null;
}

const pipeInfo = (): PipeInfo => ({ kind: 'pipe', network: pipeSet.network, material: pipeSet.material, de: pipeSet.de, ep: pipeSet.ep, slope: pipeSet.slope });

const pipe = mepCmd('MEPPIPE', 'TUYAU', ['TUYAUTERIE', 'CANALISATION'], 'Tuyauterie 3D par réseau (EF, ECS, bouclage, chauffage aller/retour, EU, EV, EP, gaz) : matériau, diamètre, hauteur, pente des évacuations ; part d’un tuyau existant en reprenant son réseau', async (ctx, app) => {
  const params = kw('Settings', 'Paramètres', 'P', 'Réseau, matériau, diamètre, hauteur, pente');
  const net = kw('Network', 'Réseau', 'R', 'EF, ECS, chauffage, EU…');
  const status = () => ctx.print(`Tuyau ${pipeSet.network} (${NETWORKS[pipeSet.network].label}), ${PIPE_SERIES[pipeSet.material]?.label ?? pipeSet.material} ${sizeLabel(pipeSet.de, pipeSet.ep)}, hauteur ${pipeSet.height} mm${pipeSet.slope ? `, pente ${fr(pipeSet.slope)} %` : ''}`);
  status();
  let start: Vec3;
  for (;;) {
    const r = await getPointOrKeyword(ctx, 'Point de départ (sur un tuyau existant pour s’y raccorder)', { keywords: [net, params] });
    if (r.keyword === 'Network') {
      setNetwork((await getKeyword(ctx, 'Réseau', NETWORK_KW, pipeSet.network)) as Network);
      status();
      continue;
    }
    if (r.keyword === 'Settings') {
      await pipeParams(app);
      status();
      continue;
    }
    if (!r.point) return;
    const on = pipeUnder(app, r.point);
    if (on) {
      Object.assign(pipeSet, { network: on.info.network, material: on.info.material, de: on.info.de, ep: on.info.ep, slope: on.info.slope });
      start = { ...r.point, z: on.z };
      ctx.print(`Raccordé au réseau ${on.info.network} existant.`);
      status();
    } else start = { ...r.point, z: r.point.z + fromMm(app, pipeSet.height) };
    break;
  }
  let pts: Vec3[] = [start];
  const zAfter = (last: Vec3, p: Vec3) => last.z - (pipeSet.slope / 100) * Math.hypot(p.x - last.x, p.y - last.y);
  for (;;) {
    const last = pts[pts.length - 1]!;
    const r = await getPointOrKeyword(ctx, 'Point suivant, Entrée pour terminer', {
      basePoint: last,
      keywords: [kw('Vertical', 'Vertical', 'V', 'Montée ou descente à la verticale'), kw('Undo', 'annUler', 'U'), params],
      allowNone: true,
    });
    if (r.keyword === 'Settings') {
      await pipeParams(app);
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
    pts.push({ ...r.point, z: pipeSet.slope ? zAfter(last, r.point) : last.z });
  }
  if (pts.length < 2) return;
  const info = pipeInfo();
  app.addEntity({ type: 'POLYLINE', points: pts, closed: false, layer: app.doc.addLayer(pipeLayer(info.network), NETWORKS[info.network].color), mep: info });
  const L = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y, p.z - pts[i]!.z), 0);
  ctx.print(`Tuyau ${info.network} ${sizeLabel(info.de, info.ep)} : ${fr(L * toM(app))} m${info.slope ? `, chute ${Math.round(toMm(app, pts[0]!.z - pts[pts.length - 1]!.z))} mm` : ''}.`);
});

const slope = mepCmd('MEPSLOPE', 'PENTE', ['PENTETUYAU'], 'Pente d’un tuyau (%) : altitudes recalculées depuis son début (sens d’écoulement) ; option Inverser', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez les tuyaux', (e) => !!mepOf(e, 'pipe'));
  if (!hs.length) return;
  let reverse = false;
  let value: number;
  for (;;) {
    const r = await getNumber(ctx, `Pente en %${reverse ? ' (sens inversé)' : ''}`, { defaultValue: mepOf(app.doc.get(hs[0]!), 'pipe')!.slope || DEFAULT_SLOPE, allowZero: true, keywords: [kw('Reverse', 'Inverser', 'I', 'Écoulement dans l’autre sens')] });
    if (r === 'Reverse') {
      reverse = !reverse;
      continue;
    }
    value = Math.max(0, Number(r));
    break;
  }
  app.doc.transaction('Pente', () => {
    for (const h of hs) {
      const e = app.doc.get(h);
      const m = mepOf(e, 'pipe');
      if (!m || e?.type !== 'POLYLINE') continue;
      const src = reverse ? [...e.points].reverse() : e.points;
      const z0 = reverse ? Math.max(...e.points.map((p) => p.z)) : src[0]!.z;
      app.doc.replaceEntity(h, { points: applySlope(src, value, z0), mep: { ...m, slope: value } } as Partial<NewEntity>);
    }
  });
  ctx.print(`${hs.length} tuyau(x) à ${fr(value)} %.`);
});

const fittings = mepCmd('MEPFITTINGS', 'RACCORDS', ['ACCESSOIRES'], 'Raccords trouvés automatiquement sur les tuyaux, les gaines et les chemins de câbles : coudes (angle normalisé), tés, réductions, manchons, croix, transitions rond / rectangulaire, changements de niveau, éclisses, embouts ; liste et repérage sur le plan', async (ctx, app) => {
  const { pipes, ducts, trays } = mepObjects(app);
  if (!pipes.length && !ducts.length && !trays.length) throw new Error('Aucun tuyau, gaine ni chemin de câbles dans le dessin (commandes TUYAU, GAINE, CHEMINCABLE).');
  const tol = Math.max(fromMm(app, 5), 1e-6);
  const pf = detectFittings(pipes, tol);
  const df = detectDuctFittings(ducts, tol);
  const tf = detectTrayFittings(trayRuns(app, trays), tol).filter((f) => f.type !== 'embout');
  const list = [
    ...pf.map((f) => ({ at: f.at, r: Math.max(...f.de) / 2, label: fittingLabel(f) })),
    ...df.map((f) => ({ at: f.at, r: Math.max(...f.sections.map(ductRadius)), label: ductFittingLabel(f) })),
    ...tf.map((f) => ({ at: f.at, r: Math.min(f.wMm / 2, 120), label: trayFittingLabel(f) })),
  ];
  for (const [k, n] of [...countFittings(pf), ...countDuctFittings(df), ...countTrayFittings(tf)].sort()) ctx.print(`${n} × ${k}`);
  ctx.print(`${list.length} raccord(s).`);
  const mark = (await getKeyword(ctx, 'Repérer les raccords sur le plan ?', [kw('Yes', 'Oui', 'O'), kw('No', 'Non', 'N')], 'Yes')) === 'Yes';
  app.doc.transaction('Raccords', () => {
    for (const e of app.doc.all()) if (e.mep?.kind === 'label' && e.mep.of === 'raccords') app.doc.removeEntity(e.handle);
    if (!mark) return;
    const lay = layer(app, LAYERS.fittings);
    for (const f of list) {
      const r = fromMm(app, f.r * 1.6);
      const th = Math.min(r * 1.2, fromMm(app, 150));
      app.addEntity({ type: 'CIRCLE', center: f.at, radius: r, layer: lay, mep: { kind: 'label', of: 'raccords' } });
      app.addEntity({ type: 'TEXT', position: { x: f.at.x + r * 1.2, y: f.at.y + r * 1.2, z: f.at.z }, height: th, text: f.label, rotation: 0, layer: lay, mep: { kind: 'label', of: 'raccords' } });
    }
  });
});

export const mepPipeCommands = [pipe, slope, fittings];
