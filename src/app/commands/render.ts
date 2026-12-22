/**
 * Rendu réaliste : MATERIAU attribue un matériau (acier, laiton, PLA, verre…) aux solides ;
 * MATIERES plaque un matériau d'aspect réel de la bibliothèque intégrée (pelouse, carrelage,
 * plâtre, béton, bois, pierre bleue…, avec relief et rugosité) à sa taille réelle ;
 * TEXTURE plaque une image sur leurs faces (taille du motif réglable, relief tiré de l'image) ; LUMIERE pose une
 * ampoule, un projecteur ou un soleil ; LUMIERES règle lumières et ambiance avec aperçu en
 * direct ; RENDU produit une image PNG haute définition (styles Rendu et Photoréaliste) ;
 * RAYONS calcule une image photoréaliste par lancer de rayons (lumière globale, reflets et
 * réfractions physiques, ombres douces), qui s'affine passe après passe.
 */
import type { CommandContext, CommandDefinition, Vec3 } from '../../core/commands';
import type { Entity } from '../../core/document/Document';
import { materialById, MATERIALS } from '../../core/materials';
import { defaultLight, LIGHT_PRESETS, newTextureId, reliefPercent, sanitizeLight, type LightKind, type TextureMapping } from '../../core/render';
import { libraryTexture, libraryUrl, type LibraryTexture } from '../../core/textureLibrary';
import { baseName, saveFile } from '../../io/fileAccess';
import type { AppHost, RaytraceSettings } from '../AppHost';
import { cmd, fmt, getAngle, getDistance, getKeyword, getNumber, getPoint, getString, isBody, kw, selectObjects } from './helpers';
import { formatMinutes, parseMinutes, sanitizeSun, SUN_PLACES, sunDirection } from '../../core/sun';
import { fogOf, sanitizeFog, sunOf } from '../../core/render';

type Solid = Extract<Entity, { type: '3DSOLID' }>;

/** Boîte des solides visibles (placement des lumières, taille de motif proposée). */
function solidsBox(app: AppHost, handles?: string[]): { min: Vec3; max: Vec3 } | null {
  const list = (handles ? handles.map((h) => app.doc.get(h)) : app.doc.all()).filter((e): e is Solid => !!e && e.type === '3DSOLID' && !e.hidden);
  if (!list.length) return null;
  const bs = list.map((e) => e.display.bbox);
  return {
    min: { x: Math.min(...bs.map((b) => b.min.x)), y: Math.min(...bs.map((b) => b.min.y)), z: Math.min(...bs.map((b) => b.min.z)) },
    max: { x: Math.max(...bs.map((b) => b.max.x)), y: Math.max(...bs.map((b) => b.max.y)), z: Math.max(...bs.map((b) => b.max.z)) },
  };
}

/** Passe au style Photoréaliste si la vue n'est pas déjà dans un style à ombres. */
function ensureRenderStyle(app: AppHost, ctx: CommandContext): void {
  if (app.settings.workspace !== '3d') return;
  const s = app.settings.visualStyle;
  if (s !== 'render' && s !== 'photo') {
    app.set('visualStyle', 'photo');
    ctx.print('Style visuel : Photoréaliste.');
  }
}

const material = cmd('MATERIAL', 'MATERIAU', ['MATERIAUX', 'MAT'], 'Attribue un matériau de rendu aux solides (métaux, plastiques, bois, verre…)', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez les solides', isBody);
  if (!hs.length) return;
  const first = app.doc.get(hs[0]!) as Extract<Entity, { type: '3DSOLID' }>;
  const v = await app.ui.form({
    title: 'Matériau',
    intro: `${hs.length} solide(s). Les plastiques gardent la couleur de l’objet ; visible dans les styles Réaliste et Rendu.`,
    fields: [
      {
        key: 'material',
        label: 'Matériau',
        type: 'select',
        value: first.material ?? '',
        options: [{ value: '', label: 'Aucun (couleur seule)' }, ...[...(app.doc.renderEnv.materials ?? []), ...MATERIALS].map((m) => ({ value: m.id, label: `${m.group} — ${m.label}` }))],
      },
      { key: 'render', label: 'Passer au style Rendu (ombres)', type: 'checkbox', value: app.settings.visualStyle !== 'render' },
    ],
    ok: 'Appliquer',
  });
  if (!v) return;
  const id = String(v.material) || undefined;
  app.doc.transaction('Matériau', () => hs.forEach((h) => app.doc.replaceEntity(h, { material: id })));
  if (v.render) app.set('visualStyle', 'render');
  ctx.print(`${hs.length} solide(s) : ${materialById(id)?.label ?? 'sans matériau'}.`);
});

const SIZES: Record<string, [number, number] | null> = {
  view: null,
  hd: [1920, 1080],
  qhd: [2560, 1440],
  uhd: [3840, 2160],
  square: [2048, 2048],
};

const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp,.bmp,.gif';
const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp', gif: 'image/gif' };

/** Ajoute une image au dessin (dimensions lues pour garder les proportions du motif). */
async function importTexture(app: AppHost, file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = file.type || IMAGE_MIME[ext] || 'image/png';
  const data = new Uint8Array(await file.arrayBuffer());
  let width: number | undefined, height: number | undefined;
  try {
    const bmp = await createImageBitmap(new Blob([data], { type: mime }));
    width = bmp.width;
    height = bmp.height;
    bmp.close();
  } catch {
    throw new Error(`« ${file.name} » n’est pas une image lisible (PNG, JPEG, WebP, BMP ou GIF).`);
  }
  const id = newTextureId(app.doc.textures);
  app.doc.addTexture({ id, name: file.name, mime, data, width, height }, 'Texture');
  return id;
}

const texture = cmd('TEXTURE', 'TEXTURE', ['TEXTURES', 'PLAQUER'], 'Plaque une image (bois, métal brossé, logo…) sur les faces des solides, avec la taille du motif réglable', async (ctx, app) => {
  const hs = await selectObjects(ctx, 'Choisissez les solides à texturer', isBody);
  if (!hs.length) return;
  const first = app.doc.get(hs[0]!) as Solid;
  const cur = first.texture;
  const box = solidsBox(app, hs);
  const span = box ? Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) : 100;
  const known = Object.values(app.doc.textures);
  const v = await app.ui.form({
    title: 'Texture',
    intro: `${hs.length} solide(s). L’image est projetée sur chaque face selon son orientation (dessus, côtés, avant) et répétée en mosaïque. Visible dans les styles Réaliste, Rendu et Photoréaliste.`,
    fields: [
      {
        key: 'image',
        label: 'Image',
        type: 'select',
        value: cur && app.doc.textures[cur.ref] ? cur.ref : '+new',
        options: [
          { value: '+lib', label: 'Bibliothèque de matériaux réalistes…' },
          { value: '+new', label: 'Choisir une image sur le disque…' },
          ...known.map((t) => ({ value: t.id, label: t.library ? `${t.name} (bibliothèque)` : t.name })),
          ...(cur ? [{ value: '+none', label: 'Retirer la texture' }] : []),
        ],
      },
      { key: 'size', label: 'Taille du motif (mm)', type: 'number', value: cur?.size ?? Math.max(1, Math.round(span / 2)), min: 0.01, hint: 'Largeur d’une image sur la pièce : plus petit = motif plus serré' },
      { key: 'angle', label: 'Rotation du motif (°)', type: 'number', value: cur?.angle ?? 0 },
      { key: 'offsetU', label: 'Décalage horizontal (mm)', type: 'number', value: cur?.offsetU ?? 0 },
      { key: 'offsetV', label: 'Décalage vertical (mm)', type: 'number', value: cur?.offsetV ?? 0 },
      {
        key: 'relief',
        label: 'Relief (%)',
        type: 'number',
        value: cur ? reliefPercent(cur, app.doc.textures[cur.ref]) : 0,
        min: 0,
        max: 400,
        step: 10,
        hint: 'Photo : relief tiré des clairs et des sombres de l’image (essayez 100 %) ; bibliothèque : 100 % = relief réel ; 0 = lisse',
      },
      { key: 'photo', label: 'Passer au style Photoréaliste', type: 'checkbox', value: app.settings.visualStyle !== 'photo' && app.settings.visualStyle !== 'render' && app.settings.visualStyle !== 'realistic' },
    ],
    ok: 'Appliquer',
  });
  if (!v) return;
  if (v.image === '+lib') return applyLibrary(ctx, app, hs);
  if (v.image === '+none') {
    app.doc.transaction('Retirer la texture', () => hs.forEach((h) => app.doc.replaceEntity(h, { texture: undefined })));
    ctx.print(`Texture retirée de ${hs.length} solide(s).`);
    return;
  }
  const size = Number(v.size);
  if (!(size > 0)) return ctx.print('Taille du motif invalide.');
  app.doc.beginGroup('Texture');
  try {
    let ref = String(v.image);
    if (ref === '+new') {
      const file = await app.ui.openFile(IMAGE_ACCEPT);
      if (!file) return;
      ref = await importTexture(app, file);
    }
    const relief = Math.max(0, Math.min(400, Number(v.relief) || 0));
    const isLib = !!app.doc.textures[ref]?.library;
    const mapping: TextureMapping = {
      ref,
      size,
      ...(Number(v.angle) ? { angle: Number(v.angle) } : {}),
      ...(Number(v.offsetU) ? { offsetU: Number(v.offsetU) } : {}),
      ...(Number(v.offsetV) ? { offsetV: Number(v.offsetV) } : {}),
      // valeur par défaut omise : 100 % pour la bibliothèque, 0 % (lisse) pour une image importée
      ...(relief !== (isLib ? 100 : 0) ? { relief } : {}),
    };
    app.doc.transaction('Texture', () => hs.forEach((h) => app.doc.replaceEntity(h, { texture: mapping })));
    const def = app.doc.textures[ref]!;
    ctx.print(`Texture « ${def.name} » sur ${hs.length} solide(s), motif de ${fmt(size)} mm${def.width && def.height ? ` × ${fmt((size * def.height) / def.width)} mm` : ''}.`);
  } finally {
    app.doc.endGroup();
  }
  if (v.photo) app.set('visualStyle', 'photo');
  else if (app.settings.visualStyle !== 'photo' && app.settings.visualStyle !== 'render' && app.settings.visualStyle !== 'realistic') ctx.print('La texture se voit dans les styles Réaliste, Rendu et Photoréaliste.');
});

/** Image de couleur d'un matériau de la bibliothèque, ajoutée au dessin une seule fois. */
export async function libraryTextureRef(app: AppHost, lib: LibraryTexture): Promise<string> {
  const known = Object.values(app.doc.textures).find((t) => t.library === lib.id);
  if (known) return known.id;
  const res = await fetch(libraryUrl(lib.id, 'couleur'));
  if (!res.ok) throw new Error(`Image de « ${lib.label} » introuvable dans l’application.`);
  const data = new Uint8Array(await res.arrayBuffer());
  let width: number | undefined, height: number | undefined;
  try {
    const bmp = await createImageBitmap(new Blob([data], { type: 'image/webp' }));
    width = bmp.width;
    height = bmp.height;
    bmp.close();
  } catch {
    // tailles d'information seulement
  }
  const id = newTextureId(app.doc.textures);
  app.doc.addTexture({ id, name: lib.label, mime: 'image/webp', data, width, height, library: lib.id }, 'Texture');
  return id;
}

/** Fenêtre de la bibliothèque puis application aux solides `hs`. */
async function applyLibrary(ctx: CommandContext, app: AppHost, hs: string[]): Promise<void> {
  const first = app.doc.get(hs[0]!) as Solid;
  const cur = first.texture;
  const curDef = cur ? app.doc.textures[cur.ref] : undefined;
  const r = await app.ui.textureLibrary({
    solids: hs.length,
    ...(curDef?.library && cur ? { id: curDef.library, size: cur.size, angle: cur.angle ?? 0, relief: reliefPercent(cur, curDef) } : {}),
  });
  if (!r?.id) return;
  const lib = libraryTexture(r.id);
  if (!lib) return;
  const size = r.size && r.size > 0 ? r.size : lib.size;
  const relief = Math.max(0, Math.min(400, r.relief ?? 100));
  app.doc.beginGroup(`Matière : ${lib.label}`);
  try {
    const ref = await libraryTextureRef(app, lib);
    const mapping: TextureMapping = { ref, size, ...(r.angle ? { angle: r.angle } : {}), ...(relief !== 100 ? { relief } : {}) };
    // un matériau choisi avant (acier, PLA…) masquerait la rugosité propre de la matière
    app.doc.transaction(`Matière : ${lib.label}`, () => hs.forEach((h) => app.doc.replaceEntity(h, { texture: mapping, material: undefined })));
  } finally {
    app.doc.endGroup();
  }
  const s = app.settings.visualStyle;
  if (app.settings.workspace === '3d' && s !== 'photo' && s !== 'render' && s !== 'realistic') {
    app.set('visualStyle', 'photo');
    ctx.print('Style visuel : Photoréaliste.');
  }
  ctx.print(`${lib.label} sur ${hs.length} solide(s), motif de ${fmt(size)} mm${size === lib.size ? ' (taille réelle)' : ''}, relief ${fmt(relief)} %.`);
}

const library = cmd(
  'MATERIALLIBRARY',
  'MATIERES',
  ['BIBLIOTEXTURES', 'TEXTURESREELLES', 'BIBLIOMATIERES', 'MATIERE'],
  'Bibliothèque de matériaux réalistes (pelouse, carrelage, plâtre, béton, macadam, bois, pierre bleue…) plaqués à leur taille réelle, avec relief',
  async (ctx, app) => {
    const hs = await selectObjects(ctx, 'Choisissez les solides à habiller', isBody);
    if (!hs.length) return;
    await applyLibrary(ctx, app, hs);
  },
);

const KIND_KW: Record<string, LightKind> = { Point: 'point', Spot: 'spot', Sun: 'directional' };

const light = cmd('LIGHT', 'LUMIERE', ['LAMPE', 'NOUVELLELUMIERE'], 'Pose une source de lumière (ampoule, projecteur ou soleil) réglable en couleur et en intensité', async (ctx, app) => {
  if (app.settings.workspace !== '3d') return ctx.print('Les lumières se posent dans l’espace 3D (bouton 3D de la barre de titre).');
  const k = await getKeyword(ctx, 'Type de lumière', [kw('Point', 'Ampoule', 'A', 'Lampe ponctuelle qui éclaire dans toutes les directions'), kw('Spot', 'Projecteur', 'P', 'Cône de lumière dirigé vers un point'), kw('Sun', 'Soleil', 'S', 'Lumière parallèle venant de très loin')], 'Point');
  const kind = KIND_KW[k] ?? 'point';
  const box = solidsBox(app);
  const c: Vec3 = box ? { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 } : { x: 0, y: 0, z: 0 };
  const r = box ? Math.max(1, Math.hypot(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) / 2) : 50;
  let position: Vec3, target: Vec3 = { ...c };
  if (kind === 'directional') {
    const az = await getAngle(ctx, 'Direction d’où vient le soleil, vue de dessus (azimut, 0° = +X)', { defaultValue: (225 * Math.PI) / 180, basePoint: c });
    const el = await getAngle(ctx, 'Hauteur du soleil au-dessus de l’horizon', { defaultValue: (50 * Math.PI) / 180 });
    const a = typeof az === 'number' ? az : (225 * Math.PI) / 180, e = typeof el === 'number' ? el : (50 * Math.PI) / 180;
    position = { x: c.x + r * 3 * Math.cos(e) * Math.cos(a), y: c.y + r * 3 * Math.cos(e) * Math.sin(a), z: c.z + r * 3 * Math.sin(e) };
  } else {
    const p = await getPoint(ctx, 'Spécifiez l’emplacement de la lampe (vue de dessus, ou x,y,z)');
    const h = await getDistance(ctx, 'Hauteur de la lampe (z)', { defaultValue: Math.round(Math.max(p.z, (box?.max.z ?? 0) + r)) });
    position = { x: p.x, y: p.y, z: typeof h === 'number' ? h : p.z };
    if (kind === 'spot') target = await getPoint(ctx, 'Point visé par le projecteur', { defaultValue: { x: Math.round(c.x), y: Math.round(c.y), z: Math.round(box?.min.z ?? 0) }, basePoint: position });
  }
  const l = defaultLight(app.doc.lights, kind, position, target);
  const v = await app.ui.form({
    title: l.name,
    intro: 'Couleur et intensité (100 % = éclairage de référence au centre du modèle). Réglages fins et aperçu en direct : LUMIERES.',
    fields: [
      { key: 'color', label: 'Couleur', type: 'color', value: l.color, options: LIGHT_PRESETS.map((p) => ({ value: p.color, label: p.label })) },
      { key: 'intensity', label: 'Intensité (%)', type: 'number', value: 100, min: 0, max: 2000, step: 5 },
      ...(kind === 'spot' ? [{ key: 'angle', label: 'Ouverture du cône (°)', type: 'number' as const, value: 30, min: 1, max: 89 }] : []),
    ],
    ok: 'Poser',
  });
  if (!v) return;
  const def = sanitizeLight({ ...l, color: String(v.color), intensity: Number(v.intensity), shadows: !!v.shadows, ...(kind === 'spot' ? { angle: Number(v.angle) } : {}) });
  app.doc.setRender({ lights: [...app.doc.lights, def] }, 'Lumière');
  ensureRenderStyle(app, ctx);
  ctx.print(`${def.name} posée (${Math.round(def.intensity)} %). LUMIERES pour la régler, l’éteindre ou la supprimer.`);
});

const lights = cmd('LIGHTLIST', 'LUMIERES', ['AMBIANCE', 'ECLAIRAGE', 'GESTLUMIERES'], 'Lumières et ambiance du rendu réaliste : couleur, intensité, environnement, exposition, aperçu en direct', async (ctx, app) => {
  if (app.settings.workspace !== '3d') return ctx.print('Les lumières se règlent dans l’espace 3D (bouton 3D de la barre de titre).');
  const prev = app.settings.visualStyle;
  ensureRenderStyle(app, ctx);
  const r = await app.ui.renderPanel({ lights: app.doc.lights, env: app.doc.renderEnv });
  app.viewport?.previewRender(null);
  if (!r) {
    if (prev !== app.settings.visualStyle) app.set('visualStyle', prev);
    return;
  }
  app.doc.setRender({ lights: r.lights, env: r.env }, 'Lumières et ambiance');
  const on = r.lights.filter((l) => l.on).length;
  ctx.print(`${r.lights.length} lumière(s) dont ${on} allumée(s).`);
});

const render = cmd('RENDER', 'RENDU', ['REN', 'IMAGERENDU'], 'Image de rendu réaliste (matériaux, reflets, ombres) en PNG haute définition', async (ctx, app) => {
  const vp = app.viewport;
  if (!vp) return ctx.print('Aucune vue 3D.');
  if (app.settings.workspace !== '3d') return ctx.print('Le rendu se fait dans l’espace 3D (bouton 3D de la barre de titre).');
  const view = vp.viewSize();
  const v = await app.ui.form({
    title: 'Image de rendu',
    intro: 'Cadrez la vue souhaitée avant de lancer le rendu. Matériaux : MATERIAU ; images sur les faces : TEXTURE ; lumières et ambiance : LUMIERES.',
    fields: [
      {
        key: 'size',
        label: 'Taille',
        type: 'select',
        value: 'hd',
        options: [
          { value: 'view', label: `Vue actuelle (${view.w} × ${view.h})` },
          { value: 'hd', label: 'Full HD 1920 × 1080' },
          { value: 'qhd', label: '2560 × 1440' },
          { value: 'uhd', label: '4K 3840 × 2160' },
          { value: 'square', label: 'Carré 2048 × 2048' },
        ],
      },
      {
        key: 'quality',
        label: 'Rendu',
        type: 'select',
        value: app.settings.visualStyle === 'render' ? 'render' : 'photo',
        options: [
          { value: 'raytrace', label: 'Lancer de rayons (qualité photo : lumière globale, verre, ombres exactes)' },
          { value: 'photo', label: 'Photoréaliste (lumières, ambiance, textures)' },
          { value: 'render', label: 'Rendu (ombres portées)' },
          { value: 'realistic', label: 'Réaliste (sans ombres)' },
        ],
      },
      {
        key: 'bg',
        label: 'Fond',
        type: 'select',
        value: app.settings.visualStyle === 'photo' && app.doc.renderEnv.background === 'environment' ? 'environment' : 'studio',
        options: [
          { value: 'environment', label: 'Environnement (style Photoréaliste)' },
          { value: 'studio', label: 'Studio (dégradé clair)' },
          { value: '#ffffff', label: 'Blanc' },
          { value: '#212830', label: 'Sombre (comme l’écran)' },
          { value: 'none', label: 'Transparent' },
        ],
      },
      { key: 'shadows', label: 'Ombres portées', type: 'checkbox', value: true },
      { key: 'aa', label: 'Lissage maximal (plus lent)', type: 'checkbox', value: true },
    ],
    ok: 'Rendre',
  });
  if (!v) return;
  const size = SIZES[String(v.size)] ?? [view.w, view.h];
  if (v.quality === 'raytrace') {
    const bg = String(v.bg);
    return openRaytrace(ctx, app, { width: size[0], height: size[1], background: bg === 'none' ? 'transparent' : bg === '#ffffff' ? 'white' : bg === '#212830' ? 'screen' : bg === 'studio' ? 'studio' : 'environment' });
  }
  const prev = app.settings.visualStyle;
  const want = v.quality === 'render' ? 'render' : v.quality === 'realistic' ? 'realistic' : 'photo';
  const selection = app.selection.list();
  app.selection.clear();
  if (prev !== want) app.set('visualStyle', want);
  ctx.print(`Rendu ${size[0]} × ${size[1]}…`);
  await new Promise((r) => setTimeout(r, 80)); // reconstruction des matériaux
  let blob: Blob | null;
  try {
    const bg = String(v.bg);
    blob = await vp.renderImage(size[0], size[1], bg === 'none' ? null : bg === 'environment' && want !== 'photo' ? 'studio' : bg, v.aa ? 2 : 1);
  } finally {
    if (prev !== want) app.set('visualStyle', prev);
    app.selection.set(selection);
  }
  if (!blob) return ctx.print('Le rendu a échoué.');
  const data = new Uint8Array(await blob.arrayBuffer());
  const t = await saveFile(data, { name: `${baseName(app.doc.fileName)}-rendu.png`, mime: 'image/png', description: 'Image PNG', extensions: ['.png'] });
  if (t) {
    ctx.print(`Image de rendu enregistrée : ${t.name} (${fmt(data.length / 1024, 0)} Ko).`);
    app.ui.toast(`Rendu enregistré : ${t.name}`, 'success');
  }
});

/** Réglages de départ du lancer de rayons, tirés de l'ambiance du dessin. */
export function raytraceDefaults(app: AppHost, p: Partial<RaytraceSettings> = {}): RaytraceSettings {
  const view = app.viewport?.viewSize() ?? { w: 1280, h: 720 };
  const env = app.doc.renderEnv;
  return {
    width: view.w,
    height: view.h,
    maxSamples: 128,
    bounces: 5,
    background: env.background === 'environment' ? 'environment' : 'screen',
    floor: env.ground ? 'studio' : 'none',
    softness: 35,
    denoise: true,
    exposure: env.exposure,
    toneMapping: 'aces',
    fStop: 0,
    ...p,
  };
}

async function openRaytrace(ctx: CommandContext, app: AppHost, p: Partial<RaytraceSettings> = {}): Promise<void> {
  const vp = app.viewport;
  if (!vp?.raytrace) return ctx.print('Le lancer de rayons demande une vue 3D.');
  if (app.settings.workspace !== '3d') return ctx.print('Le rendu se fait dans l’espace 3D (bouton 3D de la barre de titre).');
  const prev = app.settings.visualStyle;
  const selection = app.selection.list();
  app.selection.clear();
  // les matériaux et textures de la vue Photoréaliste servent de base au lancer de rayons
  if (prev !== 'photo') app.set('visualStyle', 'photo');
  await new Promise((r) => setTimeout(r, 80));
  ctx.print('Lancer de rayons : l’image s’affine passe après passe ; Enregistrer l’image… à tout moment.');
  try {
    await app.ui.raytracePanel(raytraceDefaults(app, p));
  } finally {
    if (prev !== 'photo') app.set('visualStyle', prev);
    app.selection.set(selection);
  }
}

const raytrace = cmd('RAYTRACE', 'RAYONS', ['LANCERRAYONS', 'RENDUPHOTO', 'RENDURAYONS', 'PATHTRACE'], 'Rendu photoréaliste par lancer de rayons : lumière globale, reflets et réfractions physiques, ombres douces, image qui s’affine', async (ctx, app) => {
  await openRaytrace(ctx, app);
});


/**
 * CIELHDR : ciel en image HDR (.hdr, .exr) importée — éclairage et reflets réalistes d'un lieu
 * réel, et fond de l'image. Rotation et intensité réglables ; retirer revient à l'ambiance choisie.
 */
const hdriCmd = cmd('HDRI', 'CIELHDR', ['HDR', 'CIELIMAGE', 'ENVIRONNEMENTHDR'], 'Ciel en image HDR (.hdr, .exr) : éclairage, reflets et fond du rendu réaliste', async (ctx, app) => {
  const cur = app.doc.renderEnv.hdri;
  const k = cur
    ? await getKeyword(ctx, `Ciel HDR « ${app.doc.textures[cur.ref]?.name ?? '?'} » (rotation ${cur.rotation}°, intensité ${cur.intensity} %)`, [kw('Load', 'Charger', 'C'), kw('Rotate', 'Rotation', 'R'), kw('Intensity', 'Intensité', 'I'), kw('Remove', 'Retirer', 'RE')], 'Rotate')
    : 'Load';
  if (k === 'Remove') {
    app.doc.setRender({ env: { ...app.doc.renderEnv, hdri: undefined } }, 'Ciel HDR');
    return ctx.print('Ciel HDR retiré : l’ambiance choisie dans LUMIERES éclaire de nouveau la scène.');
  }
  if (k === 'Rotate' && cur) {
    const a = await getNumber(ctx, 'Rotation du ciel autour de la verticale (°)', { defaultValue: cur.rotation, allowNegative: true });
    if (typeof a === 'number') app.doc.setRender({ env: { ...app.doc.renderEnv, hdri: { ...cur, rotation: ((a % 360) + 360) % 360 } } }, 'Ciel HDR');
    return;
  }
  if (k === 'Intensity' && cur) {
    const a = await getNumber(ctx, 'Intensité (%)', { defaultValue: cur.intensity });
    if (typeof a === 'number') app.doc.setRender({ env: { ...app.doc.renderEnv, hdri: { ...cur, intensity: Math.max(0, Math.min(1000, a)) } } }, 'Ciel HDR');
    return;
  }
  const { HDRI_ACCEPT, hdriMime, hdriTexture } = await import('../../render/hdri');
  const file = await app.ui.openFile(HDRI_ACCEPT);
  if (!file) return;
  const mime = hdriMime(file.name);
  if (!mime) return ctx.print('Choisissez une image HDR (.hdr ou .exr).');
  const data = new Uint8Array(await file.arrayBuffer());
  let width = 0, height = 0;
  try {
    const t = hdriTexture({ id: 'test', name: file.name, mime, data });
    width = t.image.width;
    height = t.image.height;
  } catch {
    return ctx.print(`« ${file.name} » n’est pas une image HDR lisible.`);
  }
  const id = newTextureId(app.doc.textures);
  app.doc.transaction('Ciel HDR', () => {
    app.doc.addTexture({ id, name: file.name, mime, data, width, height }, 'Ciel HDR');
    app.doc.setRender({ env: { ...app.doc.renderEnv, hdri: { ref: id, rotation: cur?.rotation ?? 0, intensity: cur?.intensity ?? 100 }, background: 'environment' } }, 'Ciel HDR');
  });
  ensureRenderStyle(app, ctx);
  ctx.print(`Ciel HDR « ${file.name} » (${width} × ${height}) : il éclaire la scène en Photoréaliste et dans le lancer de rayons. CIELHDR pour le tourner ou le retirer.`);
});

/** Rendu interactif en cours (style à rétablir à l'arrêt). */
let live: { style: AppHost['settings']['visualStyle']; app: AppHost } | null = null;

/** Rendu interactif dans la vue actif ? (bouton du ruban) */
export function liveRaytraceOn(app: AppHost): boolean {
  return !!live && live.app === app;
}

/** Arrête le rendu interactif (rétablit le style visuel d'avant). */
export function stopLiveRaytrace(app: AppHost): void {
  if (!live || live.app !== app) return;
  const prev = live.style;
  live = null;
  app.viewport?.liveRaytrace?.(null);
  if (app.settings.visualStyle === 'photo' && prev !== 'photo') app.set('visualStyle', prev);
  app.emit('settings');
}

/**
 * RAYONSDIRECT : rendu par lancer de rayons directement dans la vue, qui s'affine quand la vue
 * s'arrête ; on continue à tourner autour du modèle et à le modifier. Relancer la commande l'arrête.
 */
const liveRaytrace = cmd('LIVERAYTRACE', 'RAYONSDIRECT', ['RENDUDIRECT', 'RENDUINTERACTIF', 'RENDUVUE'], 'Rendu interactif par lancer de rayons dans la vue (relancer pour arrêter)', async (ctx, app) => {
  if (liveRaytraceOn(app)) {
    stopLiveRaytrace(app);
    return ctx.print('Rendu interactif arrêté.');
  }
  const vp = app.viewport;
  if (!vp?.liveRaytrace) return ctx.print('Le rendu interactif demande une vue 3D.');
  if (app.settings.workspace !== '3d') return ctx.print('Le rendu se fait dans l’espace 3D (bouton 3D de la barre de titre).');
  if (!app.doc.all().some((e) => e.type === '3DSOLID' && app.doc.isVisible(e))) return ctx.print('Aucun solide visible à rendre.');
  live = { style: app.settings.visualStyle, app };
  // les matériaux et textures de la vue Photoréaliste servent de base au lancer de rayons
  if (app.settings.visualStyle !== 'photo') app.set('visualStyle', 'photo');
  await new Promise((r) => setTimeout(r, 80));
  const sky = !!app.doc.renderEnv.hdri || app.doc.renderEnv.environment === 'outdoor';
  vp.liveRaytrace(raytraceDefaults(app, { maxSamples: 512, ...(sky ? { background: 'sky' as const } : {}) }));
  app.emit('settings');
  ctx.print('Rendu interactif : tournez autour du modèle, l’image s’affine à l’arrêt. RAYONSDIRECT de nouveau pour arrêter.');
});

/** EDITMATIERE : matériaux personnels du dessin (aperçu sur sphère), appliqués aux solides choisis. */
const materialEditor = cmd('MATEDIT', 'EDITMATIERE', ['EDITEURMATERIAUX', 'MATPERSO', 'NOUVEAUMATERIAU'], 'Éditeur de matériaux : couleur, rugosité, métal, vernis, verre, matière lumineuse, avec aperçu', async (ctx, app) => {
  const pre = app.selection.list().filter((h) => { const e = app.doc.get(h); return !!e && isBody(e); });
  const hs = pre.length ? pre : await selectObjects(ctx, 'Choisissez les solides à habiller (Entrée : modifier les matériaux seulement)', isBody).catch(() => [] as string[]);
  const first = hs.length ? (app.doc.get(hs[0]!) as Solid | undefined) : undefined;
  const r = await app.ui.materialEditor(hs.length, first?.material ?? null);
  if (!r) return;
  app.doc.transaction('Matériaux personnels', () => {
    app.doc.setRender({ env: { ...app.doc.renderEnv, materials: r.materials.length ? r.materials : undefined } }, 'Matériaux personnels');
    if (r.apply) for (const h of hs) app.doc.replaceEntity(h, { material: r.apply });
  });
  ctx.print(`${r.materials.length} matériau(x) personnel(s)${r.apply ? ` ; « ${r.materials.find((m) => m.id === r.apply)?.label} » sur ${hs.length} solide(s)` : ''}.`);
});

/** Ouvre la fenêtre « Style de la vue » sur un onglet ; OK enregistre soleil et brouillard dans le dessin. */
async function viewStyle(ctx: CommandContext, app: AppHost, tab: 'edges' | 'sun' | 'fog'): Promise<void> {
  if (app.settings.workspace !== '3d') return ctx.print('Le style de la vue se règle dans l’espace 3D (bouton 3D de la barre de titre).');
  const r = await app.ui.viewStylePanel(tab);
  app.viewport?.previewRender(null);
  if (!r) return;
  const before = app.doc.renderEnv;
  if (JSON.stringify(before.sun) !== JSON.stringify(r.env.sun) || JSON.stringify(before.fog) !== JSON.stringify(r.env.fog)) app.doc.setRender({ env: r.env }, 'Soleil et brouillard');
  const s = sunOf(app.doc.renderEnv);
  if (s.enabled) {
    const d = sunDirection(s);
    ctx.print(`Soleil : ${s.place}, ${s.date.split('-').reverse().join('/')} à ${formatMinutes(s.minutes)} — hauteur ${fmt(d.elevation)}°, azimut ${Math.round(d.azimuth)}°.`);
  }
}

const edgesCmd = cmd('EDGESTYLE', 'ARETES', ['STYLEARETES', 'PROFILS'], 'Arêtes du style visuel : affichage, couleur, arêtes cachées, profils épais, dépassements, main levée', (ctx, app) => viewStyle(ctx, app, 'edges'), { transparent: true });

const sunCmd = cmd('SUNSTUDY', 'SOLEIL', ['OMBRES', 'ENSOLEILLEMENT'], 'Soleil réel : lieu, date, heure ; ombres en direct dans la vue 3D', (ctx, app) => viewStyle(ctx, app, 'sun'), { transparent: true });

const fogCmd = cmd('FOG', 'BROUILLARD', ['BRUME'], 'Brouillard de profondeur de la vue 3D', (ctx, app) => viewStyle(ctx, app, 'fog'), { transparent: true });

/** REGLERSOLEIL : réglage du soleil réel à la ligne de commande (scripts). */
const sunLine = cmd('SUNSET', 'REGLERSOLEIL', ['SOLEILHEURE'], 'Soleil réel à la ligne de commande : activer, heure, date, lieu, nord', async (ctx, app) => {
  let s = sanitizeSun(sunOf(app.doc.renderEnv));
  for (;;) {
    const k = await getKeyword(
      ctx,
      `Soleil ${s.enabled ? 'activé' : 'désactivé'} (${s.place}, ${s.date}, ${formatMinutes(s.minutes)}, nord ${s.north}°)`,
      [kw('On', 'Activer', 'A'), kw('Off', 'Désactiver', 'D'), kw('Time', 'Heure', 'H'), kw('Date', 'Date', 'DA'), kw('Place', 'Lieu', 'L'), kw('North', 'Nord', 'N'), kw('Shadows', 'Ombres', 'O', 'Ombres en direct dans les styles sans rendu'), kw('Exit', 'Quitter', 'Q')],
      'Exit',
    );
    if (k === 'Exit') break;
    if (k === 'On' || k === 'Off') s = { ...s, enabled: k === 'On' };
    else if (k === 'Time') {
      const t = await getString(ctx, 'Heure locale (hh:mm)', formatMinutes(s.minutes));
      const m = t === null ? null : parseMinutes(t);
      if (m === null) ctx.print('Heure illisible (exemple : 14:30).');
      else s = { ...s, minutes: m, enabled: true };
    } else if (k === 'Date') {
      const t = await getString(ctx, 'Date (jj/mm/aaaa ou aaaa-mm-jj)', s.date);
      const a = t?.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
      const iso = a ? `${a[3]}-${a[2]!.padStart(2, '0')}-${a[1]!.padStart(2, '0')}` : t?.trim();
      if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso))) s = { ...s, date: iso, enabled: true };
      else ctx.print('Date illisible (exemple : 21/06/2026).');
    } else if (k === 'Place') {
      const t = await getString(ctx, `Ville (${SUN_PLACES.slice(0, 6).map((p) => p.name).join(', ')}…) ou latitude,longitude`, s.place);
      const ll = t?.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*[;,]\s*(-?\d+(?:[.,]\d+)?)$/);
      const p = SUN_PLACES.find((x) => x.name.toLowerCase() === t?.trim().toLowerCase());
      if (p) s = { ...s, place: p.name, latitude: p.latitude, longitude: p.longitude, utcOffset: p.utcOffset };
      else if (ll) s = { ...s, place: 'Personnalisé', latitude: Number(ll[1]!.replace(',', '.')), longitude: Number(ll[2]!.replace(',', '.')) };
      else ctx.print('Lieu inconnu : choisissez une ville de la liste ou tapez latitude,longitude.');
    } else if (k === 'North') {
      const n = await getNumber(ctx, 'Angle du nord (°, sens horaire depuis le haut du plan)', { defaultValue: s.north });
      if (typeof n === 'number') s = { ...s, north: n };
    } else if (k === 'Shadows') s = { ...s, liveShadows: !s.liveShadows };
    s = sanitizeSun(s);
    app.doc.setRender({ env: { ...app.doc.renderEnv, sun: s } }, 'Soleil');
  }
  if (s.enabled) {
    const d = sunDirection(s);
    ctx.print(`Soleil : hauteur ${fmt(d.elevation)}°, azimut ${Math.round(d.azimuth)}°${d.elevation < 0 ? ' (sous l’horizon)' : ''}.`);
  }
});

/** REGLERBROUILLARD : brouillard à la ligne de commande (scripts). */
const fogLine = cmd('FOGSET', 'REGLERBROUILLARD', [], 'Brouillard à la ligne de commande : activer, début, fin', async (ctx, app) => {
  let f = sanitizeFog(fogOf(app.doc.renderEnv));
  const k = await getKeyword(ctx, `Brouillard ${f.on ? 'activé' : 'désactivé'} (${f.start} % → ${f.end} %)`, [kw('On', 'Activer', 'A'), kw('Off', 'Désactiver', 'D')], f.on ? 'Off' : 'On');
  f = { ...f, on: k === 'On' };
  if (f.on) {
    const a = await getNumber(ctx, 'Début (% de la profondeur du modèle)', { defaultValue: f.start, allowNegative: true });
    const b = await getNumber(ctx, 'Fin (%)', { defaultValue: f.end });
    f = { ...f, start: typeof a === 'number' ? a : f.start, end: typeof b === 'number' ? b : f.end };
  }
  app.doc.setRender({ env: { ...app.doc.renderEnv, fog: sanitizeFog(f) } }, 'Brouillard');
});

export const renderCommands: CommandDefinition[] = [material, library, texture, light, lights, render, raytrace, edgesCmd, sunCmd, fogCmd, sunLine, fogLine, materialEditor, hdriCmd, liveRaytrace];
