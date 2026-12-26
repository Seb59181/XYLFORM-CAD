/**
 * Représentation JSON des composants techniques (export JSON de LISTECOMPOSANTS)
 * et tableau de nomenclature (CSV). Noms des champs en français, coordonnées en mm.
 */
import { TECH_FIELDS, usedPorts, worldPorts, type Relation } from '../../core/components';
import type { Vec3 } from '../../core/commands';
import type { AppHost } from '../AppHost';
import type { ExtractTable } from '../attributes';
import { componentSolids, type Solid3D } from '../aquatics';
import { partById } from '../parts';

const r3 = (v: number) => Math.round(v * 1000) / 1000;
export const arr = (p: Vec3): [number, number, number] => [r3(p.x), r3(p.y), r3(p.z)];

export interface ComponentJson {
  identifiant: string;
  handle: string;
  nom: string;
  type: string | null;
  categorie: string | null;
  reference: string | null;
  fabricant: string | null;
  dn: number | null;
  debit: number | null;
  puissance: number | null;
  prix: number | null;
  champs: Record<string, string>;
  calque: string;
  couleur: string | null;
  boite: { min: [number, number, number]; max: [number, number, number] };
  volume_mm3: number;
  origine: [number, number, number];
  modele: string | null;
  cotes: Record<string, number | string> | null;
  eclate: boolean;
  points: {
    id: string;
    nom: string | null;
    nature: string;
    dn: number;
    position: [number, number, number];
    direction: [number, number, number];
    raccorde: { composant: string; point: string | null } | null;
  }[];
  relations: { type: string; vers: string; point: string | null; point_vers: string | null }[];
}

export function componentJson(s: Solid3D): ComponentJson {
  const c = s.comp!;
  const used = usedPorts(c);
  const link = (id: string): Relation | undefined => (c.links ?? []).find((l) => l.type === 'raccorde' && l.port === id);
  const o = { x: c.matrix[3], y: c.matrix[7], z: c.matrix[11] };
  return {
    identifiant: c.id,
    handle: s.handle,
    nom: s.name,
    type: c.type ?? null,
    categorie: c.category ?? null,
    reference: c.ref ?? null,
    fabricant: c.maker ?? null,
    dn: c.dn ?? null,
    debit: c.flow ?? null,
    puissance: c.power ?? null,
    prix: c.price ?? null,
    champs: { ...(c.fields ?? {}) },
    calque: s.layer,
    couleur: s.color ?? null,
    boite: { min: arr(s.display.bbox.min), max: arr(s.display.bbox.max) },
    volume_mm3: r3(s.display.volume),
    origine: arr(o),
    modele: c.part?.id ?? null,
    cotes: c.part ? { ...c.part.values } : null,
    eclate: !!c.explode,
    points: worldPorts(c).map((p) => {
      const l = used.has(p.id) ? link(p.id) : undefined;
      return { id: p.id, nom: p.name ?? null, nature: p.kind ?? 'eau', dn: p.dn, position: arr(p.at), direction: arr(p.dir), raccorde: l ? { composant: l.to, point: l.toPort ?? null } : null };
    }),
    relations: (c.links ?? []).map((l) => ({ type: l.type, vers: l.to, point: l.port ?? null, point_vers: l.toPort ?? null })),
  };
}

/** Tous les composants du dessin, avec les catégories et l'unité. */
export function componentsJson(app: AppHost): { format: string; version: number; unite: string; dessin: string; categories: { nom: string; couleur: string | null; champs: string[] }[]; composants: ComponentJson[] } {
  return {
    format: 'xylform-composants',
    version: 1,
    unite: 'mm',
    dessin: app.doc.fileName,
    categories: app.doc.categories.map((c) => ({ nom: c.name, couleur: c.color ?? null, champs: c.fields ?? [] })),
    composants: componentSolids(app).map(componentJson),
  };
}

/** Nomenclature des composants (une ligne par composant). */
export function componentsTable(app: AppHost): ExtractTable {
  const all = componentSolids(app);
  const free: string[] = [];
  for (const s of all) for (const k of Object.keys(s.comp!.fields ?? {})) if (!free.includes(k)) free.push(k);
  const byId = new Map(all.map((s) => [s.comp!.id, s]));
  const columns = ['Identifiant', 'Nom', 'Catégorie', 'Type', ...TECH_FIELDS.map((f) => `${f.label}${f.unit ? ` (${f.unit})` : ''}`), 'Points', 'Raccordé à', 'Modèle', ...free];
  const rows = all.map((s) => {
    const c = s.comp!;
    const to = [...new Set((c.links ?? []).filter((l) => l.type === 'raccorde').map((l) => byId.get(l.to)?.name ?? l.to))].join(', ');
    return [c.id, s.name, c.category ?? '', c.type ?? '', ...TECH_FIELDS.map((f) => (c[f.key] ?? '') as string | number), (c.ports ?? []).map((p) => `${p.id} DN${p.dn}`).join(', '), to, c.part ? (partById(c.part.id)?.name ?? c.part.id) : '', ...free.map((k) => c.fields?.[k] ?? '')];
  });
  return { columns, rows };
}
