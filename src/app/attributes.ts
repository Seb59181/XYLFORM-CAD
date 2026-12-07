/**
 * Attributs de blocs : extraction (une ligne par copie ou un comptage par valeurs identiques)
 * et tableau CSV (séparateur « ; », ouvert directement par les tableurs en français).
 */
import type { Entity, UnderlayDef } from '../core/document/Document';
import { attrDefs, attrValue } from '../core/entities/underlay';

type Insert = Extract<Entity, { type: 'UNDERLAY' }>;

export interface ExtractTable {
  columns: string[];
  rows: (string | number)[][];
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Tableau des copies de blocs : `mode` « copies » (bloc, calque, X, Y, rotation, attributs)
 * ou « comptage » (bloc, attributs, nombre de copies identiques).
 */
export function extractAttributes(inserts: Insert[], defs: Record<string, UnderlayDef>, mode: 'copies' | 'comptage'): ExtractTable {
  const tags: string[] = [];
  for (const i of inserts) for (const a of attrDefs(defs[i.ref])) if (!tags.includes(a.tag)) tags.push(a.tag);
  const values = (i: Insert) => {
    const ads = attrDefs(defs[i.ref]);
    return tags.map((t) => {
      const a = ads.find((x) => x.tag === t);
      return a ? attrValue(a, i.attrs) : '';
    });
  };
  const name = (i: Insert) => defs[i.ref]?.name ?? i.ref;
  if (mode === 'copies') {
    const rows = inserts.map((i) => [name(i), i.layer, round(i.position.x), round(i.position.y), round((i.rotation * 180) / Math.PI), ...values(i)]);
    rows.sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'fr') || Number(a[2]) - Number(b[2]) || Number(a[3]) - Number(b[3]));
    return { columns: ['Bloc', 'Calque', 'X', 'Y', 'Rotation', ...tags], rows };
  }
  const groups = new Map<string, (string | number)[]>();
  for (const i of inserts) {
    const row = [name(i), ...values(i)];
    const key = JSON.stringify(row);
    const g = groups.get(key);
    if (g) g[g.length - 1] = Number(g[g.length - 1]) + 1;
    else groups.set(key, [...row, 1]);
  }
  const rows = [...groups.values()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'fr') || JSON.stringify(a).localeCompare(JSON.stringify(b), 'fr'));
  return { columns: ['Bloc', ...tags, 'Nombre'], rows };
}

/** Texte CSV (UTF-8 avec BOM, « ; », décimales à virgule). */
export function tableCsv(t: ExtractTable): string {
  const cell = (v: string | number) => {
    const s = typeof v === 'number' ? String(v).replace('.', ',') : v;
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [t.columns, ...t.rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
