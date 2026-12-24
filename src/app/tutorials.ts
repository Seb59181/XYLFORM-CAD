/**
 * Guides pas à pas (1.33.0) : un parcours guidé par étapes, ouvert à côté du dessin (commande
 * PASAPAS, menu Aide, bouton de l'aide). Chaque étape explique quoi faire, propose les commandes
 * à lancer (boutons) et, quand c'est possible, regarde le dessin pour dire si elle est faite
 * (module métier actif, bibliothèque importée, murs et pièces lus, équipements posés…).
 * Le texte accepte **gras** et `COMMANDE`, comme l'aide par questions.
 */
import { libraries } from './biblio';
import type { AppHost } from './AppHost';
import { layoutPlaced, layoutStudy } from './commands/mepLayout';
import { mepObjects } from './commands/mepCommon';

/** État d'une étape vu dans le dessin : faite ou non, avec une phrase (« 12 pièces lues »). */
export interface StepState {
  done: boolean;
  info: string;
}

export interface TutorialStep {
  title: string;
  /** Explication ; **gras** et `COMMANDE` (bouton qui lance la commande). */
  text: string;
  /** Commandes proposées, la plus utile d'abord. */
  cmds: string[];
  /** Facultative : ne bloque pas la suite (bibliothèque…). */
  optional?: boolean;
  /** Regarde le dessin : null si l'étape ne se vérifie pas. */
  check?: (app: AppHost) => StepState | null;
}

export interface Tutorial {
  id: string;
  title: string;
  /** Une phrase : à quoi sert le guide. */
  summary: string;
  steps: TutorialStep[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`;

/** Le module métier est-il actif ? (les autres vérifications en dépendent) */
const metierOn = (app: AppHost) => !!app.settings.metier;

function checkMetier(app: AppHost): StepState {
  return metierOn(app) ? { done: true, info: 'Module métier actif.' } : { done: false, info: 'Module métier désactivé.' };
}

function checkLibraries(): StepState {
  const libs = (libraries() ?? []).filter((l) => l.families.length > 0);
  const symbols = libs.reduce((s, l) => s + l.families.length, 0);
  return libs.length
    ? { done: true, info: `${plural(libs.length, 'bibliothèque')} installée${libs.length > 1 ? 's' : ''} (${plural(symbols, 'symbole')}).` }
    : { done: false, info: 'Aucune bibliothèque installée : les symboles du module métier serviront.' };
}

/** Objets d'un plan (traits, textes, fonds de plan) hors objets métier. */
function planCount(app: AppHost): number {
  let n = 0;
  for (const e of app.doc.all()) {
    if (e.mep) continue;
    if (e.type === 'LINE' || e.type === 'POLYLINE' || e.type === 'ARC' || e.type === 'UNDERLAY' || e.type === 'TEXT') n++;
    if (n >= 1000) break;
  }
  return n;
}

function checkPlan(app: AppHost): StepState {
  const n = planCount(app);
  return n >= 20 ? { done: true, info: `Plan ouvert (${n >= 1000 ? 'plus de 1 000' : n} objets).` } : { done: false, info: 'Aucun plan ouvert dans ce dessin.' };
}

function checkDetected(app: AppHost): StepState | null {
  if (!metierOn(app)) return null;
  const o = mepObjects(app);
  if (!o.walls.length && !o.rooms.length) return { done: false, info: 'Pas encore de murs ni de pièces.' };
  return { done: o.rooms.length > 0, info: `${plural(o.walls.length, 'mur')}, ${plural(o.openings.length, 'ouverture')}, ${plural(o.rooms.length, 'pièce')}.` };
}

const UNNAMED = /^pièce à nommer/i;

function checkRooms(app: AppHost): StepState | null {
  if (!metierOn(app)) return null;
  const rooms = mepObjects(app).rooms;
  if (!rooms.length) return { done: false, info: 'Pas encore de pièces.' };
  const unnamed = rooms.filter((r) => UNNAMED.test(r.info.name)).length;
  return unnamed ? { done: false, info: `${plural(unnamed, 'pièce')} à nommer (en orange) sur ${rooms.length}.` } : { done: true, info: `Les ${plural(rooms.length, 'pièce')} ont un nom.` };
}

function checkPlaced(app: AppHost): StepState | null {
  if (!metierOn(app)) return null;
  const n = layoutPlaced(app).length;
  return n ? { done: true, info: `${plural(n, 'équipement')} posé${n > 1 ? 's' : ''}.` } : { done: false, info: 'Aucun équipement posé.' };
}

function checkControl(app: AppHost): StepState | null {
  if (!metierOn(app)) return null;
  const s = layoutStudy(app);
  if (!s.rooms.length) return { done: false, info: 'Pas encore de pièces à contrôler.' };
  const missing = s.check.rooms.filter((r) => r.missing.length).length + (s.check.dwelling.some((d) => d.have < d.need) ? 1 : 0);
  return missing ? { done: false, info: `Il manque des équipements dans ${plural(missing, 'pièce')} (ou pour le logement).` } : { done: true, info: 'Rien ne manque selon les règles d’implantation.' };
}

function checkLayouts(app: AppHost): StepState {
  const n = app.doc.layouts.length;
  return n ? { done: true, info: `${plural(n, 'présentation')} dans ce dessin.` } : { done: false, info: 'Pas encore de présentation.' };
}

export const TUTORIALS: Tutorial[] = [
  {
    id: 'plan-implantation',
    title: 'Implantation : du plan DWG à la présentation imprimée',
    summary: 'Ouvrir le plan d’un architecte (DWG, DXF ou PDF), laisser Xylform CAD reconnaître murs, portes, fenêtres et pièces, corriger ce qui doit l’être, équiper chaque pièce en électricité et en CVC, puis mettre le plan en page et l’imprimer.',
    steps: [
      {
        title: 'Activer le module métier',
        text: 'Les murs, les pièces et l’implantation font partie du module métier, désactivé par défaut. Ouvrez `OPTIONS` et cochez **Module métier** : l’onglet et le menu **Métier** apparaissent.',
        cmds: ['OPTIONS'],
        check: checkMetier,
      },
      {
        title: 'Installer votre bibliothèque de symboles',
        text: '`BIBLIOIMPORT` ajoute votre fichier **.xlib** (ou les blocs d’un DWG/DXF). La bibliothèque reste sur cet ordinateur ; à faire une seule fois. Avec elle, l’implantation pose vos propres symboles (prises, interrupteurs, bouches, émetteurs…) ; sans elle, les symboles du module métier servent. `BIBLIO` ouvre la palette pour la parcourir.',
        cmds: ['BIBLIOIMPORT', 'BIBLIO'],
        optional: true,
        check: () => checkLibraries(),
      },
      {
        title: 'Ouvrir le plan de l’architecte',
        text: '`OUVRIR` charge le DWG ou le DXF (ou `ATTACHER` pour le poser en fond de plan). Si le plan a des calques de murs, la ligne de commande propose aussitôt de le lire. Plan reçu en **PDF** : `IMPORTERPDF` reprend ses traits, ses arcs et ses textes (et ses calques s’il en a) à l’échelle réelle ; l’échelle écrite sur le plan est proposée, sinon **Auto** la retrouve. Un PDF scanné n’a pas de traits : il se pose seulement en fond de plan. Enregistrez votre travail sous un autre nom (`ENREGSOUS`) pour garder l’original intact.',
        cmds: ['OUVRIR', 'IMPORTERPDF', 'ATTACHER', 'ENREGSOUS'],
        check: checkPlan,
      },
      {
        title: 'Lire le plan',
        text: '`DETECTERPLAN` (bouton **Lire le plan** de l’onglet Métier) reconnaît les murs (paires de traits parallèles), les portes, les fenêtres et les pièces, avec leur nom écrit sur le plan. L’unité (mm, cm ou m) est devinée. Si le fichier contient plusieurs plans, choisissez **Zone** et cliquez deux coins ; option **Calques** si les murs sont sur des calques au nom inhabituel. Le résultat s’affiche en couleur : murs extérieurs en rouge, intérieurs en bleu, portes en violet, fenêtres en cyan. Répondez **Garder**, ou **Annuler** pour relancer avec d’autres réglages.',
        cmds: ['DETECTERPLAN'],
        check: checkDetected,
      },
      {
        title: 'Vérifier et corriger les pièces',
        text: 'Les pièces sans nom sont en **orange** : lancez `LOCAL` et cliquez dans la pièce pour lui donner son nom et son usage (chambre, cuisine, salle d’eau…), ou `EFFACER` les fausses pièces (gaines, placards). `PROPMETIER` change l’usage ou la hauteur d’une pièce déjà nommée. Une porte ou un mur oublié se dessine avec `MUR`, `PORTE` ou `FENETRE`.',
        cmds: ['LOCAL', 'PROPMETIER', 'EFFACER', 'MUR', 'PORTE', 'FENETRE'],
        check: checkRooms,
      },
      {
        title: 'Implanter automatiquement',
        text: '`IMPLANTERAUTO` (bouton **Implanter auto**) pose ce qui manque dans chaque pièce : commandes à côté des portes, prises réparties, point lumineux et DAAF au plafond, émetteur sous la fenêtre, bouche d’extraction loin de la porte, puis le tableau et les circuits spécialisés. Options **Électricité** ou **CVC** pour ne faire qu’un métier. Relancer ne pose que ce qui manque encore.',
        cmds: ['IMPLANTERAUTO'],
        check: checkPlaced,
      },
      {
        title: 'Contrôler l’implantation',
        text: '`IMPLANTATION` puis **Contrôle** liste, pièce par pièce, ce qui manque encore selon les règles (nombre de prises, commandes, éclairage, ventilation). Déplacez un symbole à la souris, ajoutez-en un avec `INSERERSYMBOLE` ou la palette `BIBLIO`.',
        cmds: ['IMPLANTATION', 'INSERERSYMBOLE', 'BIBLIO'],
        check: checkControl,
      },
      {
        title: 'Ajouter la légende des symboles',
        text: '`BIBLIONOMENCLATURE` pose un tableau des symboles posés (aperçu, nom, quantité) : la légende du plan et un premier quantitatif. Il se met à jour quand vous relancez la commande.',
        cmds: ['BIBLIONOMENCLATURE'],
        optional: true,
      },
      {
        title: 'Mettre en page',
        text: '`MISEENPAGE` crée une présentation : format (A4 à A0), orientation, échelle (1:50, 1:100), cadre et cartouche, puis la fenêtre du plan à montrer. `CARTOUCHE` remplit le nom du projet, l’indice et la date ; `GESTMEP` règle et duplique les présentations (un niveau ou un lot par feuille). Gelez au besoin les calques du plan d’architecte qui chargent la feuille (cotes, mobilier) avec `CALQUE`.',
        cmds: ['MISEENPAGE', 'CARTOUCHE', 'GESTMEP', 'CALQUE'],
        check: checkLayouts,
      },
      {
        title: 'Imprimer ou exporter en PDF',
        text: '`IMPRIMERPRES` imprime la présentation, ou toutes les présentations du dessin, ou les enregistre en PDF vectoriel à l’échelle. Vérifiez l’aperçu (format, échelle, épaisseurs de traits) avant de lancer.',
        cmds: ['IMPRIMERPRES', 'GESTMEP'],
      },
      {
        title: 'Aller plus loin',
        text: '`CIRCUITS` regroupe les appareils en circuits, `UNIFILAIRE` dessine le schéma unifilaire, `DEPERDITIONS` calcule les besoins de chauffage pièce par pièce, `METRES` fait le métré et `MAQUETTE3D` montre le tout en volume. Un assistant IA branché par `MCP` peut faire les mêmes étapes à votre place (script `DETECTERPLAN "" G` puis `IMPLANTERAUTO T`).',
        cmds: ['CIRCUITS', 'UNIFILAIRE', 'DEPERDITIONS', 'METRES', 'MAQUETTE3D', 'MCP'],
      },
    ],
  },
  {
    id: 'bibliotheques',
    title: 'Installer et utiliser une bibliothèque de symboles',
    summary: 'Ajouter une bibliothèque (.xlib, DWG ou DXF), retrouver un symbole, le poser à la bonne hauteur et le garder en favori.',
    steps: [
      {
        title: 'Importer la bibliothèque',
        text: '`BIBLIOIMPORT` lit un fichier **.xlib**, ou les blocs d’un DWG/DXF qu’il classe par métier et par type. `BIBLIODOSSIER` importe tout un dossier. La bibliothèque est gardée sur cet ordinateur, jamais dans vos dessins.',
        cmds: ['BIBLIOIMPORT', 'BIBLIODOSSIER'],
        check: () => checkLibraries(),
      },
      {
        title: 'Trouver un symbole',
        text: 'La palette `BIBLIO` range les symboles par bibliothèque puis par type, avec une recherche par mots (« prise », « bouche », « chaudière »…), les favoris et les récents.',
        cmds: ['BIBLIO'],
      },
      {
        title: 'Poser le symbole',
        text: 'Glissez un symbole sur le dessin, ou tapez `INSERERSYMBOLE` et son nom. Pendant la pose, les accrochages marchent, **Tab** tourne de 90° et la hauteur de pose (Z) se règle ; un symbole qui a un volume 3D le pose avec le 2D.',
        cmds: ['INSERERSYMBOLE', 'BIBLIO'],
      },
      {
        title: 'Garder ses favoris et sauvegarder',
        text: 'L’étoile d’un symbole l’ajoute aux favoris (avec sa variante et sa hauteur). `BIBLIOEXPORT` enregistre une bibliothèque en .xlib pour la copier sur un autre poste ; chaque suppression garde une sauvegarde datée que `BIBLIORESTAURER` remet en place.',
        cmds: ['BIBLIOEXPORT', 'BIBLIORESTAURER'],
      },
    ],
  },
  {
    id: 'assistant-ia',
    title: 'Faire travailler un assistant IA dans Xylform CAD',
    summary: 'Brancher un assistant IA compatible MCP pour qu’il dessine, cherche dans vos bibliothèques et équipe un plan, ou lui faire écrire un script.',
    steps: [
      {
        title: 'Démarrer la connexion IA',
        text: 'Dans la version bureau, `MCP` affiche la connexion à copier dans votre assistant IA. Il peut alors lire l’état du dessin, lancer des commandes et des scripts, et faire des captures.',
        cmds: ['MCP'],
      },
      {
        title: 'Lui demander une implantation',
        text: 'Demandez par exemple : « lis le plan ouvert et équipe chaque pièce en électricité ». L’assistant enchaîne `DETECTERPLAN`, `IMPLANTERAUTO` et le contrôle `IMPLANTATION`, et pose les symboles de vos bibliothèques avec `INSERERSYMBOLE`. Une suppression qu’il demande s’affiche toujours dans Xylform CAD : c’est vous qui répondez.',
        cmds: ['DETECTERPLAN', 'IMPLANTERAUTO', 'IMPLANTATION'],
      },
      {
        title: 'Rejouer un script',
        text: '`SCRIPT` exécute un fichier de commandes (.xscr, .scr, .txt), écrit à la main ou par une IA : chaque ligne est une commande et ses réponses, `clé=valeur` remplit les fenêtres.',
        cmds: ['SCRIPT'],
      },
    ],
  },
];

export const tutorialById = (id: string): Tutorial | undefined => TUTORIALS.find((t) => t.id === id);

/** États de toutes les étapes d'un guide (une étape qui plante n'empêche pas les autres). */
export function tutorialStates(app: AppHost, t: Tutorial): (StepState | null)[] {
  return t.steps.map((s) => {
    try {
      return s.check?.(app) ?? null;
    } catch {
      return null;
    }
  });
}

/** Première étape à faire (ou la dernière si tout est vérifié). */
export function firstTodo(t: Tutorial, states: (StepState | null)[]): number {
  const i = states.findIndex((s, k) => s && !s.done && !t.steps[k]!.optional);
  return i < 0 ? 0 : i;
}

/** Texte d'un guide pour la ligne de commande et les scripts (sans fenêtre). */
export function tutorialText(app: AppHost, t: Tutorial): string {
  const states = tutorialStates(app, t);
  const strip = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
  return [`${t.title} : ${t.summary}`, ...t.steps.map((s, i) => `${i + 1}. ${s.title}${states[i] ? ` [${states[i]!.done ? 'fait' : 'à faire'} : ${states[i]!.info}]` : ''}\n   ${strip(s.text)}`)].join('\n');
}
