/**
 * Index spatial 2D (grille hiérarchique) des emprises des objets : la recherche des objets
 * proches du curseur ne parcourt plus tout le dessin. Chaque objet est rangé dans une seule
 * cellule, au niveau dont la taille de cellule (puissance de 2) contient son emprise ; une
 * recherche visite, à chaque niveau, les cellules du rectangle élargi d'une cellule.
 */
export interface Box2 {
  min: { x: number; y: number };
  max: { x: number; y: number };
}

interface Item {
  level: number;
  key: string;
  box: Box2;
}

export class SpatialIndex {
  private readonly items = new Map<string, Item>();
  /** Par niveau : cellules (clé « ix,iy ») et ensemble de tous les objets du niveau. */
  private readonly levels = new Map<number, { cells: Map<string, Set<string>>; all: Set<string> }>();

  get size(): number {
    return this.items.size;
  }

  clear(): void {
    this.items.clear();
    this.levels.clear();
  }

  insert(id: string, box: Box2): void {
    this.remove(id);
    const w = box.max.x - box.min.x, h = box.max.y - box.min.y;
    if (!Number.isFinite(w) || !Number.isFinite(h)) return;
    const level = Math.ceil(Math.log2(Math.max(w, h, 1e-9)));
    const cell = Math.pow(2, level);
    const key = `${Math.floor((box.min.x + w / 2) / cell)},${Math.floor((box.min.y + h / 2) / cell)}`;
    let L = this.levels.get(level);
    if (!L) this.levels.set(level, (L = { cells: new Map(), all: new Set() }));
    let set = L.cells.get(key);
    if (!set) L.cells.set(key, (set = new Set()));
    set.add(id);
    L.all.add(id);
    this.items.set(id, { level, key, box });
  }

  remove(id: string): void {
    const it = this.items.get(id);
    if (!it) return;
    this.items.delete(id);
    const L = this.levels.get(it.level)!;
    L.all.delete(id);
    const set = L.cells.get(it.key);
    set?.delete(id);
    if (set && !set.size) L.cells.delete(it.key);
    if (!L.all.size) this.levels.delete(it.level);
  }

  /** Objets dont l'emprise touche le rectangle [x0, x1] × [y0, y1]. */
  query(x0: number, y0: number, x1: number, y1: number): string[] {
    const out: string[] = [];
    const hit = (id: string) => {
      const b = this.items.get(id)!.box;
      if (b.max.x >= x0 && b.min.x <= x1 && b.max.y >= y0 && b.min.y <= y1) out.push(id);
    };
    for (const [level, L] of this.levels) {
      const cell = Math.pow(2, level);
      const i0 = Math.floor(x0 / cell) - 1, i1 = Math.floor(x1 / cell) + 1;
      const j0 = Math.floor(y0 / cell) - 1, j1 = Math.floor(y1 / cell) + 1;
      const n = (i1 - i0 + 1) * (j1 - j0 + 1);
      if (n > L.cells.size) {
        // rectangle plus grand que les cellules occupées : parcours direct du niveau
        for (const set of L.cells.values()) for (const id of set) hit(id);
        continue;
      }
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const set = L.cells.get(`${i},${j}`);
          if (set) for (const id of set) hit(id);
        }
    }
    return out;
  }
}
