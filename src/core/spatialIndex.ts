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

interface Cell {
  i: number;
  j: number;
  items: Set<Item>;
}

interface Item {
  id: string;
  level: number;
  key: string;
  box: Box2;
}

export class SpatialIndex {
  private readonly items = new Map<string, Item>();
  /** Par niveau : cellules (clé « ix,iy ») et ensemble de tous les objets du niveau. */
  private readonly levels = new Map<number, { cells: Map<string, Cell>; all: Set<Item> }>();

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
    const ci = Math.floor((box.min.x + w / 2) / cell), cj = Math.floor((box.min.y + h / 2) / cell);
    const key = `${ci},${cj}`;
    let L = this.levels.get(level);
    if (!L) this.levels.set(level, (L = { cells: new Map(), all: new Set() }));
    let c = L.cells.get(key);
    if (!c) L.cells.set(key, (c = { i: ci, j: cj, items: new Set() }));
    const it: Item = { id, level, key, box };
    c.items.add(it);
    L.all.add(it);
    this.items.set(id, it);
  }

  remove(id: string): void {
    const it = this.items.get(id);
    if (!it) return;
    this.items.delete(id);
    const L = this.levels.get(it.level)!;
    L.all.delete(it);
    const c = L.cells.get(it.key);
    c?.items.delete(it);
    if (c && !c.items.size) L.cells.delete(it.key);
    if (!L.all.size) this.levels.delete(it.level);
  }

  /** Objets dont l'emprise touche le rectangle [x0, x1] × [y0, y1]. */
  query(x0: number, y0: number, x1: number, y1: number): string[] {
    const out: string[] = [];
    // les cellules rangent les objets eux-mêmes (emprise lue sans recherche par identifiant)
    const hit = (it: Item) => {
      const b = it.box;
      if (b.max.x >= x0 && b.min.x <= x1 && b.max.y >= y0 && b.min.y <= y1) out.push(it.id);
    };
    for (const [level, L] of this.levels) {
      const cell = Math.pow(2, level);
      const i0 = Math.floor(x0 / cell) - 1, i1 = Math.floor(x1 / cell) + 1;
      const j0 = Math.floor(y0 / cell) - 1, j1 = Math.floor(y1 / cell) + 1;
      const n = (i1 - i0 + 1) * (j1 - j0 + 1);
      if (n > L.cells.size) {
        // rectangle plus grand que les cellules occupées : parcours des cellules du niveau
        for (const c of L.cells.values()) if (c.i >= i0 && c.i <= i1 && c.j >= j0 && c.j <= j1) for (const it of c.items) hit(it);
        continue;
      }
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const c = L.cells.get(`${i},${j}`);
          if (c) for (const it of c.items) hit(it);
        }
    }
    return out;
  }
}
