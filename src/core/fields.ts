/**
 * Champs : codes `%<NOM>%` dans un texte ou une valeur d'attribut, remplacés à l'affichage par
 * une propriété du dessin (titre, auteur, indice…), le nom du fichier, la date, ou, dans un
 * cartouche de présentation, l'échelle, le format et le numéro de feuille. Un champ inconnu
 * s'affiche « #### ».
 */

/** Propriétés du dessin proposées dans PROPSDESSIN (clé = nom du champ). */
export const DRAWING_PROPS: { key: string; label: string }[] = [
  { key: 'TITRE', label: 'Titre' },
  { key: 'SOUSTITRE', label: 'Sous-titre / désignation' },
  { key: 'PROJET', label: 'Projet / affaire' },
  { key: 'CLIENT', label: 'Client / maître d’ouvrage' },
  { key: 'ADRESSE', label: 'Adresse du chantier' },
  { key: 'SOCIETE', label: 'Société' },
  { key: 'AUTEUR', label: 'Dessiné par' },
  { key: 'VERIFIE', label: 'Vérifié par' },
  { key: 'NUMERO', label: 'N° de plan' },
  { key: 'INDICE', label: 'Indice de révision' },
  { key: 'PHASE', label: 'Phase' },
  { key: 'COMMENTAIRES', label: 'Commentaires' },
];

/** Champs calculés (toujours disponibles). */
export const AUTO_FIELDS: { key: string; label: string }[] = [
  { key: 'FICHIER', label: 'Nom du fichier (sans extension)' },
  { key: 'NOMFICHIER', label: 'Nom du fichier' },
  { key: 'DATE', label: 'Date du jour' },
  { key: 'ANNEE', label: 'Année' },
  { key: 'HEURE', label: 'Heure' },
];

/** Champs d'une présentation (cartouche). */
export const LAYOUT_FIELDS: { key: string; label: string }[] = [
  { key: 'ECHELLE', label: 'Échelle(s) des vues' },
  { key: 'FORMAT', label: 'Format de la feuille' },
  { key: 'FEUILLE', label: 'N° de feuille' },
  { key: 'NBFEUILLES', label: 'Nombre de feuilles' },
  { key: 'PRESENTATION', label: 'Nom de la présentation' },
];

/** Noms anglais acceptés. */
const ALIASES: Record<string, string> = {
  TITLE: 'TITRE',
  SUBJECT: 'SOUSTITRE',
  PROJECT: 'PROJET',
  COMPANY: 'SOCIETE',
  AUTHOR: 'AUTEUR',
  DRAWNBY: 'AUTEUR',
  CHECKEDBY: 'VERIFIE',
  REVISION: 'INDICE',
  REV: 'INDICE',
  COMMENTS: 'COMMENTAIRES',
  FILENAME: 'NOMFICHIER',
  FILE: 'FICHIER',
  YEAR: 'ANNEE',
  TIME: 'HEURE',
  SCALE: 'ECHELLE',
  SHEET: 'FEUILLE',
  SHEETS: 'NBFEUILLES',
  LAYOUT: 'PRESENTATION',
  DESSINEPAR: 'AUTEUR',
  'SOCIÉTÉ': 'SOCIETE',
  'ÉCHELLE': 'ECHELLE',
  'ANNÉE': 'ANNEE',
  'PRÉSENTATION': 'PRESENTATION',
  'VÉRIFIÉ': 'VERIFIE',
};

export const FIELD_RE = /%<\s*([^%<>]+?)\s*>%/g;
export const UNKNOWN_FIELD = '####';

/** Nom normalisé d'un champ (majuscules, sans espaces, alias anglais résolus). */
export function fieldKey(name: string): string {
  const k = name.trim().toUpperCase().replace(/[\s_-]+/g, '');
  return ALIASES[k] ?? k;
}

export const hasFields = (s: string | undefined): boolean => !!s && s.includes('%<') && /%<[^%<>]+>%/.test(s);

export type FieldResolver = (key: string) => string | undefined;

/** Valeurs de champs à partir d'une liste de propriétés, puis des champs calculés. */
export function fieldResolver(props: Record<string, string> | undefined, fileName = '', now = new Date()): FieldResolver {
  const norm = new Map(Object.entries(props ?? {}).map(([k, v]) => [fieldKey(k), v]));
  return (key) => {
    const k = fieldKey(key);
    const v = norm.get(k);
    if (v !== undefined) return v;
    switch (k) {
      case 'FICHIER':
        return fileName.replace(/\.[^.]+$/, '');
      case 'NOMFICHIER':
        return fileName;
      case 'DATE':
        return now.toLocaleDateString('fr-FR');
      case 'ANNEE':
        return String(now.getFullYear());
      case 'HEURE':
        return now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }
    // propriété connue mais vide : rien plutôt que ####
    if (DRAWING_PROPS.some((p) => p.key === k)) return '';
    return undefined;
  };
}

/** Enchaîne des résolveurs : le premier qui connaît le champ l'emporte. */
export const chainResolvers =
  (...rs: (FieldResolver | undefined)[]): FieldResolver =>
  (key) => {
    for (const r of rs) {
      const v = r?.(key);
      if (v !== undefined) return v;
    }
    return undefined;
  };

let current: FieldResolver | null = null;

/** Résolveur du dessin affiché (propriétés, fichier) : utilisé à l'affichage des textes. */
export function setFieldResolver(r: FieldResolver | null): void {
  current = r;
}

export function currentFieldResolver(): FieldResolver | null {
  return current;
}

/** Remplace les champs d'un texte (`resolve` par défaut : celui du dessin affiché). */
export function expandFields(s: string, resolve: FieldResolver | null = current): string {
  if (!resolve || !hasFields(s)) return s;
  return s.replace(FIELD_RE, (_m, name: string) => {
    const v = resolve(name);
    return v === undefined ? UNKNOWN_FIELD : v;
  });
}

/** Code d'un champ à insérer dans un texte. */
export const fieldCode = (key: string) => `%<${key}>%`;
