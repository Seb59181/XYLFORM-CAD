/**
 * Ruban à onglets (Début, Insertion, Annoter, Paramétrique, Vue, Solides, Surfaces, Outils 3D, Sortie).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { AppHost, VisualStyle, Workspace } from '../app/AppHost';
import { liveRaytraceOn } from '../app/commands/render';
import type { StandardView } from '../render/CadViewport';
import type { HatchPattern } from '../core/document/Document';
import { CUSTOM_HATCHES } from '../core/entities/geometry';
import { useApp, useHost, useInteraction } from './context';
import { Icon } from './icons';
import { useLayerTip } from './LayerTip';
import { maxLevel, movePanel, orderPanels, planAt, type PanelPlan, type PanelShape } from './ribbonLayout';

interface Btn {
  label: string;
  icon: string;
  /** Commande (ou séquence commande + options). */
  cmd?: string | string[];
  action?: (app: AppHost) => void;
  active?: (app: AppHost) => boolean;
  tip?: string;
  menu?: { label: string; icon: string; cmd: string | string[] }[];
  /** Bouton propre à un espace de travail. */
  only?: Workspace;
}

type Item = Btn | { custom: () => ReactNode };
interface Panel {
  title: string;
  large?: Btn[];
  small?: Btn[];
  items?: Item[];
  /** Petites icônes sans libellé (grille compacte). */
  compact?: boolean;
  /** Nombre de petits boutons visibles au plus ; les suivants vont dans le menu ▾ du titre. */
  max?: number;
  only?: Workspace;
}
interface Tab {
  id: string;
  label: string;
  panels: Panel[];
  /** Onglets 3D masqués dans l'espace 2D (ruban plus léger). */
  only?: Workspace;
  /** Onglet d'un module optionnel : affiché seulement quand le module est activé (OPTIONS). */
  module?: 'metier';
}

const ws = (w: Workspace) => ({ action: (app: AppHost) => app.set('workspace', w), active: (app: AppHost) => app.settings.workspace === w });

const view = (v: StandardView) => (app: AppHost) => app.viewport?.setView(v);
const style = (s: VisualStyle) => ({ action: (app: AppHost) => app.set('visualStyle', s), active: (app: AppHost) => app.settings.visualStyle === s });

const TABS: Tab[] = [
  {
    id: 'home',
    label: 'Début',
    panels: [
      {
        title: 'Dessin',
        large: [
          { label: 'Ligne', icon: 'line', cmd: 'LIGNE' },
          { label: 'Polyligne', icon: 'pline', cmd: 'POLYLIGNE' },
          {
            label: 'Cercle',
            icon: 'circle',
            cmd: 'CERCLE',
            menu: [
              { label: 'Centre, Rayon', icon: 'circle', cmd: 'CERCLE' },
              { label: '2 points', icon: 'circle-2p', cmd: ['CERCLE', '2P'] },
              { label: '3 points', icon: 'circle-3p', cmd: ['CERCLE', '3P'] },
              { label: 'Tangent, Tangent, Rayon', icon: 'circle-ttr', cmd: ['CERCLE', 'T'] },
            ],
          },
          {
            label: 'Arc',
            icon: 'arc',
            cmd: 'ARC',
            menu: [
              { label: '3 points', icon: 'arc', cmd: 'ARC' },
              { label: 'Centre, Début, Fin', icon: 'arc', cmd: ['ARC', 'CE'] },
            ],
          },
        ],
        small: [
          { label: 'Rectangle', icon: 'rectangle', cmd: 'RECTANGLE' },
          { label: 'Polygone', icon: 'polygon', cmd: 'POLYGONE' },
          { label: 'Ellipse', icon: 'ellipse', cmd: 'ELLIPSE' },
          { label: 'Spline', icon: 'spline', cmd: 'SPLINE' },
          { label: 'Hachures', icon: 'hatch', cmd: 'HACHURES' },
          { label: 'Point', icon: 'point', cmd: 'POINT' },
          { label: 'Multiligne', icon: 'mline', cmd: 'MULTILIGNE', tip: 'Murs, cloisons, gaines : deux traits parallèles d’épaisseur donnée' },
          {
            label: 'Contour',
            icon: 'boundary',
            cmd: 'CONTOUR',
            menu: [
              { label: 'Contour (clic dans une zone)', icon: 'boundary', cmd: 'CONTOUR' },
              { label: 'Région', icon: 'region', cmd: 'REGION' },
            ],
          },
          { label: 'Nuage de révision', icon: 'revcloud', cmd: 'NUAGE' },
        ],
      },
      {
        title: 'Modification',
        // Les commandes les plus utilisées visibles, variantes sous ▾ (bouton
        // scindé), le reste dans le menu ▾ du titre du groupe.
        max: 12,
        small: [
          { label: 'Déplacer', icon: 'move', cmd: 'DEPLACER' },
          { label: 'Copier', icon: 'copy', cmd: 'COPIER' },
          { label: 'Étirer', icon: 'stretch', cmd: 'ETIRER' },
          { label: 'Rotation', icon: 'rotate', cmd: 'ROTATION' },
          { label: 'Miroir', icon: 'mirror', cmd: 'MIROIR' },
          { label: 'Échelle', icon: 'scale', cmd: 'ECHELLE' },
          {
            label: 'Ajuster',
            icon: 'trim',
            cmd: 'AJUSTER',
            menu: [
              { label: 'Ajuster', icon: 'trim', cmd: 'AJUSTER' },
              { label: 'Prolonger', icon: 'extend', cmd: 'PROLONGER' },
            ],
          },
          {
            label: 'Raccord',
            icon: 'fillet',
            cmd: 'RACCORD',
            menu: [
              { label: 'Raccord', icon: 'fillet', cmd: 'RACCORD' },
              { label: 'Chanfrein', icon: 'chamfer', cmd: 'CHANFREIN' },
            ],
          },
          {
            label: 'Réseau',
            icon: 'arrayrect',
            cmd: 'RESEAURECT',
            menu: [
              { label: 'Réseau rectangulaire', icon: 'arrayrect', cmd: 'RESEAURECT' },
              { label: 'Réseau polaire', icon: 'arraypolar', cmd: 'RESEAUPOLAIRE' },
            ],
          },
          { label: 'Effacer', icon: 'erase', cmd: 'EFFACER' },
          { label: 'Décaler', icon: 'offset', cmd: 'DECALER' },
          { label: 'Décomposer', icon: 'explode', cmd: 'DECOMPOS' },
          { label: 'Coupure', icon: 'break', cmd: 'COUPURE' },
          { label: 'Joindre', icon: 'join', cmd: 'JOINDRE' },
          {
            label: 'Diviser',
            icon: 'divide',
            cmd: 'DIVISER',
            menu: [
              { label: 'Diviser (n parts)', icon: 'divide', cmd: 'DIVISER' },
              { label: 'Mesurer (intervalle)', icon: 'measure', cmd: 'MESURER' },
            ],
          },
          { label: 'Modifier polyligne', icon: 'pedit', cmd: 'EDITPOLY' },
          { label: 'Modifier longueur', icon: 'lengthen', cmd: 'MODIFLONG' },
          { label: 'Aligner', icon: 'align', cmd: 'ALIGNER' },
          {
            label: 'Grouper',
            icon: 'group',
            cmd: ['GROUPE', 'C'],
            menu: [
              { label: 'Grouper', icon: 'group', cmd: ['GROUPE', 'C'] },
              { label: 'Dégrouper', icon: 'group', cmd: 'DEGROUPER' },
              { label: 'Liste des groupes', icon: 'group', cmd: ['GROUPE', 'L'] },
              { label: 'Sélection par groupe', icon: 'group', cmd: 'SELGROUPE' },
            ],
          },
        ],
      },
      {
        title: 'Annotation',
        large: [
          { label: 'Texte', icon: 'text', cmd: 'TEXTE' },
          { label: 'Texte multiligne', icon: 'mtext', cmd: 'TEXTEM', tip: 'Texte dans un cadre : retour à la ligne automatique, gras, italique, souligné, masque de fond (double-clic sur un texte pour le modifier)' },
        ],
        small: [
          { label: 'Alignée', icon: 'dimaligned', cmd: 'COTALI' },
          { label: 'Linéaire', icon: 'dimlinear', cmd: 'COTLIN' },
          { label: 'Rayon', icon: 'dimradius', cmd: 'COTRAYON' },
          { label: 'Diamètre', icon: 'dimdiameter', cmd: 'COTDIA' },
          { label: 'Angulaire', icon: 'dimangular', cmd: 'COTANG' },
          { label: 'En série', icon: 'dimcontinue', cmd: 'COTCONTINUE' },
        ],
      },
      {
        title: 'Calques',
        items: [{ custom: () => <LayerCombo /> }],
        small: [
          { label: 'Propriétés des calques', icon: 'layers', action: (app) => app.set('panel', 'layers') },
          { label: 'Calque de l’objet courant', icon: 'laycur', cmd: 'CALCOURANT' },
        ],
      },
      {
        title: 'Propriétés',
        small: [
          { label: 'Pinceau', icon: 'matchprop', cmd: 'PINCEAU', tip: 'Copie le calque, la couleur, le matériau, la texture, le style de texte, de cote ou de hachures d’un objet vers d’autres (option Paramètres : propriétés copiées)' },
          { label: 'Palette Propriétés', icon: 'pal-props', action: (app) => app.set('panel', 'properties') },
          { label: 'Liste', icon: 'list', cmd: 'LISTE' },
        ],
      },
      {
        title: 'Utilitaires',
        large: [{ label: 'Mesurer', icon: 'dist', cmd: 'DIST' }],
        small: [
          { label: 'Aire', icon: 'area', cmd: 'AIRE' },
          { label: 'Coordonnées', icon: 'id', cmd: 'ID' },
          { label: 'Tout sélectionner', icon: 'selectall', cmd: 'TOUTSEL' },
        ],
      },
      {
        title: 'Presse-papiers',
        large: [{ label: 'Coller', icon: 'paste', cmd: 'COLLERPP' }],
        small: [
          { label: 'Copier', icon: 'copyclip', cmd: 'COPIERPP' },
          { label: 'Couper', icon: 'cut', cmd: 'COUPERPP' },
        ],
      },
    ],
  },
  {
    id: 'insert',
    label: 'Insertion',
    panels: [
      {
        title: 'Importer',
        large: [
          { label: 'Importer', icon: 'import', cmd: 'IMPORTER', tip: 'Insère un DWG, DXF, STEP, IGES, STL, 3MF, OBJ ou IFC dans le dessin courant (les modèles STL/3MF/IFC restent modifiables : déplacer, booléens, coupe, export)' },
          { label: 'Ouvrir', icon: 'open', cmd: 'OUVRIR' },
        ],
      },
      {
        title: 'Scripts et IA',
        large: [
          { label: 'Script', icon: 'script', cmd: 'SCRIPT', tip: 'Exécute un script de commandes : collez un script écrit par une IA (bouton « Copier la consigne pour l’IA ») ou ouvrez un fichier .xscr' },
          { label: 'Connexion IA', icon: 'ai', cmd: 'MCP', tip: 'Serveur MCP local : un assistant IA compatible MCP dessine directement dans Xylform CAD (version bureau)' },
        ],
      },
      {
        title: 'Blocs',
        large: [
          { label: 'Créer un bloc', icon: 'block', cmd: 'BLOC', tip: 'Regroupe des objets 2D sous un nom ; un nom existant redéfinit le bloc et toutes ses copies' },
          { label: 'Insérer', icon: 'insert', cmd: 'INSERER', tip: 'Pose une copie liée d’un bloc (point, échelle, rotation)' },
          { label: 'Symboles', icon: 'components', cmd: 'SYMBOLES', tip: 'Vos symboles : onglet « Mes symboles » de la palette Bibliothèques (posés d’un clic ou glissés sur le dessin ; ajoutez-y vos propres symboles)' },
        ],
        small: [
          { label: 'Modifier le bloc', icon: 'block', cmd: 'MODIFBLOC', tip: 'Modifie un bloc sur place ; FERMERBLOC met à jour toutes ses copies' },
          { label: 'Fermer le bloc', icon: 'check', cmd: 'FERMERBLOC' },
          { label: 'Mes composants', icon: 'components', cmd: 'MESCOMPOSANTS', tip: 'Vos symboles de la bibliothèque : ajouter un bloc du dessin, insérer, retirer' },
          {
            label: 'Bloc dynamique',
            icon: 'dynblock',
            cmd: 'BLOCDYN',
            tip: 'Symboles paramétrés : porte, fenêtre, table et chaises, lit, radiateur, escalier, bouche de ventilation ; dimensions et variantes modifiables à tout moment (BLOCDYN)',
            menu: [
              { label: 'Porte', icon: 'dynblock', cmd: ['BLOCDYN', 'PO'] },
              { label: 'Fenêtre', icon: 'dynblock', cmd: ['BLOCDYN', 'FE'] },
              { label: 'Table et chaises', icon: 'dynblock', cmd: ['BLOCDYN', 'TA'] },
              { label: 'Lit', icon: 'dynblock', cmd: ['BLOCDYN', 'LI'] },
              { label: 'Radiateur', icon: 'dynblock', cmd: ['BLOCDYN', 'RA'] },
              { label: 'Escalier droit', icon: 'dynblock', cmd: ['BLOCDYN', 'ES'] },
              { label: 'Bouche de ventilation', icon: 'dynblock', cmd: ['BLOCDYN', 'BO'] },
              { label: 'Modifier un bloc dynamique', icon: 'dynblock', cmd: 'MODIFDYN' },
            ],
          },
        ],
      },
      {
        title: 'Bibliothèques',
        large: [{ label: 'Bibliothèques', icon: 'mep-library', cmd: 'BIBLIO', tip: 'Palette des bibliothèques : vos onglets (à créer, renommer, réordonner), vos symboles, favoris et récents ; glissez un symbole sur le dessin pour le poser (BIBLIO)' }],
        small: [
          { label: 'Créer un symbole', icon: 'block', cmd: 'BIBLIOAJOUTER', tip: 'Objets du dessin → symbole de bibliothèque : point de base, nom, onglet, mots-clés (BIBLIOAJOUTER)' },
          { label: 'Ajouter une bibliothèque', icon: 'import', cmd: 'BIBLIOIMPORT', tip: 'Blocs d’un DWG/DXF (ou fichier .xlib), rangés dans l’onglet de votre choix ou par métier' },
          { label: 'Ajouter un dossier', icon: 'import', cmd: 'BIBLIODOSSIER', tip: 'Dossier de fichiers DWG/DXF : chaque fichier devient un symbole, les sous-dossiers des groupes (BIBLIODOSSIER)' },
          { label: 'Nomenclature', icon: 'bom', cmd: 'BIBLIONOMENCLATURE', tip: 'Quantités des symboles posés, par onglet ou par bibliothèque : tableau dans le dessin ou CSV (BIBLIONOMENCLATURE)' },
        ],
      },
      {
        title: 'Attributs',
        small: [
          { label: 'Définir un attribut', icon: 'text', cmd: 'DEFATT', tip: 'Texte variable d’un bloc (référence, puissance, pièce…) demandé à chaque insertion' },
          { label: 'Modifier les attributs', icon: 'list', cmd: 'MODIFATT', tip: 'Valeurs des attributs d’une copie (double-clic sur la copie aussi)' },
          { label: 'Extraire (CSV)', icon: 'bom', cmd: 'EXTRATTRIB', tip: 'Comptage des blocs et tableau de leurs attributs pour un tableur' },
          { label: 'Champ', icon: 'field', cmd: 'CHAMP', tip: 'Texte qui affiche une propriété du dessin (titre, indice, auteur…), le nom du fichier ou la date, mis à jour tout seul' },
        ],
      },
      {
        title: 'Fonds de plan',
        large: [
          { label: 'Attacher', icon: 'xref-attach', cmd: 'ATTACHER', tip: 'Attache un plan DWG/DXF, un PDF ou une image comme fond de plan estompé, non modifiable et accrochable (ATTACHER)' },
          { label: 'Fonds de plan', icon: 'xref-palette', action: (app) => app.showPanel('underlays'), active: (app) => app.settings.panel === 'underlays', tip: 'Palette de gestion : charger, décharger, recharger, estomper, lier, détacher (REFEXT)' },
        ],
        small: [{ label: 'Estompage', icon: 'xref', cmd: 'ESTOMPAGE', tip: 'Estompage de tous les fonds de plan, 0 à 90 % (XDWGFADECTL)' }],
      },
      {
        title: 'Formats pris en charge',
        items: [
          {
            custom: () => (
              <div className="rb-info">
                <div>
                  <Icon name="dwg" size={20} /> DWG — versions R13 à 2018+ (lecture)
                </div>
                <div>
                  <Icon name="dxf" size={20} /> DXF — R12 à 2018 (lecture / écriture)
                </div>
                <div>
                  <Icon name="step" size={20} /> STEP — AP203 / AP214 (lecture / écriture), IGES (lecture)
                </div>
                <div>
                  <Icon name="stl" size={20} /> STL, 3MF — modèles d'impression 3D (lecture / écriture)
                </div>
                <div>
                  <Icon name="pdf" size={20} /> PDF, PNG, JPEG — fonds de plan
                </div>
              </div>
            ),
          },
        ],
      },
    ],
  },
  {
    id: 'annotate',
    label: 'Annoter',
    panels: [
      { title: 'Texte', large: [{ label: 'Texte', icon: 'text', cmd: 'TEXTE' }, { label: 'Multiligne', icon: 'mtext', cmd: 'TEXTEM' }], small: [{ label: 'Modifier le texte', icon: 'text', cmd: 'MODIFTEXTE' }] },
      {
        title: 'Cotes',
        large: [
          { label: 'Alignée', icon: 'dimaligned', cmd: 'COTALI' },
          { label: 'Linéaire', icon: 'dimlinear', cmd: 'COTLIN' },
        ],
        small: [
          { label: 'Rayon', icon: 'dimradius', cmd: 'COTRAYON' },
          { label: 'Diamètre', icon: 'dimdiameter', cmd: 'COTDIA' },
          { label: 'Angulaire', icon: 'dimangular', cmd: 'COTANG', tip: 'Angle entre deux lignes (ou côtés de polyligne), d’un arc, d’un cercle ou par sommet et deux points' },
          { label: 'Longueur d’arc', icon: 'dimarc', cmd: 'COTARC' },
          { label: 'Ordonnée', icon: 'dimordinate', cmd: 'COTORD', tip: 'Abscisse ou ordonnée d’un point depuis une origine (option Origine)' },
          { label: 'Cotation rapide', icon: 'dimcontinue', cmd: 'COTRAP', tip: 'Choisissez des objets : toutes leurs cotes sont posées d’un coup (série, base, total)' },
          { label: 'En série', icon: 'dimcontinue', cmd: 'COTCONTINUE', tip: 'Cotes à la suite de la dernière cote : cliquez les points suivants' },
          { label: 'Ligne de base', icon: 'dimbaseline', cmd: 'COTLIGNEBASE', tip: 'Cotes empilées depuis la même origine que la dernière cote' },
          { label: 'Cote 3D', icon: 'dimaligned', cmd: 'COT3D', tip: 'Cote entre deux points de l’espace (arêtes, sommets de solides) ; texte toujours face à l’écran' },
          { label: 'Coupure', icon: 'dimbreak', cmd: 'COUPURECOTE', tip: 'Interrompt les traits de cote qui croisent d’autres objets' },
          { label: 'Espacer', icon: 'dimspace', cmd: 'ESPACECOTE', tip: 'Espace régulièrement des cotes parallèles (0 = alignées)' },
        ],
      },
      {
        title: 'Tableaux et symboles',
        large: [{ label: 'Tableau', icon: 'table', cmd: 'TABLEAU', tip: 'Tableau vide, depuis un CSV ou nomenclature des blocs ; formules =SOMME, =NB, =MOYENNE' }],
        small: [
          { label: 'Modifier le tableau', icon: 'table', cmd: 'MODIFTABLEAU' },
          { label: 'Tolérance géométrique', icon: 'gdt', cmd: 'TOLGEO', tip: 'Cadre de tolérance : planéité, perpendicularité, localisation Ø…, références' },
          { label: 'Marque de centre', icon: 'centermark', cmd: 'MARQUECENTRE' },
          { label: 'Axe', icon: 'centerline', cmd: 'AXE', tip: 'Axe de symétrie entre deux lignes' },
        ],
      },
      {
        title: 'Échelle',
        small: [
          { label: 'Échelle d’annotation', icon: 'annoscale', cmd: 'ECHELLEANNOT', tip: 'Textes et cotes annotatifs gardent la même taille sur le papier (1:50, 1:100…)' },
          { label: 'Annotatif', icon: 'annoscale', cmd: 'ANNOTATIF', tip: 'Rend des textes et cotes annotatifs, ou tous les nouveaux' },
        ],
      },
      {
        title: 'Repères',
        large: [{ label: 'Étiquette', icon: 'label', cmd: 'ETIQUETTE', tip: 'Désignez un objet : aire, longueur, volume ou nom, recalculés quand l’objet change' }],
        small: [{ label: 'Repère', icon: 'leader', cmd: 'REPERE', tip: 'Flèche, ligne de rappel et texte libre' }],
      },
      {
        title: 'Construction',
        large: [{ label: 'Guide', icon: 'tapeguide', cmd: 'GUIDE', tip: 'Ligne de construction infinie : deux points, horizontale, verticale, angle, Décalage d’une ligne (mètre), bissectrice' }],
        small: [
          { label: 'Rapporteur', icon: 'protractor', cmd: 'RAPPORTEUR', tip: 'Guide à un angle depuis un sommet et une direction de référence' },
          { label: 'Effacer les guides', icon: 'erase', cmd: 'EFFGUIDES' },
        ],
      },
      { title: 'Style de cote', items: [{ custom: () => <DimSettings /> }] },
      { title: 'Hachures', large: [{ label: 'Hachures', icon: 'hatch', cmd: 'HACHURES' }], items: [{ custom: () => <HatchSettings /> }] },
    ],
  },
  {
    id: 'param',
    label: 'Paramétrique',
    panels: [
      {
        title: 'Géométrique',
        large: [{ label: 'Contrainte auto', icon: 'autoconstrain', cmd: 'CONTAUTO' }],
        small: [
          { label: 'Coïncidence', icon: 'gccoincident', cmd: 'CGCOINCIDENT' },
          { label: 'Horizontal', icon: 'gchorizontal', cmd: 'CGHORIZONTAL' },
          { label: 'Vertical', icon: 'gcvertical', cmd: 'CGVERTICAL' },
          { label: 'Parallèle', icon: 'gcparallel', cmd: 'CGPARALLELE' },
          { label: 'Perpendiculaire', icon: 'gcperpendicular', cmd: 'CGPERPENDICULAIRE' },
          { label: 'Tangente', icon: 'gctangent', cmd: 'CGTANGENT' },
          { label: 'Concentrique', icon: 'gcconcentric', cmd: 'CGCONCENTRIQUE' },
          { label: 'Égal', icon: 'gcequal', cmd: 'CGEGAL' },
          { label: 'Fixe', icon: 'gcfix', cmd: 'CGFIXE' },
        ],
      },
      {
        title: 'Cote',
        large: [{ label: 'Linéaire', icon: 'dcaligned', cmd: 'CDALIGNEE' }],
        small: [
          { label: 'Horizontale', icon: 'dchorizontal', cmd: 'CDHORIZONTALE' },
          { label: 'Verticale', icon: 'dcvertical', cmd: 'CDVERTICALE' },
          { label: 'Angulaire', icon: 'dcangular', cmd: 'CDANGULAIRE' },
          { label: 'Rayon', icon: 'dcradius', cmd: 'CDRAYON' },
          { label: 'Diamètre', icon: 'dcdiameter', cmd: 'CDDIAMETRE' },
        ],
      },
      {
        title: 'Gérer',
        large: [
          { label: 'Supprimer', icon: 'delcon', cmd: 'SUPPRCONT' },
          { label: 'Paramètres', icon: 'params', action: (app) => app.set('panel', 'params') },
        ],
        small: [{ label: 'Afficher les contraintes', icon: 'showcon', action: (app) => app.toggle('showConstraints'), active: (app) => app.settings.showConstraints }],
        items: [{ custom: () => <DofStatus /> }],
      },
    ],
  },
  {
    id: 'view',
    label: 'Vue',
    panels: [
      {
        title: 'Espace de travail',
        large: [
          { label: 'Dessin 2D', icon: 'ws-2d', ...ws('2d'), tip: 'Plan 2D léger : vue de dessus, pas d’orbite, noyau 3D non chargé' },
          { label: 'Modélisation 3D', icon: 'ws-3d', ...ws('3d'), tip: 'Solides, surfaces, cube de vue, orbite (charge le noyau 3D)' },
        ],
      },
      {
        title: 'Navigation',
        large: [
          { label: 'Zoom étendu', icon: 'zoom-ext', action: (app) => app.viewport?.zoomExtents() },
          { label: 'Orbite', icon: 'orbit', action: () => undefined, tip: 'Orbite avec le bouton gauche (ou Maj + molette enfoncée)', only: '3d' },
          { label: 'Panoramique', icon: 'pan', action: () => undefined, tip: 'Panoramique avec le bouton gauche (ou molette enfoncée)' },
        ],
        small: [
          { label: 'Zoom fenêtre', icon: 'zoom-win', cmd: ['ZOOM', 'F'] },
          { label: 'Zoom avant', icon: 'zoom-in', action: (app) => app.viewport?.zoomFactor(1.6) },
          { label: 'Zoom arrière', icon: 'zoom-out', action: (app) => app.viewport?.zoomFactor(1 / 1.6) },
        ],
      },
      {
        title: 'Interface',
        large: [
          {
            label: 'Fenêtres de vue',
            icon: 'vports-3',
            cmd: ['FENETRES', '3'],
            tip: 'Plusieurs vues du dessin (Dessus, Face, Droite…) ; un clic dans une vue la rend active',
            menu: [
              { label: 'Une fenêtre', icon: 'vports-1', cmd: ['FENETRES', '1'] },
              { label: 'Deux, côte à côte', icon: 'vports-2v', cmd: ['FENETRES', '2V'] },
              { label: 'Deux, l’une sur l’autre', icon: 'vports-2h', cmd: ['FENETRES', '2H'] },
              { label: 'Trois', icon: 'vports-3', cmd: ['FENETRES', '3'] },
              { label: 'Quatre', icon: 'vports-4', cmd: ['FENETRES', '4'] },
            ],
          },
        ],
        small: [
          { label: 'Barre de menus', icon: 'menu', action: (app) => app.set('menuBar', !app.settings.menuBar), active: (app) => app.settings.menuBar, tip: 'Menus Fichier, Édition, Vue… au-dessus du ruban' },
          { label: 'Onglets des dessins', icon: 'file-tabs', action: (app) => app.set('fileTabs', !app.settings.fileTabs), active: (app) => app.settings.fileTabs },
          { label: 'Écran épuré', icon: 'fullscreen', action: (app) => app.toggleCleanScreen(), tip: 'Masque le ruban et les onglets (Ctrl+0)' },
          { label: 'Démarrage', icon: 'start', action: (app) => app.showStart(true) },
        ],
      },
      {
        title: 'Scènes',
        large: [
          {
            label: 'Vues nommées',
            icon: 'named-views',
            cmd: 'VUESNOMMEES',
            tip: 'Scène : enregistre le cadrage courant avec sa projection, son style visuel, les calques visibles et la coupe active',
            menu: [
              { label: 'Enregistrer la scène…', icon: 'named-views', cmd: ['VUESNOMMEES', 'E'] },
              { label: 'Restaurer une scène…', icon: 'named-views', cmd: ['VUESNOMMEES', 'R'] },
              { label: 'Liste des scènes', icon: 'named-views', cmd: ['VUESNOMMEES', 'L'] },
            ],
          },
          {
            label: 'Présentation',
            icon: 'present',
            cmd: ['PRESENTATION', 'M'],
            tip: 'Enchaîne les scènes en plein écran avec des transitions animées (← → pour naviguer, Échap pour quitter)',
            menu: [
              { label: 'Présentation (manuelle)', icon: 'present', cmd: ['PRESENTATION', 'M'] },
              { label: 'Lecture automatique', icon: 'present', cmd: ['PRESENTATION', 'A'] },
              { label: 'Durées des transitions…', icon: 'present', cmd: ['PRESENTATION', 'D'] },
              { label: 'Enregistrer en vidéo', icon: 'present', cmd: ['EXPORTPRESENTATION', 'V'] },
              { label: 'Enregistrer en GIF', icon: 'present', cmd: ['EXPORTPRESENTATION', 'G'] },
            ],
          },
          { label: 'Caméra', icon: 'camera', cmd: 'CAMERA', tip: 'Position de l’œil et point visé, enregistrés comme scène en perspective' },
          { label: 'Animation sur chemin', icon: 'anipath', cmd: 'ANIMCHEMIN', tip: 'Caméra le long d’un chemin : visite d’un bâtiment, tour d’un objet ; aperçu, vidéo ou GIF' },
        ],
      },
      {
        title: 'Vues',
        only: '3d',
        compact: true,
        small: [
          { label: 'Dessus', icon: 'view-top', action: view('TOP') },
          { label: 'Face', icon: 'view-front', action: view('FRONT') },
          { label: 'Droite', icon: 'view-right', action: view('RIGHT') },
          { label: 'Dessous', icon: 'view-bottom', action: view('BOTTOM') },
          { label: 'Arrière', icon: 'view-back', action: view('BACK') },
          { label: 'Gauche', icon: 'view-left', action: view('LEFT') },
          { label: 'Iso SO', icon: 'view-iso', action: view('SWISO') },
          { label: 'Iso SE', icon: 'view-iso', action: view('SEISO') },
          { label: 'Iso NE', icon: 'view-iso', action: view('NEISO') },
          { label: 'Iso NO', icon: 'view-iso', action: view('NWISO') },
        ],
      },
      {
        title: 'Coordonnées',
        small: [
          { label: 'SCU', icon: 'ucs', cmd: 'SCU', tip: 'Système de coordonnées utilisateur : origine, 3 points, face, objet, rotation… Saisies, grille, ortho et polaire suivent le SCU' },
          { label: 'SCU général', icon: 'ucs-world', action: (app) => app.setUcs(null), active: (app) => !app.doc.ucs },
          { label: 'SCU nommés', icon: 'list', cmd: 'GESTSCU', tip: 'Restaurer, enregistrer, renommer ou supprimer des SCU nommés' },
          { label: 'Face au SCU', icon: 'view-top', cmd: 'PLAN', tip: 'Regarde le plan XY du SCU courant de face (PLAN)' },
        ],
      },
      {
        title: 'Projection',
        only: '3d',
        small: [
          { label: 'Perspective', icon: 'perspective', action: (app) => app.set('projection', 'perspective'), active: (app) => app.settings.projection === 'perspective' },
          { label: 'Parallèle', icon: 'parallel', action: (app) => app.set('projection', 'orthographic'), active: (app) => app.settings.projection === 'orthographic' },
        ],
      },
      {
        title: 'Styles visuels',
        only: '3d',
        large: [
          { label: 'Réaliste', icon: 'vs-realistic', ...style('realistic') },
          { label: 'Ombré', icon: 'vs-shaded', ...style('shaded') },
          { label: 'Filaire', icon: 'vs-wire', ...style('wireframe') },
          { label: 'Rayons X', icon: 'vs-xray', ...style('xray') },
          { label: 'Technique', icon: 'vs-technical', ...style('technical'), tip: 'Dessin au trait sur fond blanc : arêtes noires, arêtes cachées en tirets, contours apparents des cylindres et sphères' },
          { label: 'Croquis', icon: 'vs-sketch', ...style('sketch'), tip: 'Esquisse à main levée sur papier : profils épais, traits qui dépassent aux coins et tremblent légèrement (réglables avec Arêtes)' },
        ],
        small: [
          { label: 'Arêtes', icon: 'edges', cmd: 'ARETES', tip: 'Arêtes du style courant : affichées, couleur, arêtes cachées, profils épais, dépassements, main levée' },
          { label: 'Soleil', icon: 'sun', cmd: 'SOLEIL', tip: 'Soleil réel : lieu, date et heure ; les ombres suivent en direct' },
          { label: 'Brouillard', icon: 'fog', cmd: 'BROUILLARD', tip: 'Brouillard de profondeur : les objets lointains se fondent dans le fond' },
        ],
      },
      {
        title: 'Rendu',
        only: '3d',
        large: [
          { label: 'Matières', icon: 'texlib', cmd: 'MATIERES', tip: 'Bibliothèque de matériaux réalistes : pelouse, macadam, carrelage, plâtre, béton, bois, pierre bleue, briques, tuiles… plaqués à leur taille réelle, avec relief' },
          { label: 'Rendu', icon: 'vs-render', ...style('render'), tip: 'Style Rendu : matériaux, reflets et ombres portées en direct' },
          { label: 'Photoréaliste', icon: 'vs-photo', ...style('photo'), tip: 'Style Photoréaliste : vos lumières, textures, environnement (studio, extérieur, atelier, nuit), ombres douces et occlusion ambiante' },
          { label: 'Rendu interactif', icon: 'raytrace', cmd: 'RAYONSDIRECT', active: (app) => liveRaytraceOn(app), tip: 'Lancer de rayons directement dans la vue : tournez autour du modèle, l’image s’affine dès que la vue s’arrête (cliquer de nouveau pour arrêter)' },
          { label: 'Lancer de rayons', icon: 'raytrace', cmd: 'RAYONS', tip: 'Rendu photoréaliste par lancer de rayons : lumière globale, reflets et réfractions physiques (verre), ombres douces exactes ; l’image s’affine passe après passe, enregistrement PNG jusqu’en 4K' },
          { label: 'Image de rendu', icon: 'render-image', cmd: 'RENDU', tip: 'Enregistre une image PNG haute définition (jusqu’en 4K), fond d’environnement, studio, blanc ou transparent' },
        ],
        small: [
          { label: 'Éditeur de matériaux', icon: 'material', cmd: 'EDITMATIERE', tip: 'Vos propres matériaux : couleur, rugosité, métal, vernis, verre, matière lumineuse, avec aperçu sur une sphère' },
          { label: 'Ciel HDR', icon: 'sun', cmd: 'CIELHDR', tip: 'Ciel en image HDR (.hdr, .exr) : éclairage, reflets et fond d’un lieu réel' },
          { label: 'Matériaux', icon: 'material', cmd: 'MATERIAU', tip: 'Acier, aluminium, laiton, PLA, PETG, bois, verre… sur les solides choisis' },
          { label: 'Texture', icon: 'texture', cmd: 'TEXTURE', tip: 'Plaque une image sur les faces des solides choisis, avec la taille du motif en mm' },
          { label: 'Lumière', icon: 'light', cmd: 'LUMIERE', tip: 'Pose une ampoule, un projecteur ou un soleil, réglable en couleur et en intensité' },
          { label: 'Lumières et ambiance', icon: 'lights', cmd: 'LUMIERES', tip: 'Toutes les lumières, environnement, exposition, occlusion ambiante, avec aperçu en direct' },
        ],
      },
      {
        title: 'Palettes',
        small: [
          { label: 'Propriétés', icon: 'pal-props', action: (app) => app.showPanel('properties'), active: (app) => app.settings.panel === 'properties' || (app.settings.propsFloating && app.settings.propsWindow) },
          { label: 'Calques', icon: 'layers', action: (app) => app.showPanel('layers'), active: (app) => app.settings.panel === 'layers' },
          { label: 'Paramètres', icon: 'params', action: (app) => app.showPanel('params'), active: (app) => app.settings.panel === 'params' },
          { label: 'Navigateur', icon: 'browser', action: (app) => app.showPanel('browser'), active: (app) => app.settings.panel === 'browser' },
          { label: 'Grille', icon: 'grid', action: (app) => app.toggle('grid'), active: (app) => app.settings.grid },
          { label: 'Régénérer', icon: 'regen', cmd: 'REGEN' },
          { label: 'Personnaliser', icon: 'customize', cmd: 'PERSONNALISER', tip: 'Raccourcis clavier sur mesure et onglet du ruban « Mon onglet »' },
        ],
      },
    ],
  },
  {
    id: 'solids',
    label: 'Solides',
    only: '3d',
    panels: [
      {
        title: 'Primitives',
        large: [
          { label: 'Boîte', icon: 'box', cmd: 'BOITE' },
          { label: 'Cylindre', icon: 'cylinder', cmd: 'CYLINDRE' },
          { label: 'Pièces', icon: 'parts', cmd: 'PIECES', tip: 'Bibliothèque : vis, écrous, rondelles, boulons, tubes, coudes, profilés, boîtes — il suffit de saisir les cotes' },
        ],
        small: [
          { label: 'Cône', icon: 'cone', cmd: 'CONE' },
          { label: 'Sphère', icon: 'sphere', cmd: 'SPHERE' },
          { label: 'Pyramide', icon: 'pyramid', cmd: 'PYRAMIDE' },
          { label: 'Tore', icon: 'torus', cmd: 'TORE' },
        ],
      },
      {
        title: 'Solide',
        large: [
          { label: 'Extrusion', icon: 'extrude', cmd: 'EXTRUSION' },
          { label: 'Révolution', icon: 'revolve', cmd: 'REVOLUTION' },
        ],
        small: [
          { label: 'Balayage', icon: 'sweep', cmd: 'BALAYAGE' },
          { label: 'Lissage', icon: 'loft', cmd: 'LISSAGE' },
          { label: 'Hélice', icon: 'helix', cmd: 'HELICE' },
          { label: 'Polyligne 3D', icon: 'poly3d', cmd: 'POLY3D', tip: 'Segments entre des points quelconques de l’espace (tuyauteries, chemins de balayage, trajectoires)' },
          { label: 'Texte 3D', icon: 'text3d', cmd: 'TEXTE3D', tip: 'Texte en relief : posé sur le plan de travail, gravé dans une face ou embossé (polices avec accents)' },
          { label: 'Texte flip', icon: 'text3d', cmd: 'TEXTEFLIP', tip: 'Texte 3D « flip » : un volume qui lit un mot de face et un autre de côté (90°), ou deux mots à ±45° (digraphe, lissé, découpe pour le plateau), police au choix parmi celles de l’ordinateur' },
        ],
      },
      {
        title: 'Modélisation directe',
        large: [{ label: 'Appuyer/tirer', icon: 'presspull', cmd: 'APPUYERTIRER', tip: 'Désignez une face plane d’un solide et tirez-la (ajout) ou poussez-la (enlèvement)' }],
        small: [
          { label: 'Esquisse sur face', icon: 'sketch', cmd: 'ESQUISSE', tip: 'Dessine sur une face plane horizontale : l’élévation courante prend sa hauteur' },
          { label: 'Élévation', icon: 'elevation', cmd: 'ELEV' },
          { label: 'Coupe de section', icon: 'section', cmd: 'ANALYSECOUPE' },
        ],
      },
      {
        title: 'Booléennes',
        large: [{ label: 'Union', icon: 'union', cmd: 'UNION' }],
        small: [
          { label: 'Soustraction', icon: 'subtract', cmd: 'SOUSTRACTION' },
          { label: 'Intersection', icon: 'intersect', cmd: 'INTERSECT' },
        ],
      },
      {
        title: 'Modification de solides',
        large: [
          { label: 'Raccord d’arêtes', icon: 'filletedge', cmd: 'RACCORDBORD' },
          { label: 'Perçage', icon: 'hole', cmd: 'PERCAGE', tip: 'Assistant de perçage : passage, lamé, fraisé, taraudé (filet réel en option) ou insert à chaud, M3 à M20, borgne ou débouchant' },
        ],
        small: [
          { label: 'Chanfrein d’arêtes', icon: 'chamferedge', cmd: 'CHANFREINBORD' },
          { label: 'Coque', icon: 'shell', cmd: 'COQUE' },
          { label: 'Coupe', icon: 'slice', cmd: 'COUPE' },
          { label: 'Épaissir', icon: 'thicken', cmd: 'EPAISSIR' },
          { label: 'Convertir en solide', icon: 'convsolid', cmd: 'CONVSOLIDE', tip: 'Corps maillé importé (STL/3MF) → vrai solide : raccords, coque, appuyer/tirer deviennent possibles' },
          { label: 'Lisser le maillage', icon: 'meshsmooth', cmd: 'LISSERMAILLAGE', tip: 'Subdivision : arrondit un solide ou un corps maillé (formes organiques)' },
        ],
      },
      {
        title: 'Faces',
        small: [
          { label: 'Supprimer', icon: 'face-delete', cmd: 'SUPPRFACE', tip: 'Supprime un congé, un chanfrein, un trou ou un bossage : les faces voisines se referment' },
          { label: 'Déplacer', icon: 'face-move', cmd: 'DEPLACERFACE', tip: 'Déplace un trou, une poche, un bossage, ou fait avancer une face plane' },
          { label: 'Tourner', icon: 'rotate3d', cmd: 'ROTATIONFACE', tip: 'Tourne un trou, une poche ou un bossage autour d’un axe' },
          { label: 'Décaler', icon: 'face-offset', cmd: 'DECALERFACE', tip: 'Décale des faces planes le long de leur normale' },
          { label: 'Dépouille', icon: 'face-taper', cmd: 'DEPOUILLE', tip: 'Incline des faces d’un angle par rapport à la direction de démoulage' },
          { label: 'Copier', icon: 'copy', cmd: 'COPIERFACE', tip: 'Copie des faces en surface' },
        ],
      },
    ],
  },
  {
    id: 'surfaces',
    label: 'Surfaces',
    only: '3d',
    panels: [
      {
        title: 'Créer',
        large: [
          { label: 'Plane', icon: 'planesurf', cmd: 'SURFPLANE' },
          { label: 'Réseau', icon: 'surfnetwork', cmd: 'SURFRESEAU' },
        ],
        small: [
          { label: 'Extrusion', icon: 'surfextrude', cmd: 'SURFEXTRU' },
          { label: 'Révolution', icon: 'surfrevolve', cmd: 'SURFREVOL' },
          { label: 'Raccord', icon: 'surfblend', cmd: 'SURFRACCORD', tip: 'Surface entre deux arêtes ou courbes' },
          { label: 'Coudre / réparer', icon: 'surfheal', cmd: 'SURFREPARER', tip: 'Coud des surfaces voisines et ferme en solide si possible' },
          { label: 'Balayage', icon: 'surfsweep', cmd: 'SURFBALAYAGE' },
          { label: 'Lissage', icon: 'surfloft', cmd: 'SURFLISSAGE' },
        ],
      },
      {
        title: 'Modifier',
        large: [{ label: 'Épaissir', icon: 'thicken', cmd: 'EPAISSIR' }],
        small: [{ label: 'Coupe', icon: 'slice', cmd: 'COUPE' }],
      },
    ],
  },
  {
    id: 'tools3d',
    label: 'Outils 3D',
    only: '3d',
    panels: [
      {
        title: 'Transformer',
        large: [
          { label: 'Déplacer 3D', icon: 'move3d', cmd: 'DEPLACER3D' },
          { label: 'Rotation 3D', icon: 'rotate3d', cmd: 'ROTATION3D' },
          { label: 'Miroir 3D', icon: 'mirror3d', cmd: 'MIROIR3D' },
        ],
      },
      {
        title: 'Réseaux',
        large: [{ label: 'Réseau 3D', icon: 'array3d', cmd: 'RESEAU3D', tip: 'Copies en grille X × Y × Z, en cercle autour d’un axe quelconque ou le long d’un chemin' }],
        small: [{ label: 'Le long d’un chemin', icon: 'arraypath', cmd: 'RESEAUCHEMIN', tip: 'Copies réparties sur une courbe, orientées sur sa tangente' }],
      },
      {
        title: 'Tôlerie',
        large: [
          { label: 'Tôle', icon: 'sheetmetal', cmd: 'TOLE', tip: 'Tôle de base depuis un contour fermé, bords pliés sur les arêtes cliquées (angle, longueur, rayon, facteur K) ; cliquez une tôle existante pour la modifier' },
          { label: 'Déplier', icon: 'flatpattern', cmd: 'DEPLIER', tip: 'Mise à plat : contour développé, lignes de pliage, perçages reportés, export DXF pour la découpe laser' },
        ],
      },
      {
        title: 'Booléennes',
        small: [
          { label: 'Union', icon: 'union', cmd: 'UNION' },
          { label: 'Soustraction', icon: 'subtract', cmd: 'SOUSTRACTION' },
          { label: 'Intersection', icon: 'intersect', cmd: 'INTERSECT' },
        ],
      },
      {
        title: 'Assemblage',
        large: [
          { label: 'Liaison', icon: 'joint', cmd: 'LIAISON', tip: 'Pivot ou glissière entre des corps (charnière, couvercle, tiroir), avec bornes' },
          { label: 'Piloter', icon: 'drivejoint', cmd: 'PILOTER', tip: 'Fait bouger une liaison : valeur, bornes ou animation (aussi par les curseurs du Navigateur)' },
        ],
        small: [
          { label: 'Contraintes', icon: 'mate', cmd: 'CONTRAINTE3D', tip: 'Plaquer, aligner, axes confondus ou insertion (vis dans un trou) : la première pièce désignée se déplace' },
          { label: 'Interférences', icon: 'interfere', cmd: 'INTERFERENCE', tip: 'Détecte les corps qui se chevauchent et crée les volumes communs en rouge' },
        ],
      },
      {
        title: 'Analyse',
        large: [
          { label: 'Mètre 3D', icon: 'measure3d', cmd: 'MESUREGEOM', tip: 'Distance entre deux points, angle, épaisseur de paroi, distance entre deux faces' },
          { label: 'Vérifier le solide', icon: 'checksolid', cmd: 'VERIFSOLIDE' },
          { label: 'Propriétés de masse', icon: 'massprop', cmd: 'PROPMASSE' },
        ],
        small: [
          {
            label: 'Coupe de section',
            icon: 'section',
            cmd: 'ANALYSECOUPE',
            tip: 'Coupe de visualisation ; le menu ▾ gère les plans de coupe enregistrés dans le dessin',
            menu: [
              { label: 'Coupe rapide', icon: 'section', cmd: 'ANALYSECOUPE' },
              { label: 'Nouveau plan de coupe', icon: 'section', cmd: 'PLANCOUPE' },
              { label: 'Gérer les plans de coupe', icon: 'section', cmd: 'PLANSCOUPE' },
              { label: 'Poser la coupe à plat (2D)', icon: 'section', cmd: 'COUPE2D' },
            ],
          },
          { label: 'Mesurer', icon: 'dist', cmd: 'DIST' },
          { label: 'Liste', icon: 'list', cmd: 'LISTE' },
        ],
      },
    ],
  },
  {
    id: 'output',
    label: 'Sortie',
    panels: [
      {
        title: 'Mise en plan',
        large: [
          { label: 'Mise en plan', icon: 'drawing-sheet', cmd: 'MISEENPLAN', tip: 'Vues 2D cotables depuis la 3D : face, dessus, côtés, iso, lignes cachées, axes, cadre et cartouche à l’échelle' },
          { label: 'Mettre à jour', icon: 'view-update', cmd: 'MAJVUES', tip: 'Régénère les vues après une modification du modèle 3D' },
          { label: 'PDF', icon: 'pdf', cmd: 'EXPORTPDF', tip: 'PDF vectoriel à l’échelle de la feuille (ou de l’étendue du dessin)' },
        ],
      },
      {
        title: 'Présentations',
        large: [
          { label: 'Présentation', icon: 'layout-page', cmd: 'MISEENPAGE', tip: 'Mise en page d’impression : feuille A4 à A0, cadre et cartouche, plusieurs vues du dessin chacune à son échelle (MISEENPAGE)' },
          { label: 'Mise en page', icon: 'layout-page', cmd: 'GESTMEP', tip: 'Gestionnaire de mise en page : présentations (créer, renommer, dupliquer, supprimer) et réglages d’impression (papier, orientation, zone, échelle, centrage, épaisseurs), enregistrés avec le dessin (GESTMEP)' },
          { label: 'Imprimer', icon: 'printer', cmd: 'IMPRIMERPRES', tip: 'Imprime ou exporte en PDF une présentation ou toutes (IMPRIMERPRES)' },
        ],
        small: [
          { label: 'Cartouche', icon: 'titleblock', cmd: 'CARTOUCHE', tip: 'Cartouche à champs (bloc modifiable) pour les présentations, valeurs par feuille' },
          { label: 'Indices', icon: 'revisions', cmd: 'INDICES', tip: 'Tableau des indices de révision au-dessus du cartouche : indice, date, modification, auteur ; le champ INDICE suit (INDICES)' },
          { label: 'Propriétés', icon: 'list', cmd: 'PROPSDESSIN', tip: 'Titre, projet, client, auteur, indice… qui remplissent le cartouche et les champs' },
          { label: 'Gabarits', icon: 'template', cmd: 'GABARITS', tip: 'Nouveau dessin à partir d’un gabarit ; ENREGGABARIT enregistre le dessin comme gabarit' },
          { label: 'Styles de tracé', icon: 'printer', cmd: 'STYLESTRACE', tip: 'Noir et blanc, gris, couleurs, ou vos styles : par calque, ne pas imprimer, tramé, noir, épaisseur' },
        ],
      },
      {
        title: 'Vues et nomenclature',
        small: [
          { label: 'Vue en coupe', icon: 'sectionview', cmd: 'VUECOUPE', tip: 'Tracez le trait de coupe sur une vue : coupe hachurée, régénérée par MAJVUES' },
          { label: 'Vue de détail', icon: 'detailview', cmd: 'VUEDETAIL', tip: 'Cercle sur une vue, agrandi (2 : 1, 5 : 1…)' },
          { label: 'Nomenclature', icon: 'bom', cmd: 'NOMENCLATURE', tip: 'Tableau des pièces : repère, quantité, désignation, matière' },
          { label: 'Bulle', icon: 'balloon', cmd: 'BULLE', tip: 'Numéro de repère d’une pièce, d’après la nomenclature' },
          { label: 'Rappel de trou', icon: 'holecallout', cmd: 'RAPPELTROU', tip: 'Désignation d’un perçage : « 4× M8 prof. 12 », lamage, fraisure' },
        ],
      },
      {
        title: 'Impression 3D',
        only: '3d',
        large: [
          { label: 'STL', icon: 'stl', cmd: 'EXPORTSTL', tip: 'Export STL pour l’impression 3D' },
          { label: '3MF', icon: '3mf', cmd: 'EXPORT3MF', tip: 'Export 3MF pour l’impression 3D (unités, couleurs, objets)' },
          { label: 'Vérifier', icon: 'print3d', cmd: 'VERIFSOLIDE', tip: 'Vérifie que les solides sont valides et étanches avant impression' },
          { label: 'Imprimabilité', icon: 'interfere', cmd: 'IMPRIMABILITE', tip: 'Chevauchements, parois trop fines et porte-à-faux colorés dans la vue' },
        ],
        small: [
          { label: 'Estimation', icon: 'massprop', cmd: 'ESTIMATION', tip: 'Temps d’impression, masse et coût de filament estimés (PLA, PETG, ABS…)' },
          { label: 'Découpe plateau', icon: 'slice', cmd: 'DECOUPEPLATEAU', tip: 'Découpe une pièce trop grande pour le plateau, avec trous et goupilles d’assemblage' },
          { label: 'Ajustement', icon: 'hole', cmd: 'AJUSTEMENT', tip: 'Ajustements normalisés H7/g6, H7/p6… : tolérances, jeu ou serrage' },
        ],
      },
      {
        title: 'BIM',
        only: '3d',
        large: [{ label: 'IFC', icon: 'ifc', cmd: 'EXPORTIFC', tip: 'Export IFC pour les logiciels BIM : murs, dalles, poteaux, poutres… avec calques, matériaux et dimensions (IMPORTER lit aussi les fichiers IFC)' }],
        small: [{ label: 'Classe IFC', icon: 'ifc', cmd: 'CLASSEIFC', tip: 'Choisit la classe IFC des solides : mur, dalle, poteau, porte… (sinon classement automatique)' }],
      },
      {
        title: 'Exporter',
        large: [
          { label: 'STEP', icon: 'step', cmd: 'EXPORTSTEP' },
          { label: 'DWG', icon: 'dwg', cmd: 'ENREGDWG', tip: 'Enregistre une copie du dessin au format DWG 2000, lisible par les logiciels de CAO courants' },
          { label: 'DXF', icon: 'dxf', cmd: 'EXPORTDXF' },
        ],
        small: [
          { label: 'SVG (vue de dessus)', icon: 'svg', cmd: 'EXPORTSVG' },
          { label: 'Image PNG', icon: 'png', cmd: 'CAPTURE' },
          { label: 'OBJ', icon: 'export3d', cmd: 'EXPORTOBJ', tip: 'Volumes en OBJ (rendu, modélisation)' },
          { label: 'glTF (.glb)', icon: 'export3d', cmd: 'EXPORTGLTF', tip: 'Volumes en glTF binaire avec couleurs : visionneuses web, réalité augmentée' },
        ],
      },
      {
        title: 'Partager',
        small: [
          { label: 'Paquet de transmission', icon: 'package', cmd: 'PAQUET', tip: 'ZIP avec le dessin, une copie DXF, le PDF des présentations, les images des fonds et un rapport' },
          { label: 'Comparer', icon: 'compare', cmd: 'COMPARER', tip: 'Compare à une autre version (.xcad, .dxf, .dwg) : ajouts sélectionnés, retraits en rouge' },
        ],
      },
      {
        title: 'Enregistrer',
        small: [
          { label: 'Enregistrer', icon: 'save', cmd: 'ENREG' },
          { label: 'Enregistrer sous', icon: 'saveas', cmd: 'ENREGSOUS' },
        ],
      },
    ],
  },
  {
    id: 'metier',
    label: 'Métier',
    module: 'metier',
    panels: [
      {
        title: 'Bâtiment',
        large: [
          { label: 'Mur', icon: 'mep-wall', cmd: 'MUR', tip: 'Murs par leur axe : épaisseur, hauteur, extérieur / intérieur / sur local non chauffé, composition et coefficient U (MUR)' },
          { label: 'Pièce', icon: 'mep-room', cmd: 'LOCAL', tip: 'Clic dans une pièce fermée par des murs : nom, usage, consigne, hauteur, plancher et plafond ; étiquette avec l’aire (LOCAL)' },
          { label: 'Lire le plan', icon: 'mep-check', cmd: 'DETECTERPLAN', tip: 'Plan d’architecte ouvert (DWG/DXF) : murs, portes, fenêtres et pièces reconnus, noms et aires lus sur le plan, résultat en couleur à vérifier (DETECTERPLAN)' },
        ],
        small: [
          { label: 'Porte', icon: 'mep-door', cmd: 'PORTE', tip: 'Porte dans un mur : largeur, hauteur, sens d’ouverture, U' },
          { label: 'Fenêtre', icon: 'mep-window', cmd: 'FENETRE', tip: 'Fenêtre dans un mur : largeur, hauteur, allège, U' },
          { label: 'Porte-fenêtre', icon: 'mep-frenchwindow', cmd: 'PORTEFENETRE', tip: 'Porte-fenêtre dans un mur' },
          { label: 'Parois', icon: 'mep-paroi', cmd: 'PAROI', tip: 'Compositions des parois (couches et isolants) → coefficient U, appliqué aux murs choisis' },
          { label: 'Guide', icon: 'help', cmd: 'PASAPAS', tip: 'Guide pas à pas : du plan DWG à l’implantation automatique, étape par étape, avec vérification dans le dessin (PASAPAS)' },
        ],
      },
      {
        title: 'Thermique',
        large: [{ label: 'Déperditions', icon: 'mep-heatloss', cmd: 'DEPERDITIONS', tip: 'Déperditions de base pièce par pièce (NF EN 12831) : transmission, renouvellement d’air, relance ; tableau et détail (DEPERDITIONS)' }],
        small: [{ label: 'Climat', icon: 'mep-climate', cmd: 'CLIMAT', tip: 'Département et altitude → température extérieure de base ; ponts thermiques, relance, ventilation double flux' }],
      },
      {
        title: 'Plomberie, chauffage',
        large: [{ label: 'Tuyau', icon: 'mep-pipe', cmd: 'TUYAU', tip: 'Tuyauterie 3D par réseau (EF, ECS, chauffage, EU, EV, EP, gaz) : matériau, diamètre, hauteur ; pente automatique des évacuations (TUYAU)' }],
        small: [
          { label: 'Pente', icon: 'mep-slope', cmd: 'PENTE', tip: 'Change la pente d’un tuyau d’évacuation (altitudes recalculées depuis son début)' },
          { label: 'Raccords', icon: 'mep-fittings', cmd: 'RACCORDS', tip: 'Coudes, tés, réductions, manchons et croix trouvés automatiquement aux angles et aux jonctions' },
        ],
      },
      {
        title: 'Ventilation',
        large: [{ label: 'Gaine', icon: 'mep-duct', cmd: 'GAINE', tip: 'Gaine de ventilation 3D ronde ou rectangulaire (soufflage, reprise, extraction, air neuf, rejet) ; coudes, tés, réductions et transitions trouvés tout seuls (GAINE)' }],
        small: [
          { label: 'Dimensionner', icon: 'mep-sizing', cmd: 'DIMENSIONNER', tip: 'Débits, vitesses, pertes de charge et diamètres conseillés des tuyaux et des gaines ; application en un clic (DIMENSIONNER)' },
          { label: 'Émetteurs', icon: 'mep-emitter', cmd: 'EMETTEURS', tip: 'Radiateurs ou plancher chauffant choisis d’après les déperditions de chaque pièce (EMETTEURS)' },
        ],
      },
      {
        title: 'Électricité',
        large: [
          {
            label: 'Appareil',
            icon: 'mep-socket',
            cmd: 'APPAREIL',
            tip: 'Prises, points lumineux, interrupteurs, tableau, chauffe-eau, radiateurs… avec circuit et puissance (APPAREIL)',
            menu: [
              { label: 'Prise de courant 16 A', icon: 'mep-socket', cmd: ['APPAREIL', 'P'] },
              { label: 'Prise spécialisée 20 A', icon: 'mep-socket', cmd: ['APPAREIL', 'S'] },
              { label: 'Sortie cuisson 32 A', icon: 'mep-socket', cmd: ['APPAREIL', 'C'] },
              { label: 'Point lumineux', icon: 'mep-light', cmd: ['APPAREIL', 'L'] },
              { label: 'Interrupteur', icon: 'mep-switch', cmd: ['APPAREIL', 'I'] },
              { label: 'Va-et-vient', icon: 'mep-switch', cmd: ['APPAREIL', 'V'] },
              { label: 'Tableau', icon: 'mep-panel', cmd: ['APPAREIL', 'T'] },
              { label: 'Radiateur électrique', icon: 'mep-heatloss', cmd: ['APPAREIL', 'R'] },
              { label: 'Chauffe-eau', icon: 'mep-climate', cmd: ['APPAREIL', 'E'] },
            ],
          },
          { label: 'Circuits', icon: 'mep-check', cmd: 'CIRCUITS', tip: 'Circuits du tableau selon la NF C 15-100 : sections, calibres, nombre de points, différentiels, chutes de tension, équipement des pièces (CIRCUITS)' },
        ],
        small: [
          { label: 'Affecter un circuit', icon: 'mep-circuit', cmd: 'CIRCUIT', tip: 'Range les appareils choisis sur un circuit (C1, C2…) ou automatiquement (option Auto)' },
          { label: 'Chemin de câbles', icon: 'mep-tray', cmd: 'CHEMINCABLE', tip: 'Chemin de câbles par son axe : largeur, hauteur de pose' },
          { label: 'Unifilaire', icon: 'mep-singleline', cmd: 'UNIFILAIRE', tip: 'Schéma unifilaire du tableau dessiné à partir des circuits' },
          { label: 'Implanter auto', icon: 'mep-socket', cmd: 'IMPLANTERAUTO', tip: 'Pose ce qui manque dans chaque pièce selon les règles d’implantation : prises, éclairage, commandes, RJ45, TV, DAAF, bouches VMC, entrées d’air, émetteurs (IMPLANTERAUTO)' },
          { label: 'Implantation', icon: 'mep-check', cmd: 'IMPLANTATION', tip: 'Équipements à poser dans chaque pièce (prises, éclairage, RJ45, TV, DAAF, bouches VMC, entrées d’air, émetteurs) avec hauteurs et emplacements, et contrôle du plan équipé (IMPLANTATION)' },
        ],
      },
      {
        title: 'Bibliothèques',
        large: [{ label: 'Bibliothèques', icon: 'mep-library', cmd: 'BIBLIO', tip: 'Palette des bibliothèques : symboles électricité et CVC, vos onglets, variantes, favoris, pose libre avec accrochages, hauteur Z, Tab = 90° (BIBLIO)' }],
        small: [
          { label: 'Ajouter une bibliothèque', icon: 'import', cmd: 'BIBLIOIMPORT', tip: 'Lit les blocs d’un DWG/DXF (ou un fichier .xlib), les classe par métier et par type, et garde la bibliothèque sur cet ordinateur' },
          { label: 'Exporter', icon: 'export', cmd: 'BIBLIOEXPORT', tip: 'Enregistre une bibliothèque, ou toutes, avec leurs favoris en fichier .xlib (copie de sécurité, autre poste)' },
          { label: 'Restaurer', icon: 'import', cmd: 'BIBLIORESTAURER', tip: 'Remet en place une bibliothèque supprimée ou remplacée : une sauvegarde datée est faite à chaque fois' },
        ],
      },
      {
        title: 'Maquette et métrés',
        large: [
          { label: 'Maquette 3D', icon: 'mep-model3d', cmd: 'MAQUETTE3D', tip: 'Volumes 3D des murs (avec leurs ouvertures), des tuyaux et des chemins de câbles, régénérés à la demande (MAQUETTE3D)' },
          { label: 'Métré', icon: 'mep-takeoff', cmd: 'METRES', tip: 'Quantitatif : murs, surfaces des pièces, longueurs de tuyaux par réseau et diamètre, raccords, appareils ; tableau ou CSV' },
        ],
        small: [
          { label: 'Propriétés métier', icon: 'mep-props', cmd: 'PROPMETIER', tip: 'Modifie les données métier de l’objet choisi (épaisseur, U, consigne, diamètre, circuit…)' },
          { label: 'Conflits', icon: 'mep-clash', cmd: 'CONFLITS', tip: 'Réseaux trop proches, dans un mur ou contre une poutre ; réservations aux traversées de murs (CONFLITS)' },
          { label: 'Devis (DQE)', icon: 'mep-dqe', cmd: 'DQE', tip: 'Devis quantitatif estimatif à partir du métré : prix unitaires, TVA, classeur tableur .xlsx (DQE)' },
        ],
      },
      {
        title: 'Livrables',
        large: [{ label: 'Note de calcul', icon: 'mep-note', cmd: 'NOTECALCUL', tip: 'Note de calcul PDF : hypothèses, déperditions, émetteurs, réseaux, électricité, conflits, schémas, métré (NOTECALCUL)' }],
        small: [
          { label: 'Schéma de principe', icon: 'mep-diagram', cmd: 'SCHEMAPRINCIPE', tip: 'Schéma de principe du chauffage ou de la ventilation dessiné dans le plan (SCHEMAPRINCIPE)' },
          { label: 'Unifilaire', icon: 'mep-singleline', cmd: 'UNIFILAIRE', tip: 'Schéma unifilaire du tableau électrique' },
        ],
      },
    ],
  },
];

function runBtn(app: AppHost, b: { cmd?: string | string[]; action?: (app: AppHost) => void }): void {
  if (b.action) b.action(app);
  else if (Array.isArray(b.cmd)) app.runSequence(b.cmd);
  else if (b.cmd) app.run(b.cmd);
}

function tipOf(app: AppHost, b: Btn): string {
  const name = Array.isArray(b.cmd) ? b.cmd[0] : b.cmd;
  const def = name ? app.registry.resolve(name)?.def : undefined;
  const parts = [b.label];
  if (def) parts.push(`${def.localName}${def.aliases?.length ? ` (${def.aliases.slice(0, 2).join(', ')})` : ''}`);
  const desc = b.tip ?? def?.description;
  return desc ? `${parts.join(' — ')}\n${desc}` : parts.join(' — ');
}

function useNavActive(): (b: Btn) => boolean {
  const it = useInteraction();
  return (b) => (b.label === 'Orbite' ? it?.navMode === 'orbit' : b.label === 'Panoramique' ? it?.navMode === 'pan' : false);
}

/** Menu flottant ancré sous un élément (hors du ruban, qui masque ce qui dépasse). */
function Flyout({ anchor, onClose, children, className = 'rb-drop' }: { anchor: HTMLElement | null; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const w = ref.current?.offsetWidth ?? 220;
    setPos({ left: Math.max(4, Math.min(r.left, window.innerWidth - w - 4)), top: r.bottom + 2 });
  }, [anchor]);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      const t = e.target as Element;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      // menu ▾ ouvert depuis un groupe replié : le groupe reste ouvert
      if (className === 'rb-flyout' && t.closest?.('.rb-drop')) return;
      onClose();
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('mousedown', h);
      window.removeEventListener('keydown', k);
    };
  }, [onClose, anchor, className]);
  return createPortal(
    <div className={className} ref={ref} style={{ position: 'fixed', left: pos?.left ?? -9999, top: pos?.top ?? 0 }}>
      {children}
    </div>,
    document.body,
  );
}

type MenuEntry = { label: string; icon: string; cmd?: string | string[]; action?: (app: AppHost) => void; sub?: boolean };

function DropMenu({ items, anchor, onClose }: { items: MenuEntry[]; anchor: HTMLElement | null; onClose: () => void }) {
  const app = useApp();
  return (
    <Flyout anchor={anchor} onClose={onClose}>
      {items.map((m, i) => (
        <button
          key={`${m.label}-${i}`}
          className={m.sub ? 'sub' : ''}
          onClick={() => {
            onClose();
            runBtn(app, m);
          }}
        >
          <Icon name={m.icon} size={20} />
          {m.label}
        </button>
      ))}
    </Flyout>
  );
}

function BigButton({ b }: { b: Btn }) {
  const app = useApp();
  const it = useInteraction();
  const nav = useNavActive();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = b.active?.(app) || nav(b);
  const onClick = () => {
    if (b.label === 'Orbite' && it) return it.setNavMode(it.navMode === 'orbit' ? null : 'orbit');
    if (b.label === 'Panoramique' && it) return it.setNavMode(it.navMode === 'pan' ? null : 'pan');
    runBtn(app, b);
  };
  return (
    <div className={`rb-big ${active ? 'active' : ''}`} ref={ref}>
      <button className="rb-big-main" title={tipOf(app, b)} onClick={onClick} onContextMenu={(e) => buttonMenu(app, b, e)}>
        <Icon name={b.icon} size={32} />
        <span>{b.label}</span>
      </button>
      {b.menu && (
        <>
          <button className="rb-big-arrow" onClick={() => setOpen(!open)} aria-label="Variantes">
            <Icon name="chevron" size={12} />
          </button>
          {open && <DropMenu items={b.menu} anchor={ref.current} onClose={() => setOpen(false)} />}
        </>
      )}
    </div>
  );
}

function SmallButton({ b, iconOnly }: { b: Btn; iconOnly?: boolean }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = b.active?.(app);
  const main = (
    <button className={`rb-small ${iconOnly ? 'compact' : ''} ${active ? 'active' : ''}`} title={tipOf(app, b)} onClick={() => runBtn(app, b)} onContextMenu={(e) => buttonMenu(app, b, e)}>
      <Icon name={b.icon} size={iconOnly ? 20 : 18} />
      {!iconOnly && <span>{b.label}</span>}
    </button>
  );
  if (!b.menu) return main;
  return (
    <div className={`rb-split ${active ? 'active' : ''}`} ref={ref}>
      {main}
      <button className="rb-split-arrow" onClick={() => setOpen(!open)} aria-label="Variantes" title="Variantes">
        <Icon name="chevron" size={10} />
      </button>
      {open && <DropMenu items={b.menu} anchor={ref.current} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Commandes d'un bouton pour un menu (le bouton puis ses variantes). */
const entriesOf = (b: Btn): MenuEntry[] => [b, ...(b.menu ?? []).filter((m) => m.label !== b.label).map((m) => ({ ...m, sub: true }))];

interface DragInfo {
  /** Titre du groupe en cours de glissement (null : rien). */
  dragging: string | null;
  start: (title: string) => void;
  drop: (title: string, after: boolean) => void;
  end: () => void;
  menu: (title: string, e: React.MouseEvent) => void;
}

function PanelBody({ p, workspace, plan }: { p: Panel; workspace: Workspace; plan: PanelPlan }) {
  const keep = (b: Btn) => !b.only || b.only === workspace;
  const small = (p.small ?? []).filter(keep);
  const per = p.compact ? 2 : 3;
  const shown = small.slice(0, plan.cols * per);
  const cols: Btn[][] = [];
  for (let i = 0; i < shown.length; i += per) cols.push(shown.slice(i, i + per));
  return (
    <div className="rb-panel-body">
      {p.large?.filter(keep).map((b) => <BigButton key={b.label} b={b} />)}
      {p.items?.map((it, i) => ('custom' in it ? <div key={i}>{it.custom()}</div> : <BigButton key={it.label} b={it} />))}
      {cols.map((c, i) => (
        <div className={`rb-col ${p.compact ? 'grid' : ''}`} key={i}>
          {c.map((b) => (
            <SmallButton key={b.label} b={b} iconOnly={plan.iconOnly} />
          ))}
        </div>
      ))}
    </div>
  );
}

function PanelView({ p, workspace, plan, drag }: { p: Panel; workspace: Workspace; plan: PanelPlan; drag: DragInfo }) {
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState<'before' | 'after' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const keep = (b: Btn) => !b.only || b.only === workspace;
  const small = (p.small ?? []).filter(keep);
  const hidden = small.slice(plan.cols * (p.compact ? 2 : 3));
  const dnd = {
    onDragOver: (e: React.DragEvent) => {
      if (!drag.dragging || drag.dragging === p.title) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const r = ref.current!.getBoundingClientRect();
      setOver(e.clientX > r.left + r.width / 2 ? 'after' : 'before');
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!ref.current?.contains(e.relatedTarget as Node)) setOver(null);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const r = ref.current!.getBoundingClientRect();
      setOver(null);
      drag.drop(p.title, e.clientX > r.left + r.width / 2);
    },
  };
  const handle = {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', p.title);
      drag.start(p.title);
    },
    onDragEnd: () => drag.end(),
    onContextMenu: (e: React.MouseEvent) => drag.menu(p.title, e),
  };
  const cls = `rb-panel ${plan.collapsed ? 'collapsed' : ''} ${drag.dragging === p.title ? 'dragging' : ''} ${over ? `drop-${over}` : ''}`;
  if (plan.collapsed) {
    const icon = p.large?.find(keep)?.icon ?? small[0]?.icon ?? 'cmd-generic';
    return (
      <div className={cls} ref={ref} {...dnd}>
        <div className="rb-panel-body">
          <div className="rb-big" ref={titleRef}>
            <button className="rb-big-main" title={`${p.title} (glisser pour déplacer le groupe)`} onClick={() => setOpen(!open)} {...handle}>
              <Icon name={icon} size={32} />
              <span>{p.title}</span>
            </button>
            <button className="rb-big-arrow" onClick={() => setOpen(!open)} aria-label="Ouvrir le groupe">
              <Icon name="chevron" size={12} />
            </button>
          </div>
        </div>
        <div className="rb-panel-title">{p.title}</div>
        {open && (
          <Flyout anchor={titleRef.current} onClose={() => setOpen(false)} className="rb-flyout">
            <div className="rb-panel" onClick={(e) => (e.target as Element).closest('.rb-small, .rb-big-main, .rb-drop button') && setOpen(false)}>
              <PanelBody p={p} workspace={workspace} plan={{ cols: Math.ceil(small.length / (p.compact ? 2 : 3)), iconOnly: !!p.compact, collapsed: false }} />
              <div className="rb-panel-title">{p.title}</div>
            </div>
          </Flyout>
        )}
      </div>
    );
  }
  return (
    <div className={cls} ref={ref} {...dnd}>
      <PanelBody p={p} workspace={workspace} plan={plan} />
      <div className={`rb-panel-title ${hidden.length ? 'more' : ''}`} ref={titleRef} title="Glisser pour déplacer le groupe — clic droit : ordre des groupes" {...handle} onClick={() => hidden.length && setOpen(!open)}>
        <span>{p.title}</span>
        {hidden.length > 0 && <Icon name="caret-down" size={10} />}
      </div>
      {open && hidden.length > 0 && <DropMenu items={hidden.flatMap(entriesOf)} anchor={titleRef.current} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Commandes présentes dans le ruban : libellé, icône, onglet (pour « Mon onglet »). */
export interface RibbonCommand {
  cmd: string;
  label: string;
  icon: string;
  tab: string;
}

let catalog: RibbonCommand[] | null = null;
export function ribbonCommands(): RibbonCommand[] {
  if (catalog) return catalog;
  const seen = new Map<string, RibbonCommand>();
  for (const t of TABS)
    for (const p of t.panels)
      for (const b of [...(p.large ?? []), ...(p.small ?? []), ...(p.items ?? []).filter((i): i is Btn => !('custom' in i))]) {
        const list = [b, ...(b.menu ?? [])];
        for (const x of list) {
          if (!x.cmd) continue;
          const cmd = Array.isArray(x.cmd) ? x.cmd.join(' ') : x.cmd;
          if (!seen.has(cmd)) seen.set(cmd, { cmd, label: x === b || !b.menu ? x.label : `${b.label} : ${x.label}`, icon: x.icon, tab: t.label });
        }
      }
  catalog = [...seen.values()];
  return catalog;
}

/** Bouton de « Mon onglet » pour une commande (icône du ruban si elle y figure). */
function customBtn(app: AppHost, cmd: string): Btn {
  const meta = ribbonCommands().find((c) => c.cmd === cmd);
  const def = app.registry.resolve(cmd.split(/\s+/)[0]!)?.def;
  const label = meta?.label ?? (def ? def.localName.charAt(0) + def.localName.slice(1).toLowerCase() : cmd);
  return { label, icon: meta?.icon ?? 'cmd-generic', cmd: cmd.includes(' ') ? cmd.split(/\s+/) : cmd, tip: def?.description };
}

/** Menu du clic droit sur un bouton : ajouter / retirer de « Mon onglet », personnaliser. */
function buttonMenu(app: AppHost, b: Btn, e: React.MouseEvent): void {
  if (!b.cmd) return;
  e.preventDefault();
  const cmd = Array.isArray(b.cmd) ? b.cmd.join(' ') : b.cmd;
  const tab = app.settings.customTab;
  const has = tab.items.includes(cmd);
  app.ui.contextMenu(e.clientX, e.clientY, [
    {
      label: has ? `Retirer de « ${tab.label} »` : `Ajouter à « ${tab.label} »`,
      icon: 'tab-custom',
      action: () => app.set('customTab', { ...tab, items: has ? tab.items.filter((c) => c !== cmd) : [...tab.items, cmd] }),
    },
    { label: 'Personnaliser le ruban et les raccourcis…', icon: 'customize', action: () => app.ui.customize() },
  ]);
}

export function Ribbon() {
  const app = useHost(['settings', 'doc', 'constraints']);
  const workspace = app.settings.workspace;
  const custom = app.settings.customTab;
  const customTab: Tab | null = custom.items.length
    ? { id: 'custom', label: custom.label || 'Mon onglet', panels: [{ title: custom.label || 'Mon onglet', large: custom.items.map((c) => customBtn(app, c)) }] }
    : null;
  const tabs = [...TABS, ...(customTab ? [customTab] : [])].filter((t) => (!t.only || t.only === workspace) && (!t.module || !!app.settings.metier));
  const [tab, setTab] = useState(() => {
    try {
      return localStorage.getItem('sebcad.tab') ?? 'home';
    } catch {
      return 'home';
    }
  });
  const [collapsed, setCollapsed] = useState(false);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0]!;
  const select = (id: string) => {
    if (id === tab) setCollapsed(!collapsed);
    else setCollapsed(false);
    setTab(id);
    try {
      localStorage.setItem('sebcad.tab', id);
    } catch {
      /* ignoré */
    }
  };

  // --- ordre des groupes (glisser-déposer, mémorisé par onglet) ---
  const orders = app.settings.ribbonOrder ?? {};
  const panels = orderPanels(
    current.panels.filter((p) => !p.only || p.only === workspace),
    orders[current.id],
  );
  const titles = panels.map((p) => p.title);
  const setOrder = (next: string[] | null) => {
    const o = { ...orders };
    if (next) o[current.id] = next;
    else delete o[current.id];
    app.set('ribbonOrder', o);
  };
  const [dragging, setDragging] = useState<string | null>(null);
  const drag: DragInfo = {
    dragging,
    start: (t) => setDragging(t),
    end: () => setDragging(null),
    drop: (t, after) => {
      if (dragging) setOrder(movePanel(titles, dragging, t, after));
      setDragging(null);
    },
    menu: (t, e) => {
      e.preventDefault();
      const k = titles.indexOf(t);
      const move = (to: number) => {
        const next = titles.filter((x) => x !== t);
        next.splice(to, 0, t);
        setOrder(next);
      };
      app.ui.contextMenu(e.clientX, e.clientY, [
        { label: 'Déplacer le groupe à gauche', icon: 'arrow-left', disabled: k <= 0, action: () => move(k - 1) },
        { label: 'Déplacer le groupe à droite', icon: 'arrow-right', disabled: k >= titles.length - 1, action: () => move(k + 1) },
        { label: 'Placer en premier', icon: 'arrow-left', disabled: k <= 0, action: () => move(0) },
        { label: 'Placer en dernier', icon: 'arrow-right', disabled: k >= titles.length - 1, action: () => move(titles.length - 1) },
        { label: `Rétablir l’ordre de l’onglet « ${current.label} »`, icon: 'undo', disabled: !orders[current.id], action: () => setOrder(null) },
      ]);
    },
  };

  // --- mise en page adaptative : on réduit les groupes jusqu'à ce que tout tienne ---
  const shapes: PanelShape[] = panels.map((p) => {
    const keep = (b: Btn) => !b.only || b.only === workspace;
    return { fixed: (p.large ?? []).filter(keep).length + (p.items?.length ?? 0), small: (p.small ?? []).filter(keep).length, per: p.compact ? 2 : 3, max: p.max, compact: p.compact };
  });
  const sig = `${current.id}|${workspace}|${titles.join('/')}|${collapsed}`;
  const [fit, setFit] = useState({ sig, level: 0 });
  const level = fit.sig === sig ? fit.level : 0;
  const plans = planAt(shapes, level);
  const top = maxLevel(shapes);
  const rowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (el && el.scrollWidth > el.clientWidth + 1 && level < top) setFit({ sig, level: level + 1 });
  });
  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === w) return;
      w = el.clientWidth;
      // on repart de la mise en page complète ; l'effet ci-dessus réduit avant l'affichage
      flushSync(() => setFit((f) => ({ sig: f.sig, level: 0 })));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsed]);

  return (
    <div className="ribbon">
      <div className="rb-tabs">
        {tabs.map((t) => (
          <button key={t.id} className={t.id === current.id ? 'on' : ''} onClick={() => select(t.id)}>
            {t.label}
          </button>
        ))}
        <CurrentLayerBar />
      </div>
      {!collapsed && (
        <div className="rb-panels" ref={rowRef}>
          {panels.map((p, i) => (
            <PanelView key={p.title} p={p} workspace={workspace} plan={plans[i]!} drag={drag} />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Contrôles intégrés au ruban
// ---------------------------------------------------------------------------

/** Calque courant (ou celui des objets sélectionnés), toujours visible à droite des onglets du ruban. */
function CurrentLayerBar() {
  const app = useHost(['doc', 'selection']);
  const n = app.selection.size;
  return (
    <div className="rb-layer">
      <span className="rb-layer-label" title={n ? `Calque courant : ${app.doc.currentLayer}` : undefined}>
        {n ? `Calque de la sélection (${n})` : 'Calque courant'}
      </span>
      <LayerCombo bar />
    </div>
  );
}

function LayerCombo({ bar = false }: { bar?: boolean }) {
  const app = useHost(['doc', 'selection']);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const tip = useLayerTip(app);
  useEffect(() => {
    if (!open) tip.hide();
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  const doc = app.doc;
  const sel = app.selection.list().map((h) => doc.get(h)).filter((e) => !!e);
  const shownName = sel.length ? (sel.every((e) => e!.layer === sel[0]!.layer) ? sel[0]!.layer : '*VARIE*') : doc.currentLayer;
  const shown = doc.layer(shownName);
  const choose = (name: string) => {
    setOpen(false);
    try {
      if (sel.length) doc.transaction('Changer de calque', () => sel.forEach((e) => doc.replaceEntity(e!.handle, { layer: name })));
      else doc.setCurrentLayer(name);
    } catch (e) {
      app.ui.toast((e as Error).message, 'error');
    }
  };
  const toggle = (name: string, key: 'visible' | 'frozen' | 'locked') => {
    try {
      const l = doc.layer(name)!;
      doc.updateLayer(name, { [key]: !l[key] });
    } catch (e) {
      app.ui.toast((e as Error).message, 'error');
    }
  };
  const row = (name: string, inList: boolean) => {
    const l = doc.layer(name);
    return (
      <div className="lc-row" key={name}>
        {l && (
          <>
            <span className="lc-ico" onMouseDown={(e) => e.stopPropagation()} onClick={() => inList && toggle(name, 'visible')} title="Activé / désactivé">
              <Icon name={l.visible ? 'bulb' : 'bulb-off'} size={14} />
            </span>
            <span className="lc-ico" onClick={() => inList && toggle(name, 'frozen')} title="Libéré / gelé">
              <Icon name={l.frozen ? 'snow' : 'sun'} size={14} />
            </span>
            <span className="lc-ico" onClick={() => inList && toggle(name, 'locked')} title="Déverrouillé / verrouillé">
              <Icon name={l.locked ? 'lock-closed' : 'lock-open'} size={14} />
            </span>
            <span className="swatch" style={{ background: l.color }} />
          </>
        )}
        <span className="lc-name" onClick={() => inList && choose(name)}>
          {name}
        </span>
      </div>
    );
  };
  return (
    <div className={`layer-combo ${bar ? 'bar' : ''}`} ref={ref}>
      <div className="lc-current" onClick={() => setOpen(!open)} title={sel.length ? 'Calque des objets sélectionnés (choisir pour les déplacer)' : 'Calque courant'}>
        {shown ? row(shown.name, false) : <span className="lc-name">{shownName}</span>}
        <Icon name="chevron" size={12} />
      </div>
      {open && (
        <div className="lc-list">
          {tip.bubble}
          {sel.length > 0 && <div className="lc-hint">Choisir un calque y déplace la sélection</div>}
          {doc.layers.map((l) => (
            <div key={l.name} {...tip.handlers(l.name)} className={l.name === doc.currentLayer ? 'lc-cur' : undefined}>
              {row(l.name, true)}
            </div>
          ))}
          {sel.length > 0 && shown && shown.name !== doc.currentLayer && (
            <div
              className="lc-make"
              onClick={() => {
                setOpen(false);
                doc.setCurrentLayer(shown.name);
              }}
            >
              Rendre « {shown.name} » courant
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NumField({ label, value, onChange, step = 0.1, min }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = Number(text.replace(',', '.'));
    if (Number.isFinite(v) && (min === undefined || v >= min)) onChange(v);
    else setText(String(value));
  };
  return (
    <label className="rb-field">
      <span>{label}</span>
      <input type="number" step={step} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget.blur(), commit())} />
    </label>
  );
}

function HatchSettings() {
  const app = useHost(['doc']);
  const sv = app.sysvars;
  const set = (patch: Partial<typeof sv>) => {
    Object.assign(sv, patch);
    app.doc.changed();
  };
  return (
    <div className="rb-form">
      <label className="rb-field">
        <span>Motif</span>
        <select value={sv.HPNAME} onChange={(e) => set({ HPNAME: e.target.value as HatchPattern })}>
          <option value="SOLID">Plein</option>
          <option value="ANSI31">ANSI31 (45°)</option>
          <option value="ANSI37">ANSI37 (quadrillage 45°)</option>
          <option value="NET">Grille</option>
          <option value="GRADIENT">Dégradé</option>
          {CUSTOM_HATCHES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <NumField label="Échelle" value={sv.HPSCALE} min={0.0001} onChange={(v) => set({ HPSCALE: v })} />
      <NumField label="Angle (°)" value={sv.HPANG} step={15} onChange={(v) => set({ HPANG: v })} />
    </div>
  );
}

function DimSettings() {
  const app = useHost(['doc']);
  const sv = app.sysvars;
  const set = (patch: Partial<typeof sv>) => {
    Object.assign(sv, patch);
    app.doc.changed();
    app.viewport?.rebuild();
  };
  return (
    <div className="rb-form">
      <NumField label="Hauteur du texte" value={sv.DIMTXT} min={0.01} onChange={(v) => set({ DIMTXT: v })} />
      <NumField label="Taille des flèches" value={sv.DIMASZ} min={0} step={0.5} onChange={(v) => set({ DIMASZ: v })} />
      <label className="rb-field">
        <span>Style</span>
        <select
          value={app.doc.currentDimStyle}
          onChange={(ev) => {
            app.doc.currentDimStyle = ev.target.value;
            app.doc.changed();
          }}
        >
          {Object.keys(app.doc.dimStyles).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <button className="rb-small" title="Créer ou modifier un style : flèches, unités, préfixe/suffixe, tolérances" onClick={() => app.run('STYLECOTE')}>
        <Icon name="dimstyle" /> <span>Gérer les styles…</span>
      </button>
    </div>
  );
}

function DofStatus() {
  const app = useHost(['constraints', 'doc']);
  const s = app.constraintStatus;
  const n = app.doc.constraints.length;
  return (
    <div className="rb-info dof">
      <div>{n} contrainte(s)</div>
      <div className={s.ok ? 'ok' : 'bad'}>{n ? (s.ok ? `${s.dof} degré(s) de liberté` : 'Conflit / non résolu') : '—'}</div>
    </div>
  );
}
