/**
 * Compositions de parois : couches (matériau, épaisseur) → résistance thermique et
 * coefficient U. Conductivités usuelles indicatives (W/m.K) ; résistances superficielles
 * selon le sens du flux (paroi verticale, plancher bas, plafond).
 */

export interface Material {
  id: string;
  label: string;
  /** Conductivité thermique λ (W/m.K). */
  lambda: number;
}

export const MATERIALS_TH: Material[] = [
  { id: 'beton', label: 'Béton plein', lambda: 1.75 },
  { id: 'parpaing', label: 'Bloc béton creux (parpaing)', lambda: 0.95 },
  { id: 'brique', label: 'Brique creuse', lambda: 0.4 },
  { id: 'monomur', label: 'Brique monomur', lambda: 0.13 },
  { id: 'pierre', label: 'Pierre calcaire', lambda: 1.7 },
  { id: 'bois', label: 'Bois massif', lambda: 0.13 },
  { id: 'osb', label: 'Panneau OSB', lambda: 0.13 },
  { id: 'platre', label: 'Plaque de plâtre', lambda: 0.25 },
  { id: 'enduit', label: 'Enduit ciment', lambda: 1.15 },
  { id: 'chape', label: 'Chape ciment', lambda: 1.4 },
  { id: 'carrelage', label: 'Carrelage', lambda: 1.3 },
  { id: 'lv', label: 'Laine de verre', lambda: 0.035 },
  { id: 'lr', label: 'Laine de roche', lambda: 0.036 },
  { id: 'pse', label: 'Polystyrène expansé (PSE)', lambda: 0.032 },
  { id: 'xps', label: 'Polystyrène extrudé (XPS)', lambda: 0.03 },
  { id: 'pu', label: 'Polyuréthane (PU)', lambda: 0.022 },
  { id: 'fibrebois', label: 'Fibre de bois', lambda: 0.042 },
  { id: 'ouate', label: 'Ouate de cellulose', lambda: 0.04 },
];

export type Flow = 'wall' | 'floor' | 'ceiling';

/** Résistances superficielles intérieure + extérieure (m².K/W). */
export const R_SURF: Record<Flow, { si: number; se: number }> = {
  wall: { si: 0.13, se: 0.04 },
  floor: { si: 0.17, se: 0.04 },
  ceiling: { si: 0.1, se: 0.04 },
};

export interface Layer {
  material: string;
  /** Épaisseur (cm). */
  cm: number;
}

export interface Paroi {
  name: string;
  flow: Flow;
  layers: Layer[];
}

/** Résistance thermique totale (m².K/W) d'une composition. */
export function resistance(p: Paroi, interior = false): number {
  const rs = R_SURF[p.flow];
  let R = rs.si + (interior ? rs.si : rs.se);
  for (const l of p.layers) {
    const m = MATERIALS_TH.find((x) => x.id === l.material);
    if (m && l.cm > 0) R += l.cm / 100 / m.lambda;
  }
  return R;
}

/** Coefficient U (W/m².K), arrondi au centième. */
export const uValue = (p: Paroi, interior = false): number => Math.round((100 / resistance(p, interior))) / 100;

/** Compositions proposées (modifiables par PAROI). */
export const PAROIS: Paroi[] = [
  { name: 'Mur parpaing 20 + PSE 10', flow: 'wall', layers: [{ material: 'enduit', cm: 1.5 }, { material: 'parpaing', cm: 20 }, { material: 'pse', cm: 10 }, { material: 'platre', cm: 1.3 }] },
  { name: 'Mur brique 20 + laine 12', flow: 'wall', layers: [{ material: 'enduit', cm: 1.5 }, { material: 'brique', cm: 20 }, { material: 'lv', cm: 12 }, { material: 'platre', cm: 1.3 }] },
  { name: 'Mur béton 18 + ITE 14', flow: 'wall', layers: [{ material: 'enduit', cm: 1 }, { material: 'pse', cm: 14 }, { material: 'beton', cm: 18 }] },
  { name: 'Mur ossature bois 14', flow: 'wall', layers: [{ material: 'fibrebois', cm: 6 }, { material: 'lv', cm: 14 }, { material: 'osb', cm: 1.2 }, { material: 'platre', cm: 1.3 }] },
  { name: 'Mur monomur 37,5', flow: 'wall', layers: [{ material: 'enduit', cm: 1.5 }, { material: 'monomur', cm: 37.5 }, { material: 'enduit', cm: 1 }] },
  { name: 'Mur pierre 50 non isolé', flow: 'wall', layers: [{ material: 'pierre', cm: 50 }, { material: 'enduit', cm: 2 }] },
  { name: 'Cloison plâtre 7', flow: 'wall', layers: [{ material: 'platre', cm: 1.3 }, { material: 'lv', cm: 4.5 }, { material: 'platre', cm: 1.3 }] },
  { name: 'Plancher bas béton + PU 10', flow: 'floor', layers: [{ material: 'carrelage', cm: 1 }, { material: 'chape', cm: 5 }, { material: 'pu', cm: 10 }, { material: 'beton', cm: 20 }] },
  { name: 'Plafond combles laine 30', flow: 'ceiling', layers: [{ material: 'lv', cm: 30 }, { material: 'platre', cm: 1.3 }] },
];

/** Coefficients U usuels des menuiseries (W/m².K). */
export const OPENING_U = { window: 1.4, frenchWindow: 1.5, door: 1.8 } as const;
