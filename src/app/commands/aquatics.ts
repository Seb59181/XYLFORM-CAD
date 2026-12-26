/**
 * Commandes des composants techniques et des bassins : propriétés techniques et identifiant
 * (PROPTECH), catégories (CATEGORIES), points de raccordement (POINTRACCORD), raccordement
 * (RACCORDER), assemblage automatique (ASSEMBLERAUTO), tuyau entre deux points (RELIERTUYAU),
 * relations (RELATION), vue éclatée (ECLATER), équipements de bassin (EQUIPBASSIN, MODIFCOMPOSANT),
 * bassin (BASSIN), eau (EAU), liste et export des composants (LISTECOMPOSANTS).
 */
import type { CommandContext, CommandDefinition, Vec3 } from '../../core/commands';
import { portKindLabel, TECH_FIELDS, usedPorts, worldPorts, type CategoryDef, type ComponentInfo, type PortKind } from '../../core/components';
import type { Entity } from '../../core/document/Document';
import { faceInfo } from '../../core/geometry/faces';
import { cylinderInfo } from '../../core/geometry/assembly';
import { tableCsv } from '../attributes';
import { saveFile } from '../../io/fileAccess';
import type { AppHost, FormField } from '../AppHost';
import {
  autoAssemble,
  componentSolids,
  compOrNew,
  connectPorts,
  createComponent,
  createPool,
  explode,
  fillWater,
  nearestPort,
  pipeBetween,
  relate,
  relationsOf,
  rebuildComponent,
  setComponent,
  unexplode,
  waterReport,
  waters,
  waterText,
  addPort,
  type Solid3D,
} from '../aquatics';
import { componentsJson, componentsTable } from '../api/componentsJson';
import { POOL_PARTS, type PoolPartDef } from '../poolParts';
import { partById, type PartDef, type PartValues } from '../parts';
import { cmd, fmt, getDistance, getKeyword, getNumber, getPoint, getString, isBody, kw, pickEntity, selectObjects, getAngle } from './helpers';

const hasPorts = (e: Entity) => e.type === '3DSOLID' && !!e.comp?.ports?.length;
const solid = (app: AppHost, h: string) => app.doc.get(h) as Solid3D;
const baseName = (n: string) => n.replace(/\.[^.]+$/, '');

// --- Propriétés techniques ----------------------------------------------------------

/** Texte « Nom=valeur ; Nom2=valeur2 » des champs libres. */
export const fieldsText = (f: Record<string, string> | undefined): string => Object.entries(f ?? {}).map(([k, v]) => `${k}=${v}`).join(' ; ');

export function parseFields(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.split(/\s*[;\n]\s*/)) {
    const m = /^([^=]+?)\s*=\s*(.*)$/.exec(part.trim());
    if (m && m[1]!.trim()) out[m[1]!.trim()] = m[2]!.trim();
  }
  return out;
}

const propTech = cmd('COMPPROPS', 'PROPTECH', ['FICHETECHNIQUE', 'IDENTIFIANT', 'PROPRIETESTECHNIQUES'], 'Propriétés techniques d’un composant 3D : identifiant unique, catégorie, référence, fabricant, DN, débit, puissance, prix et champs libres', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez les composants (solides)', isBody);
  if (!hs.length) return;
  const first = solid(app, hs[0]!);
  const c = compOrNew(first);
  const cats = app.doc.categories.map((x) => x.name);
  const catFields = app.doc.categories.find((x) => x.name === c.category)?.fields ?? [];
  const fields0 = { ...Object.fromEntries(catFields.map((f) => [f, ''])), ...(c.fields ?? {}) };
  const num = (v: number | undefined) => (v === undefined ? '' : String(v));
  const v = await app.ui.form({
    title: 'Propriétés techniques',
    intro: hs.length > 1 ? `${hs.length} composants : les valeurs saisies s’appliquent à tous (case vide = inchangée).` : `Identifiant unique : ${c.id}${first.comp ? '' : ' (attribué en validant)'}`,
    fields: [
      { key: 'category', label: 'Catégorie', type: 'text', value: c.category ?? '', hint: cats.length ? `Catégories du dessin : ${cats.join(', ')}` : 'Créez vos catégories avec CATEGORIES' },
      { key: 'ref', label: 'Référence', type: 'text', value: c.ref ?? '' },
      { key: 'maker', label: 'Fabricant', type: 'text', value: c.maker ?? '' },
      { key: 'dn', label: 'DN (mm)', type: 'text', value: num(c.dn) },
      { key: 'flow', label: 'Débit (m³/h)', type: 'text', value: num(c.flow) },
      { key: 'power', label: 'Puissance (W)', type: 'text', value: num(c.power) },
      { key: 'price', label: 'Prix (€ HT)', type: 'text', value: num(c.price) },
      { key: 'fields', label: 'Champs libres', type: 'text', value: fieldsText(fields0), hint: 'Nom=valeur ; Nom2=valeur2' },
    ],
    ok: 'Appliquer',
  });
  if (!v) return;
  app.doc.beginGroup('Propriétés techniques');
  try {
    for (const h of hs) {
      const s = solid(app, h);
      const patch: Partial<ComponentInfo> = {};
      const text = (k: 'category' | 'ref' | 'maker') => {
        const t = String(v[k] ?? '').trim();
        if (t || hs.length === 1) patch[k] = t || undefined;
      };
      text('category');
      text('ref');
      text('maker');
      for (const k of ['dn', 'flow', 'power', 'price'] as const) {
        const t = String(v[k] ?? '').trim().replace(',', '.');
        if (!t) {
          if (hs.length === 1) patch[k] = undefined;
          continue;
        }
        const n = Number(t);
        if (!Number.isFinite(n)) throw new Error(`${TECH_FIELDS.find((f) => f.key === k)!.label} : nombre attendu.`);
        patch[k] = n;
      }
      const f = String(v.fields ?? '').trim();
      if (f || hs.length === 1) patch.fields = { ...(hs.length > 1 ? s.comp?.fields : {}), ...parseFields(f) };
      const comp = setComponent(app, h, patch);
      const cat = app.doc.categories.find((x) => x.name === comp.category);
      if (cat?.color && !s.color) app.doc.transaction('Couleur de la catégorie', () => app.doc.replaceEntity(h, { color: cat.color }));
    }
  } finally {
    app.doc.endGroup();
  }
  ctx.print(`${hs.length} composant(s) mis à jour${hs.length === 1 ? ` (identifiant ${solid(app, hs[0]!).comp!.id})` : ''}.`);
});

const categories = cmd('COMPCATEGORIES', 'CATEGORIES', ['CATEGORIE', 'CATEGORIESCOMPOSANTS'], 'Catégories personnalisées des composants : nom, couleur et champs proposés', async (ctx, app) => {
  const k = await getKeyword(ctx, 'Catégories', [kw('New', 'Nouvelle', 'N'), kw('Delete', 'Supprimer', 'S'), kw('List', 'Lister', 'L')], 'List');
  const list = app.doc.categories;
  if (k === 'List') {
    if (!list.length) ctx.print('Aucune catégorie personnalisée. CATEGORIES › Nouvelle pour en créer une.');
    for (const c of list) {
      const n = componentSolids(app).filter((s) => s.comp!.category === c.name).length;
      ctx.print(`- ${c.name}${c.color ? ` (${c.color})` : ''} : ${n} composant(s)${c.fields?.length ? `, champs ${c.fields.join(', ')}` : ''}`);
    }
    return;
  }
  const name = (await getString(ctx, 'Nom de la catégorie'))?.trim();
  if (!name) return;
  if (k === 'Delete') {
    if (!list.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new Error(`Catégorie « ${name} » inconnue.`);
    app.doc.setCategories(list.filter((c) => c.name.toLowerCase() !== name.toLowerCase()), 'Supprimer la catégorie');
    ctx.print(`Catégorie « ${name} » supprimée (les composants gardent leur catégorie écrite).`);
    return;
  }
  const color = (await getString(ctx, 'Couleur (#RRGGBB, Entrée = aucune)', ''))?.trim();
  if (color && !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Couleur attendue au format #RRGGBB.');
  const fields = ((await getString(ctx, 'Champs proposés (séparés par « ; », Entrée = aucun)', '')) ?? '').split(';').map((s) => s.trim()).filter(Boolean);
  const def: CategoryDef = { name, ...(color ? { color } : {}), ...(fields.length ? { fields } : {}) };
  app.doc.setCategories([...list.filter((c) => c.name.toLowerCase() !== name.toLowerCase()), def], 'Catégorie');
  ctx.print(`Catégorie « ${name} » enregistrée dans le dessin. Donnez-la aux composants avec PROPTECH.`);
});

// --- Points de raccordement -----------------------------------------------------------

const KINDS: { kind: PortKind; kw: ReturnType<typeof kw> }[] = [
  { kind: 'eau', kw: kw('Water', 'Eau', 'E', 'Eau dans les deux sens') },
  { kind: 'entree', kw: kw('Inlet', 'Entree', 'N', 'Entrée d’eau') },
  { kind: 'sortie', kw: kw('Outlet', 'Sortie', 'S', 'Sortie d’eau') },
  { kind: 'air', kw: kw('Air', 'Air', 'A') },
  { kind: 'electrique', kw: kw('Electric', 'Electrique', 'L') },
  { kind: 'rejet', kw: kw('Jet', 'Rejet', 'R', 'Jet dans le bassin (buse)') },
  { kind: 'prise', kw: kw('Intake', 'Prise', 'P', 'Eau aspirée dans le bassin') },
  { kind: 'bulles', kw: kw('Bubbles', 'Bulles', 'B', 'Sortie de bulles') },
];

const DIRS: Record<string, Vec3> = { '+X': { x: 1, y: 0, z: 0 }, '-X': { x: -1, y: 0, z: 0 }, '+Y': { x: 0, y: 1, z: 0 }, '-Y': { x: 0, y: -1, z: 0 }, '+Z': { x: 0, y: 0, z: 1 }, '-Z': { x: 0, y: 0, z: -1 } };

const portCmd = cmd('CONNECTOR', 'POINTRACCORD', ['PORT', 'RACCORDEMENT', 'POINTRACCORDEMENT'], 'Ajoute (ou retire) un point de raccordement sur un solide : position, direction, diamètre et nature', async (ctx, app) => {
  const r = await pickEntity(ctx, 'Face du raccordement (face plane : centre et normale ; face cylindrique : bout de l’axe)', { filter: isBody, pickMode: 'face', keywords: [kw('Point', 'Point', 'PT', 'Position et direction saisies'), kw('Remove', 'Retirer', 'R'), kw('List', 'Lister', 'L')] });
  if (!r) return;
  let handle: string;
  let at: Vec3, dir: Vec3;
  let guessDn: number | undefined;
  if (typeof r === 'string') {
    const t = await pickEntity(ctx, 'Solide', { filter: isBody });
    if (!t || typeof t === 'string') return;
    handle = t.handle;
    const s = solid(app, handle);
    if (r === 'List' || r === 'Remove') {
      const ports = worldPorts(s.comp ?? compOrNew(s));
      if (!ports.length) return void ctx.print(`« ${s.name} » n’a pas de point de raccordement.`);
      const used = usedPorts(s.comp!);
      for (const p of ports) ctx.print(`- ${p.id}${p.name ? ` « ${p.name} »` : ''} : DN ${p.dn}, ${portKindLabel(p.kind)}, en ${fmt(p.at.x, 1)},${fmt(p.at.y, 1)},${fmt(p.at.z, 1)} vers ${fmt(p.dir.x, 2)},${fmt(p.dir.y, 2)},${fmt(p.dir.z, 2)}${used.has(p.id) ? ' (raccordé)' : ''}`);
      if (r === 'List') return;
      const id = (await getString(ctx, `Point à retirer (${ports.map((p) => p.id).join(', ')})`))?.trim();
      if (!id) return;
      const { removePort } = await import('../aquatics');
      removePort(app, handle, ports.find((p) => p.id.toLowerCase() === id.toLowerCase())?.id ?? id);
      return void ctx.print(`Point « ${id} » retiré.`);
    }
    at = await getPoint(ctx, 'Position du point de raccordement');
    const d = await getKeyword(ctx, 'Direction (vers la pièce raccordée)', Object.keys(DIRS).map((k) => kw(k, k)), '+X');
    dir = DIRS[d]!;
  } else {
    handle = r.handle;
    const s = solid(app, handle);
    const f = r.sub !== undefined ? faceInfo(s.display, r.sub) : null;
    const cy = r.sub !== undefined && !f?.planar ? cylinderInfo(s.display, r.sub) : null;
    if (f?.planar) {
      at = f.centroid;
      dir = f.normal;
    } else if (cy) {
      // bout de l'axe le plus proche du point cliqué, vers l'extérieur
      const { min, max } = s.display.bbox;
      const c = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
      const t = (r.point.x - cy.point.x) * cy.dir.x + (r.point.y - cy.point.y) * cy.dir.y + (r.point.z - cy.point.z) * cy.dir.z;
      const tc = (c.x - cy.point.x) * cy.dir.x + (c.y - cy.point.y) * cy.dir.y + (c.z - cy.point.z) * cy.dir.z;
      dir = t >= tc ? cy.dir : { x: -cy.dir.x, y: -cy.dir.y, z: -cy.dir.z };
      at = { x: cy.point.x + cy.dir.x * t, y: cy.point.y + cy.dir.y * t, z: cy.point.z + cy.dir.z * t };
      guessDn = cy.radius ? Math.round(2 * cy.radius) : undefined;
    } else throw new Error('Choisissez une face plane ou cylindrique, ou l’option Point.');
  }
  const s = solid(app, handle);
  const dn = (await getNumber(ctx, 'Diamètre nominal DN (mm)', { defaultValue: guessDn ?? s.comp?.dn ?? 50 })) as number;
  const kk = await getKeyword(ctx, 'Nature', KINDS.map((k) => k.kw), 'Water');
  const kind = KINDS.find((k) => k.kw.global === kk)!.kind;
  const name = (await getString(ctx, 'Nom du point (Entrée = automatique)', '')) ?? '';
  const p = addPort(app, handle, at, dir, dn, kind, name);
  ctx.print(`Point « ${p.id} » ajouté à « ${s.name} » : DN ${dn}, ${portKindLabel(kind)}.`);
});

/** Désigne un composant et un de ses points (le plus proche du clic, ou celui nommé). */
async function pickPort(ctx: CommandContext, app: AppHost, what: string, exclude?: string): Promise<{ handle: string; port: string } | null> {
  const r = await pickEntity(ctx, what, { filter: (e) => hasPorts(e) && e.handle !== exclude });
  if (!r || typeof r === 'string') return null;
  const s = solid(app, r.handle);
  const used = usedPorts(s.comp!);
  const ports = worldPorts(s.comp!);
  const near = nearestPort(s, r.point);
  const free = ports.filter((p) => !used.has(p.id));
  const def = near && !used.has(near.id) ? near.id : (free[0]?.id ?? near?.id ?? ports[0]!.id);
  const list = ports.map((p) => `${p.id}${used.has(p.id) ? '*' : ''} DN${p.dn}`).join(', ');
  const id = ((await getString(ctx, `Point de « ${s.name} » (${list})`, def)) ?? def).trim() || def;
  const p = ports.find((x) => x.id.toLowerCase() === id.toLowerCase() || x.name?.toLowerCase() === id.toLowerCase());
  if (!p) throw new Error(`Point « ${id} » inconnu (points : ${ports.map((x) => x.id).join(', ')}).`);
  return { handle: s.handle, port: p.id };
}

const connect = cmd('CONNECT', 'RACCORDER', ['RACCORDERPOINTS', 'EMBOITER'], 'Raccorde deux composants par leurs points de raccordement : le premier vient se placer sur le second (diamètres égaux)', async (ctx, app) => {
  const a = await pickPort(ctx, app, 'Composant à déplacer');
  if (!a) return;
  const b = await pickPort(ctx, app, 'Composant fixe', a.handle);
  if (!b) return;
  const roll = (await getNumber(ctx, 'Rotation autour de l’axe du raccordement (degrés)', { defaultValue: 0, allowZero: true, allowNegative: true })) as number;
  const r = await connectPorts(app, a.handle, a.port, b.handle, b.port, { roll, ctx });
  if (r.warning) ctx.print(r.warning);
  ctx.print(`« ${solid(app, a.handle).name} » (${a.port}) raccordé à « ${solid(app, b.handle).name} » (${b.port}).`);
});

const assemble = cmd('AUTOASSEMBLE', 'ASSEMBLERAUTO', ['ASSEMBLAGEAUTO', 'AUTOASSEMBLAGE'], 'Assemblage automatique : les composants choisis se raccordent entre eux par leurs points libres de même diamètre', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez les composants à assembler', hasPorts);
  if (hs.length < 2) return void ctx.print('Choisissez au moins deux composants qui ont des points de raccordement.');
  const b = await pickEntity(ctx, 'Composant de base (fixe) <le plus gros>', { filter: (e) => hs.includes(e.handle), allowNone: true });
  const base = b && typeof b !== 'string' ? b.handle : undefined;
  const r = await autoAssemble(app, hs, base, ctx);
  ctx.print(`Base : « ${solid(app, r.base).name} » ; ${r.connected} raccordement(s).`);
  if (r.left.length) ctx.print(`Non raccordé(s), faute de point libre compatible (même DN) : ${r.left.map((h) => `« ${solid(app, h).name} »`).join(', ')}.`);
});

const pipe = cmd('PIPECONNECT', 'RELIERTUYAU', ['RELIER', 'TUYAUENTREPOINTS'], 'Tuyau entre deux points de raccordement (tracé droit ou à angles droits), raccordé aux deux bouts', async (ctx, app) => {
  const a = await pickPort(ctx, app, 'Premier composant');
  if (!a) return;
  const b = await pickPort(ctx, app, 'Second composant', a.handle);
  if (!b) return;
  const h = await pipeBetween(app, a, b, { ctx });
  ctx.print(`${solid(app, h).name} créé (${h}).`);
});

const relation = cmd('RELATE', 'RELATION', ['RELATIONS', 'LIEN'], 'Relation entre deux objets (alimente, commande, contenu dans…) ; Lister montre les relations d’un composant', async (ctx, app) => {
  const k = await getKeyword(ctx, 'Relation', [kw('Add', 'Ajouter', 'A'), kw('Remove', 'Retirer', 'R'), kw('List', 'Lister', 'L')], 'Add');
  const a = await pickEntity(ctx, k === 'List' ? 'Composant' : 'Objet de départ (qui alimente, commande…)', { filter: isBody });
  if (!a || typeof a === 'string') return;
  if (k === 'List') {
    const s = solid(app, a.handle);
    const rs = relationsOf(app, s);
    if (!rs.length) return void ctx.print(`« ${s.name} » n’a pas de relation.`);
    for (const r of rs) ctx.print(`- ${r.direction === 'vers' ? '' : '← '}${r.type}${r.port ? ` (${r.port}${r.otherPort ? ` → ${r.otherPort}` : ''})` : ''} ${r.direction === 'vers' ? '→' : 'de'} « ${r.other?.name ?? r.otherId} »`);
    return;
  }
  const b = await pickEntity(ctx, 'Objet d’arrivée', { filter: (e) => isBody(e) && e.handle !== a.handle });
  if (!b || typeof b === 'string') return;
  const type = ((await getString(ctx, 'Type de relation', 'alimente')) ?? 'alimente').trim() || 'alimente';
  relate(app, a.handle, b.handle, type, k === 'Remove');
  ctx.print(`Relation « ${type} » ${k === 'Remove' ? 'retirée' : 'notée'} : « ${solid(app, a.handle).name} » → « ${solid(app, b.handle).name} ».`);
});

const explodeCmd = cmd('EXPLODEDVIEW', 'ECLATER', ['VUEECLATEE', 'ECLATE'], 'Vue éclatée : écarte les pièces d’un assemblage (Rétablir les remet en place)', async (ctx, app) => {
  const k = await getKeyword(ctx, 'Vue éclatée', [kw('Explode', 'Eclater', 'E'), kw('Restore', 'Retablir', 'R')], 'Explode');
  if (k === 'Restore') {
    const n = await unexplode(app, undefined, ctx);
    return void ctx.print(n ? `${n} pièce(s) remise(s) en place.` : 'Aucune pièce éclatée.');
  }
  const hs = await selectObjects(ctx, 'Choisissez les pièces de l’assemblage', isBody);
  if (hs.length < 2) return void ctx.print('Choisissez au moins deux pièces.');
  const f = (await getNumber(ctx, 'Écartement (1 = distances au centre doublées)', { defaultValue: 0.6 })) as number;
  const mode = (await getKeyword(ctx, 'Direction', [kw('Radial', 'Radial', 'R', 'En s’éloignant du centre'), kw('Vertical', 'Vertical', 'V', 'Empilées en hauteur')], 'Radial')) === 'Vertical' ? 'vertical' : 'radial';
  const n = await explode(app, hs, f, mode, ctx);
  ctx.print(`${n} pièce(s) écartée(s). ECLATER › Rétablir pour remettre l’assemblage en place.`);
});

// --- Équipements de bassin ------------------------------------------------------------

/** Champs de fenêtre des cotes d'une pièce. */
export function partFields(def: PartDef, v: PartValues): FormField[] {
  return def.params.map((p) => (p.options ? { key: p.key, label: p.label, type: 'select' as const, value: String(v[p.key] ?? p.value), options: p.options } : { key: p.key, label: `${p.label}${p.unit ? ` (${p.unit})` : ''}`, type: 'number' as const, value: Number(v[p.key] ?? p.value), min: p.min, step: p.step, hint: p.help }));
}

const POOL_KW = POOL_PARTS.map((p) => ({ def: p, kw: kw(p.poolType.replace(/-(.)/g, (_m, c: string) => c.toUpperCase()).replace(/^./, (c) => c.toUpperCase()), p.poolType === 'pompe-air' ? 'PompeAir' : p.poolType === 'uv' ? 'UV' : p.poolType.charAt(0).toUpperCase() + p.poolType.slice(1), undefined, p.name) }));

const poolPart = cmd('POOLPART', 'EQUIPBASSIN', ['EQUIPEMENTBASSIN', 'COMPOSANTBASSIN'], 'Pose un équipement de bassin réglable (bonde, skimmer, buse, pompe, filtre, UV, diffuseur, pompe à air) avec ses points de raccordement', async (ctx, app) => {
  const t = await getKeyword(ctx, 'Équipement', POOL_KW.map((p) => p.kw), 'Pompe');
  const def = POOL_KW.find((p) => p.kw.global === t)!.def as PoolPartDef;
  const { defaultValues } = await import('../parts');
  const d0 = defaultValues(def);
  const v = await app.ui.form({ title: def.name, intro: def.description, fields: partFields(def, d0), ok: 'Poser' });
  if (!v) return;
  const values: PartValues = Object.fromEntries(def.params.map((p) => [p.key, p.options ? String(v[p.key]) : Number(v[p.key])]));
  const at = await getPoint(ctx, 'Point d’insertion');
  const rot = (await getAngle(ctx, 'Rotation autour de Z', { defaultValue: 0, allowZero: true })) as number;
  const h = await createComponent(app, def.poolType, values, at, { rotation: (rot * 180) / Math.PI, ctx });
  const s = solid(app, h);
  ctx.print(`${s.name} posé (identifiant ${s.comp!.id}) : points ${worldPorts(s.comp!).map((p) => `${p.id} DN${p.dn}`).join(', ')}.`);
});

const editComp = cmd('COMPONENTEDIT', 'MODIFCOMPOSANT', ['COTESCOMPOSANT', 'MODIFEQUIPEMENT'], 'Modifie les cotes d’un équipement du catalogue (reconstruit à la même place, identifiant et propriétés gardés)', async (ctx, app) => {
  const r = await pickEntity(ctx, 'Équipement à modifier', { filter: (e) => e.type === '3DSOLID' && !!e.comp?.part });
  if (!r || typeof r === 'string') return;
  const s = solid(app, r.handle);
  const def = partById(s.comp!.part!.id);
  if (!def) throw new Error('Pièce inconnue.');
  const v = await app.ui.form({ title: `Cotes : ${s.name}`, fields: partFields(def, s.comp!.part!.values), ok: 'Reconstruire' });
  if (!v) return;
  await rebuildComponent(app, r.handle, Object.fromEntries(def.params.map((p) => [p.key, p.options ? String(v[p.key]) : Number(v[p.key])])), ctx);
  ctx.print(`« ${solid(app, r.handle).name} » reconstruit.`);
});

// --- Bassin et eau --------------------------------------------------------------------

const pool = cmd('POOL', 'BASSIN', ['CUVE', 'NOUVEAUBASSIN'], 'Bassin à parois : rectangle, rond ou contour fermé, profondeur et épaisseurs (l’eau se remplit ensuite avec EAU)', async (ctx, app) => {
  const k = await getKeyword(ctx, 'Forme', [kw('Rectangle', 'Rectangle', 'R'), kw('Round', 'Rond', 'O'), kw('Contour', 'Contour', 'C', 'Polyligne fermée existante')], 'Rectangle');
  let shape: Parameters<typeof createPool>[1];
  if (k === 'Rectangle') {
    const c = await getPoint(ctx, 'Coin intérieur (haut des parois)');
    const L = (await getDistance(ctx, 'Longueur intérieure (X)', { defaultValue: 3000 })) as number;
    const W = (await getDistance(ctx, 'Largeur intérieure (Y)', { defaultValue: 2000 })) as number;
    shape = { kind: 'rect', corner: c, L, W };
  } else if (k === 'Round') {
    const c = await getPoint(ctx, 'Centre (haut des parois)');
    const D = (await getDistance(ctx, 'Diamètre intérieur', { defaultValue: 2500 })) as number;
    shape = { kind: 'round', center: c, D };
  } else {
    const r = await pickEntity(ctx, 'Polyligne fermée (contour intérieur, à la hauteur du haut des parois)', { filter: (e) => e.type === 'POLYLINE' && e.closed });
    if (!r || typeof r === 'string') return;
    const e = app.doc.get(r.handle) as Extract<Entity, { type: 'POLYLINE' }>;
    shape = { kind: 'contour', points: e.points.map((p) => ({ ...p })) };
  }
  const depth = (await getDistance(ctx, 'Profondeur intérieure', { defaultValue: 1200 })) as number;
  const wall = (await getDistance(ctx, 'Épaisseur des parois', { defaultValue: 200 })) as number;
  const floor = (await getDistance(ctx, 'Épaisseur du fond', { defaultValue: 200 })) as number;
  const h = await createPool(app, shape, depth, wall, floor, ctx);
  ctx.print(`${solid(app, h).name} créé. EAU pour le remplir.`);
});

const water = cmd('WATER', 'EAU', ['NIVEAUEAU', 'REMPLIRBASSIN', 'ANIMEREAU'], 'Eau d’un bassin : remplissage au niveau voulu, volume et temps de renouvellement, animation de la circulation et des bulles', async (ctx, app) => {
  const k = await getKeyword(ctx, 'Eau', [kw('Fill', 'Remplir', 'R'), kw('Report', 'Bilan', 'B', 'Volume et temps de renouvellement'), kw('Animate', 'Animation', 'A', 'Animation marche / arrêt'), kw('Flow', 'Circulation', 'C'), kw('Bubbles', 'Bulles', 'U')], 'Fill');
  if (k === 'Report') {
    const ws = waterReport(app);
    if (!ws.length) return void ctx.print('Aucune eau dans le dessin (EAU › Remplir).');
    for (const r of ws) ctx.print(waterText(r));
    return;
  }
  if (k === 'Animate') {
    const on = (await getKeyword(ctx, 'Animation', [kw('On', 'Marche', 'M'), kw('Off', 'Arret', 'A')], app.waterFxOn ? 'Off' : 'On')) === 'On';
    app.setWaterFx(on);
    return void ctx.print(on ? 'Animation de l’eau en marche (3D).' : 'Animation de l’eau arrêtée.');
  }
  if (k === 'Flow' || k === 'Bubbles') {
    const ws = waters(app);
    if (!ws.length) return void ctx.print('Aucune eau dans le dessin.');
    const key = k === 'Flow' ? 'circulation' : 'bubbles';
    const on = (await getKeyword(ctx, k === 'Flow' ? 'Circulation' : 'Bulles', [kw('On', 'Marche', 'M'), kw('Off', 'Arret', 'A')], ws[0]!.water![key] === false ? 'On' : 'Off')) === 'On';
    app.doc.transaction('Eau', () => ws.forEach((w) => app.doc.replaceEntity(w.handle, { water: { ...w.water!, [key]: on } })));
    if (on && !app.waterFxOn) app.setWaterFx(true);
    return void ctx.print(`${k === 'Flow' ? 'Circulation' : 'Bulles'} : ${on ? 'oui' : 'non'}.`);
  }
  const r = await pickEntity(ctx, 'Bassin (solide)', { filter: (e) => isBody(e) && !(e as Solid3D).water, keywords: [kw('Contour', 'Contour', 'C', 'Polyligne fermée + fond')] });
  if (!r) return;
  let src: Parameters<typeof fillWater>[1];
  let top: number;
  if (r === 'Contour') {
    const p = await pickEntity(ctx, 'Polyligne fermée (contour de l’eau)', { filter: (e) => e.type === 'POLYLINE' && e.closed });
    if (!p || typeof p === 'string') return;
    const e = app.doc.get(p.handle) as Extract<Entity, { type: 'POLYLINE' }>;
    const bottom = (await getNumber(ctx, 'Altitude du fond (z)', { defaultValue: e.points[0]!.z - 1000, allowNegative: true, allowZero: true })) as number;
    src = { contour: e.points, bottom };
    top = e.points[0]!.z;
  } else if (typeof r === 'string') return;
  else {
    const s = solid(app, r.handle);
    src = { basin: s.handle };
    top = s.comp?.pool ? (await import('../aquatics')).poolShapeOf(s)!.top : s.display.bbox.max.z;
  }
  const level = (await getNumber(ctx, 'Niveau d’eau (z)', { defaultValue: Math.round(top - 100), allowNegative: true, allowZero: true })) as number;
  const h = await fillWater(app, src, level, { ctx });
  for (const rep of waterReport(app).filter((x) => x.handle === h)) ctx.print(waterText(rep));
  if (!app.waterFxOn) app.setWaterFx(true);
});

const list = cmd('COMPONENTLIST', 'LISTECOMPOSANTS', ['NOMENCLATURECOMPOSANTS', 'EQUIPEMENTS'], 'Liste des composants techniques (identifiant, catégorie, propriétés, points, raccordements) ; export CSV ou JSON', async (ctx, app) => {
  const k = await getKeyword(ctx, 'Composants', [kw('List', 'Lister', 'L'), kw('Csv', 'Csv', 'C', 'Tableau pour tableur'), kw('Json', 'Json', 'J', 'Fichier d’échange')], 'List');
  const all = componentSolids(app);
  if (!all.length) return void ctx.print('Aucun composant technique dans le dessin (EQUIPBASSIN, PIECES, PROPTECH).');
  if (k === 'List') {
    for (const s of all) {
      const c = s.comp!;
      const tech = TECH_FIELDS.filter((f) => c[f.key] !== undefined).map((f) => `${f.label} ${c[f.key]}${f.unit ? ` ${f.unit}` : ''}`).join(', ');
      const conn = (c.links ?? []).filter((l) => l.type === 'raccorde').length;
      ctx.print(`- ${c.id} « ${s.name} »${c.category ? ` [${c.category}]` : ''}${tech ? ` : ${tech}` : ''}${c.ports?.length ? ` ; ${c.ports.length} point(s), ${conn} raccordé(s)` : ''}`);
    }
    return;
  }
  const name = `${baseName(app.doc.fileName)}-composants`;
  if (k === 'Csv') {
    const f = await saveFile(tableCsv(componentsTable(app)), { name: `${name}.csv`, mime: 'text/csv', description: 'Tableau CSV', extensions: ['.csv'] });
    if (f) ctx.print(`${all.length} composant(s) écrits dans ${f.name}.`);
  } else {
    const f = await saveFile(JSON.stringify(componentsJson(app), null, 2), { name: `${name}.json`, mime: 'application/json', description: 'Fichier JSON', extensions: ['.json'] });
    if (f) ctx.print(`${all.length} composant(s) écrits dans ${f.name}.`);
  }
});

export const aquaticsCommands: CommandDefinition[] = [propTech, categories, portCmd, connect, assemble, pipe, relation, explodeCmd, poolPart, editComp, pool, water, list];
