/**
 * Bibliothèque de matériaux de rendu (style visuel Réaliste et Rendu) : métaux, plastiques
 * d'impression 3D, bois, verre… Les plastiques prennent la couleur de l'objet (calque ou
 * couleur propre) ; les autres ont leur teinte propre.
 */
export interface RenderMaterial {
  id: string;
  label: string;
  group: 'Métaux' | 'Plastiques' | 'Peintures' | 'Autres' | 'Personnels';
  /** Couleur propre ; absente = couleur de l'objet. */
  color?: string;
  metalness: number;
  roughness: number;
  clearcoat?: number;
  /** Rugosité du vernis (0 = miroir) ; 0,15 par défaut. */
  clearcoatRoughness?: number;
  opacity?: number;
  /**
   * Lancer de rayons : part de lumière qui traverse la matière (verre, plastique translucide),
   * indice de réfraction et distance d'atténuation (en rayons du modèle : plus petit = teinte
   * plus soutenue dans les parties épaisses).
   */
  transmission?: number;
  ior?: number;
  attenuation?: number;
  /** Matière qui émet de la lumière (intensité ; couleur de l'objet). */
  emissive?: number;
}

export const MATERIALS: RenderMaterial[] = [
  { id: 'steel', label: 'Acier', group: 'Métaux', color: '#8a8f96', metalness: 1, roughness: 0.35 },
  { id: 'stainless', label: 'Acier inoxydable brossé', group: 'Métaux', color: '#c3c7cc', metalness: 1, roughness: 0.22 },
  { id: 'aluminium', label: 'Aluminium', group: 'Métaux', color: '#d4d7db', metalness: 1, roughness: 0.3 },
  { id: 'anodized', label: 'Aluminium anodisé noir', group: 'Métaux', color: '#2a2c31', metalness: 0.8, roughness: 0.4 },
  { id: 'brass', label: 'Laiton', group: 'Métaux', color: '#c9a94e', metalness: 1, roughness: 0.25 },
  { id: 'copper', label: 'Cuivre', group: 'Métaux', color: '#c27045', metalness: 1, roughness: 0.28 },
  { id: 'gold', label: 'Or', group: 'Métaux', color: '#e6c050', metalness: 1, roughness: 0.18 },
  { id: 'chrome', label: 'Chrome', group: 'Métaux', color: '#f2f4f6', metalness: 1, roughness: 0.05 },
  { id: 'castiron', label: 'Fonte', group: 'Métaux', color: '#4a4c50', metalness: 0.8, roughness: 0.7 },
  { id: 'pla', label: 'Plastique mat (PLA)', group: 'Plastiques', metalness: 0, roughness: 0.6 },
  { id: 'abs', label: 'Plastique brillant (ABS)', group: 'Plastiques', metalness: 0, roughness: 0.25, clearcoat: 0.5 },
  { id: 'petg', label: 'PETG translucide', group: 'Plastiques', metalness: 0, roughness: 0.12, clearcoat: 0.8, opacity: 0.6, transmission: 0.9, ior: 1.57, attenuation: 0.6 },
  { id: 'resin', label: 'Résine', group: 'Plastiques', metalness: 0, roughness: 0.3, clearcoat: 1 },
  { id: 'rubber', label: 'Caoutchouc', group: 'Plastiques', color: '#1d1f22', metalness: 0, roughness: 0.95 },
  // peintures : couleur de l'objet, du mat au laqué (rugosité et vernis croissants)
  { id: 'paint-matte', label: 'Peinture mate', group: 'Peintures', metalness: 0, roughness: 0.9 },
  { id: 'paint-velvet', label: 'Peinture velours', group: 'Peintures', metalness: 0, roughness: 0.7 },
  { id: 'paint-satin', label: 'Peinture satinée', group: 'Peintures', metalness: 0, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.45 },
  { id: 'paint-semigloss', label: 'Peinture semi-brillante', group: 'Peintures', metalness: 0, roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.25 },
  { id: 'paint-gloss', label: 'Peinture brillante', group: 'Peintures', metalness: 0, roughness: 0.18, clearcoat: 0.8, clearcoatRoughness: 0.08 },
  { id: 'paint-lacquer', label: 'Laque (effet miroir)', group: 'Peintures', metalness: 0, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.02 },
  { id: 'paint-metallic', label: 'Peinture métallisée vernie', group: 'Peintures', metalness: 0.65, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.04 },
  { id: 'paint-powder', label: 'Thermolaquage (peinture poudre)', group: 'Peintures', metalness: 0, roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.35 },
  { id: 'paint-epoxy', label: 'Résine époxy de sol', group: 'Peintures', metalness: 0, roughness: 0.22, clearcoat: 0.9, clearcoatRoughness: 0.1 },
  { id: 'glass', label: 'Verre', group: 'Autres', color: '#dff0ff', metalness: 0, roughness: 0.02, clearcoat: 1, opacity: 0.25, transmission: 1, ior: 1.5, attenuation: 3 },
  { id: 'eau', label: 'Eau (bassin)', group: 'Autres', color: '#2b7fc4', metalness: 0, roughness: 0.03, clearcoat: 1, opacity: 0.42, transmission: 0.85, ior: 1.33, attenuation: 1.2 },
  { id: 'frosted', label: 'Verre dépoli', group: 'Autres', color: '#eef4f8', metalness: 0, roughness: 0.3, opacity: 0.45, transmission: 1, ior: 1.5, attenuation: 3 },
  { id: 'emissive', label: 'Matière lumineuse (LED, néon)', group: 'Autres', metalness: 0, roughness: 0.5, emissive: 4 },
  { id: 'woodlight', label: 'Bois clair', group: 'Autres', color: '#c49a6c', metalness: 0, roughness: 0.75 },
  { id: 'wooddark', label: 'Bois foncé', group: 'Autres', color: '#6b4528', metalness: 0, roughness: 0.7 },
  { id: 'concrete', label: 'Béton', group: 'Autres', color: '#9a9893', metalness: 0, roughness: 0.95 },
  { id: 'ceramic', label: 'Céramique blanche', group: 'Autres', color: '#f2efe8', metalness: 0, roughness: 0.2, clearcoat: 0.6 },
];

/** Matériaux personnels du dessin actif (éditeur de matériaux, EDITMATIERE), ids « u1 », « u2 »… */
let userMaterials: RenderMaterial[] = [];

/** Matériaux personnels du dessin actif (appelé à chaque changement de dessin ou d'ambiance). */
export function setUserMaterials(list: RenderMaterial[] | undefined): void {
  userMaterials = list ?? [];
}

export function getUserMaterials(): RenderMaterial[] {
  return userMaterials;
}

export const materialById = (id: string | undefined): RenderMaterial | undefined => (id ? (MATERIALS.find((m) => m.id === id) ?? userMaterials.find((m) => m.id === id)) : undefined);

/** Identifiant libre pour un matériau personnel. */
export function newUserMaterialId(list: RenderMaterial[]): string {
  let i = 1;
  while (list.some((m) => m.id === `u${i}`)) i++;
  return `u${i}`;
}

const clamp01 = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);

/** Matériau personnel aux valeurs bornées (fichier modifié à la main). */
export function sanitizeUserMaterial(m: Partial<RenderMaterial> & { id: string }): RenderMaterial {
  const num = (v: unknown, a: number, b: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : undefined);
  const out: RenderMaterial = {
    id: m.id,
    label: typeof m.label === 'string' && m.label.trim() ? m.label.trim().slice(0, 60) : 'Matériau',
    group: 'Personnels' as RenderMaterial['group'],
    metalness: clamp01(m.metalness, 0),
    roughness: clamp01(m.roughness, 0.5),
  };
  if (typeof m.color === 'string' && /^#[0-9a-f]{6}$/i.test(m.color)) out.color = m.color.toLowerCase();
  const cc = num(m.clearcoat, 0, 1);
  if (cc) out.clearcoat = cc;
  const ccr = num(m.clearcoatRoughness, 0, 1);
  if (ccr !== undefined) out.clearcoatRoughness = ccr;
  const tr = num(m.transmission, 0, 1);
  if (tr) {
    out.transmission = tr;
    out.opacity = Math.max(0.2, 1 - tr * 0.75);
    out.ior = num(m.ior, 1, 2.5) ?? 1.5;
    out.attenuation = num(m.attenuation, 0.1, 100) ?? 3;
  }
  const em = num(m.emissive, 0, 20);
  if (em) out.emissive = em;
  return out;
}
