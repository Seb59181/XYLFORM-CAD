/**
 * Calculs purs du rendu par lancer de rayons (sans Three.js) : découpage en tuiles et durée
 * restante estimée.
 */

/** Nombre de tuiles par côté : une passe d'une grande image est découpée (pas de gel de l'écran). */
export function tilesFor(width: number, height: number): number {
  return Math.max(1, Math.min(4, Math.ceil(Math.sqrt((width * height) / (1280 * 720)))));
}

/** Durée restante estimée (ms) d'après le rythme mesuré ; 0 si terminé, null si inconnue ou sans fin. */
export function remainingMs(samples: number, target: number, elapsedMs: number): number | null {
  if (!(target > 0)) return null;
  if (samples >= target) return 0;
  if (samples <= 0) return null;
  return (elapsedMs / samples) * (target - samples);
}

/**
 * Épaisseur d'une pièce traversée par la lumière (verre) : 2 × volume / surface, exacte pour une
 * plaque (vitrage, quelle que soit son orientation), plus faible pour un bloc massif. `scale` :
 * échelle de l'objet dans la scène. Renvoie undefined pour une surface ouverte ou dégénérée.
 */
export function plateThickness(positions: ArrayLike<number>, indices: ArrayLike<number> | null, scale = 1): number | undefined {
  let area = 0, vol = 0;
  const n = indices ? indices.length : positions.length / 3;
  for (let t = 0; t + 2 < n; t += 3) {
    const a = 3 * (indices ? indices[t]! : t), b = 3 * (indices ? indices[t + 1]! : t + 1), c = 3 * (indices ? indices[t + 2]! : t + 2);
    const ax = positions[a]!, ay = positions[a + 1]!, az = positions[a + 2]!;
    const ux = positions[b]! - ax, uy = positions[b + 1]! - ay, uz = positions[b + 2]! - az;
    const vx = positions[c]! - ax, vy = positions[c + 1]! - ay, vz = positions[c + 2]! - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    area += Math.hypot(cx, cy, cz) / 2;
    vol += (ax * cx + ay * cy + az * cz) / 6;
  }
  vol = Math.abs(vol);
  if (!(area > 0) || !(vol > area * 1e-9)) return undefined;
  return ((2 * vol) / area) * scale;
}
