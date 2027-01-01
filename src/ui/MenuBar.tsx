/**
 * Barre de menus déroulants classique, au-dessus du ruban : Fichier, Édition, Vue, Insertion,
 * Format, Outils, Dessin, Cotation, Modifier, Fenêtre, Aide. Chaque entrée lance une commande
 * existante (avec ses premières réponses au besoin) ou une action de l'interface ; le ruban reste
 * disponible. Masquable par Vue › Barre de menus, à réafficher par l'onglet Vue du ruban
 * (Interface › Barre de menus) ; réglage mémorisé.
 *
 * Une fois un menu ouvert, survoler un autre titre l'ouvre à sa place ; Échap ou un clic ailleurs
 * le ferme.
 */
import { useRef, useState } from 'react';
import type { AppHost, MenuItem } from '../app/AppHost';
import type { StandardView } from '../render/CadViewport';
import { useHost } from './context';
import { reorderSelection } from '../app/commands/select';
import { ContextMenu } from './Dialogs';

/** Entrée d'un menu : commande (texte ou suite de réponses), action, sous-menu ou séparateur. */
export interface MenuEntry {
  label: string;
  cmd?: string | string[];
  action?: (app: AppHost) => void;
  shortcut?: string;
  icon?: string;
  checked?: (app: AppHost) => boolean;
  /** Seulement dans l'espace 3D. */
  only3d?: boolean;
  children?: MenuEntry[];
}

/** `module` : menu d'un module optionnel, affiché seulement quand il est activé (OPTIONS). */
export type MenuDef = { label: string; items: (MenuEntry | '-')[]; module?: 'metier' };

const view = (v: StandardView) => (app: AppHost) => app.viewport?.setView(v);
const style = (s: AppHost['settings']['visualStyle'], label: string): MenuEntry => ({ label, action: (app) => app.set('visualStyle', s), checked: (app) => app.settings.visualStyle === s, only3d: true });

export const MENUS: MenuDef[] = [
  {
    label: 'Fichier',
    items: [
      { label: 'Nouveau', cmd: 'NOUVEAU', shortcut: 'Ctrl+N', icon: 'new' },
      { label: 'Nouveau depuis un gabarit…', cmd: 'GABARITS', icon: 'template' },
      { label: 'Ouvrir…', cmd: 'OUVRIR', shortcut: 'Ctrl+O', icon: 'open' },
      { label: 'Fermer', cmd: 'FERMER' },
      { label: 'Fermer tout', cmd: 'FERMERTOUT' },
      '-',
      {
        label: 'Projet partagé',
        icon: 'project',
        children: [
          { label: 'Barre Projet', cmd: 'PROJET', checked: (app) => !!app.settings.projectBar },
          { label: 'Nouveau projet…', cmd: 'PROJETNOUVEAU', icon: 'project' },
          { label: 'Ouvrir un projet…', cmd: 'PROJETOUVRIR', icon: 'open' },
          { label: 'Ouvrir un plan du projet…', cmd: 'PROJETPLAN' },
          { label: 'Fermer le projet', cmd: 'PROJETFERMER' },
          { label: 'Sauvegarder le projet (un fichier)…', cmd: 'PROJETSAUVER', icon: 'project-save' },
          { label: 'Restaurer une sauvegarde…', cmd: 'PROJETRESTAURER' },
          { label: 'Sortir le projet…', cmd: 'PROJETSORTIR' },
          { label: 'Rentrer le projet…', cmd: 'PROJETRENTRER' },
          { label: 'Attacher un plan du projet (fond de plan lié)…', cmd: 'PROJETFDP', icon: 'xref-attach' },
          { label: 'Mettre à jour les fonds de plan liés', cmd: 'PROJETMAJFDP' },
          { label: 'Verrous et personnes connectées', cmd: 'PROJETINFO' },
          { label: 'Options des projets…', cmd: 'PROJETOPTIONS' },
        ],
      },
      '-',
      { label: 'Enregistrer', cmd: 'ENREG', shortcut: 'Ctrl+S', icon: 'save' },
      { label: 'Enregistrer sous…', cmd: 'ENREGSOUS', shortcut: 'Ctrl+Maj+S', icon: 'saveas' },
      { label: 'Enregistrer tout', cmd: 'ENREGTOUT' },
      { label: 'Enregistrer une copie DWG…', cmd: 'ENREGDWG', icon: 'dwg' },
      { label: 'Enregistrer comme gabarit…', cmd: 'ENREGGABARIT' },
      { label: 'Propriétés du dessin…', cmd: 'PROPSDESSIN' },
      '-',
      { label: 'Importer (DWG, DXF, STEP, IGES, STL, 3MF, OBJ, IFC)…', cmd: 'IMPORTER', icon: 'import' },
      { label: 'Importer un plan PDF vectoriel…', cmd: 'IMPORTERPDF', icon: 'import' },
      { label: 'Attacher un fond de plan…', cmd: 'ATTACHER', icon: 'xref-attach' },
      {
        label: 'Exporter',
        children: [
          { label: 'STL (impression 3D)…', cmd: 'EXPORTSTL', icon: 'stl' },
          { label: '3MF (impression 3D)…', cmd: 'EXPORT3MF', icon: '3mf' },
          { label: 'STEP…', cmd: 'EXPORTSTEP' },
          { label: 'IFC (BIM)…', cmd: 'EXPORTIFC' },
          { label: 'DWG 2000…', cmd: 'ENREGDWG' },
          { label: 'DXF 2000…', cmd: 'EXPORTDXF' },
          { label: 'DXF R12 (ancien format)…', cmd: 'EXPORTDXFR12' },
          { label: 'SVG…', cmd: 'EXPORTSVG' },
          { label: 'OBJ…', cmd: 'EXPORTOBJ' },
          { label: 'glTF (.glb)…', cmd: 'EXPORTGLTF' },
          { label: 'Image PNG de la vue…', cmd: 'CAPTURE' },
        ],
      },
      { label: 'Paquet de transmission…', cmd: 'PAQUET' },
      { label: 'Comparer avec une autre version…', cmd: 'COMPARER' },
      { label: 'Nouvelle présentation (mise en page)…', cmd: 'MISEENPAGE', icon: 'layout-page' },
      { label: 'Gestionnaire de mise en page…', cmd: 'GESTMEP', icon: 'layout-page' },
      { label: 'Cartouche des présentations…', cmd: 'CARTOUCHE', icon: 'titleblock' },
      { label: 'Indices de révision…', cmd: 'INDICES', icon: 'revisions' },
      { label: 'Styles de tracé…', cmd: 'STYLESTRACE' },
      { label: 'Imprimer les présentations…', cmd: 'IMPRIMERPRES', icon: 'printer' },
      { label: 'Imprimer / PDF…', cmd: 'EXPORTPDF' },
      { label: 'Mise en plan', cmd: 'MISEENPLAN', only3d: true },
      '-',
      { label: 'Récupération des dessins', cmd: 'RECUPDESSIN' },
      { label: 'Sauvegarde automatique…', cmd: 'TEMPSSAUV' },
      { label: 'Purger', cmd: 'PURGER' },
    ],
  },
  {
    label: 'Édition',
    items: [
      { label: 'Annuler', cmd: 'ANNULER', shortcut: 'Ctrl+Z', icon: 'undo' },
      { label: 'Rétablir', cmd: 'RETABLIR', shortcut: 'Ctrl+Y', icon: 'redo' },
      '-',
      { label: 'Couper', cmd: 'COUPERPP', shortcut: 'Ctrl+X' },
      { label: 'Copier', cmd: 'COPIERPP', shortcut: 'Ctrl+C' },
      { label: 'Copier avec point de base', cmd: 'COPIERBASE' },
      { label: 'Coller', cmd: 'COLLERPP', shortcut: 'Ctrl+V' },
      { label: 'Coller aux coordonnées d’origine', cmd: 'COLLERORIG' },
      '-',
      { label: 'Effacer', cmd: 'EFFACER', shortcut: 'Suppr' },
      { label: 'Tout sélectionner', cmd: 'TOUTSEL', shortcut: 'Ctrl+A' },
      { label: 'Sélection rapide…', cmd: 'SELECTRAPIDE' },
      { label: 'Sélectionner les semblables', cmd: 'SELECTSIMILAIRE' },
      { label: 'Rechercher et remplacer…', cmd: 'RECHERCHER' },
    ],
  },
  {
    label: 'Vue',
    items: [
      { label: 'Régénérer', cmd: 'REGEN' },
      {
        label: 'Zoom',
        children: [
          { label: 'Étendu', action: (app) => app.viewport?.zoomExtents(), icon: 'zoom-ext' },
          { label: 'Fenêtre', cmd: ['ZOOM', 'F'], icon: 'zoom-win' },
          { label: 'Avant', action: (app) => app.viewport?.zoomFactor(1.6), icon: 'zoom-in' },
          { label: 'Arrière', action: (app) => app.viewport?.zoomFactor(1 / 1.6), icon: 'zoom-out' },
        ],
      },
      { label: 'Panoramique', cmd: 'PAN', icon: 'pan' },
      {
        label: 'Vues 3D',
        only3d: true,
        children: [
          { label: 'Dessus', action: view('TOP') },
          { label: 'Dessous', action: view('BOTTOM') },
          { label: 'Face', action: view('FRONT') },
          { label: 'Arrière', action: view('BACK') },
          { label: 'Gauche', action: view('LEFT') },
          { label: 'Droite', action: view('RIGHT') },
          { label: 'Isométrique SO', action: view('SWISO') },
          { label: 'Isométrique SE', action: view('SEISO') },
          { label: 'Isométrique NE', action: view('NEISO') },
          { label: 'Isométrique NO', action: view('NWISO') },
        ],
      },
      { label: 'Vues nommées…', cmd: 'VUESNOMMEES' },
      {
        label: 'Projection',
        only3d: true,
        children: [
          { label: 'Perspective', action: (app) => app.set('projection', 'perspective'), checked: (app) => app.settings.projection === 'perspective' },
          { label: 'Parallèle', action: (app) => app.set('projection', 'orthographic'), checked: (app) => app.settings.projection === 'orthographic' },
        ],
      },
      {
        label: 'Styles visuels',
        only3d: true,
        children: [style('realistic', 'Réaliste'), style('shaded', 'Ombré'), style('wireframe', 'Filaire'), style('xray', 'Rayons X'), style('technical', 'Technique'), style('sketch', 'Croquis'), style('photo', 'Photoréaliste')],
      },
      {
        label: 'Rendu',
        only3d: true,
        children: [
          { label: 'Rendu de l’image…', cmd: 'RENDU' },
          { label: 'Lancer de rayons (photo)…', cmd: 'RAYONS', icon: 'raytrace' },
          { label: 'Lumières et ambiance…', cmd: 'LUMIERES' },
        ],
      },
      { label: 'Présentation', cmd: ['PRESENTATION', 'M'] },
      { label: 'Caméra', cmd: 'CAMERA', only3d: true },
      { label: 'Animation sur chemin', cmd: 'ANIMCHEMIN', only3d: true },
      '-',
      { label: 'Isoler les objets', cmd: 'ISOLER' },
      { label: 'Masquer les objets', cmd: 'MASQUEROBJETS' },
      { label: 'Afficher tous les objets', cmd: 'AFFICHERTOUT' },
      '-',
      { label: 'Espace 2D', action: (app) => app.set('workspace', '2d'), checked: (app) => app.settings.workspace === '2d' },
      { label: 'Espace 3D', action: (app) => app.set('workspace', '3d'), checked: (app) => app.settings.workspace === '3d' },
      { label: 'Barre de menus', action: (app) => app.set('menuBar', !app.settings.menuBar), checked: (app) => app.settings.menuBar },
      { label: 'Onglets des dessins', action: (app) => app.set('fileTabs', !app.settings.fileTabs), checked: (app) => app.settings.fileTabs },
      { label: 'Écran épuré', action: (app) => app.toggleCleanScreen(), shortcut: 'Ctrl+0' },
      { label: 'Thème clair', action: (app) => app.set('uiTheme', app.settings.uiTheme === 'light' ? 'dark' : 'light'), checked: (app) => app.settings.uiTheme === 'light' },
    ],
  },
  {
    label: 'Insertion',
    items: [
      { label: 'Bloc…', cmd: 'INSERER' },
      { label: 'Mes symboles (palette Bibliothèques)', cmd: 'SYMBOLES' },
      { label: 'Définir un attribut…', cmd: 'DEFATT' },
      { label: 'Modifier les attributs…', cmd: 'MODIFATT' },
      { label: 'Extraire les attributs (CSV)…', cmd: 'EXTRATTRIB' },
      { label: 'Champ…', cmd: 'CHAMP', icon: 'field' },
      { label: 'Ajouter à mes symboles…', cmd: 'AJOUTSYMBOLE' },
      { label: 'Pièce de la bibliothèque…', cmd: 'INSERERPIECE', only3d: true },
      { label: 'Mes composants…', cmd: 'MESCOMPOSANTS', only3d: true },
      '-',
      { label: 'Fond de plan (DWG, DXF, PDF, image)…', cmd: 'ATTACHER', icon: 'xref-attach' },
      { label: 'Références externes', cmd: 'REFEXT' },
      { label: 'Importer…', cmd: 'IMPORTER', icon: 'import' },
      '-',
      { label: 'Texte', cmd: 'TEXTE' },
      { label: 'Texte multiligne', cmd: 'TEXTEM' },
      { label: 'Texte 3D…', cmd: 'TEXTE3D', only3d: true },
      { label: 'Texte 3D « flip »…', cmd: 'TEXTEFLIP', only3d: true },
      { label: 'Lumière', cmd: 'LUMIERE', only3d: true },
      { label: 'Liaison (assemblage)', cmd: 'LIAISON', only3d: true },
      { label: 'Contraintes d’assemblage', cmd: 'CONTRAINTE3D', only3d: true },
      { label: 'Polyligne 3D', cmd: 'POLY3D', only3d: true },
      '-',
      {
        label: 'Bassin et composants techniques',
        only3d: true,
        children: [
          { label: 'Bassin…', cmd: 'BASSIN' },
          { label: 'Équipement de bassin (pompe, filtre, skimmer…)…', cmd: 'EQUIPBASSIN' },
          { label: 'Modifier les cotes d’un équipement…', cmd: 'MODIFCOMPOSANT' },
          { label: 'Point de raccordement…', cmd: 'POINTRACCORD' },
          { label: 'Raccorder deux composants', cmd: 'RACCORDER' },
          { label: 'Assemblage automatique', cmd: 'ASSEMBLERAUTO' },
          { label: 'Tuyau entre deux points', cmd: 'RELIERTUYAU' },
          { label: 'Vue éclatée', cmd: 'ECLATER' },
          { label: 'Propriétés techniques…', cmd: 'PROPTECH' },
          { label: 'Catégories…', cmd: 'CATEGORIES' },
          { label: 'Relations…', cmd: 'RELATION' },
          { label: 'Liste des composants (CSV, JSON)…', cmd: 'LISTECOMPOSANTS' },
          { label: 'Eau : remplir, bilan, animation…', cmd: 'EAU' },
        ],
      },
    ],
  },
  {
    label: 'Bibliothèques',
    items: [
      { label: 'Palette des bibliothèques', cmd: 'BIBLIO', icon: 'mep-library' },
      { label: 'Mes symboles', cmd: 'SYMBOLES', icon: 'components' },
      { label: 'Créer un symbole depuis le dessin…', cmd: 'BIBLIOAJOUTER', icon: 'block' },
      { label: 'Remplacer des symboles posés…', cmd: 'BIBLIOREMPLACER' },
      { label: 'Nomenclature des symboles…', cmd: 'BIBLIONOMENCLATURE', icon: 'bom' },
      '-',
      { label: 'Ajouter une bibliothèque (DWG, DXF, .xlib)…', cmd: 'BIBLIOIMPORT', icon: 'import' },
      { label: 'Ajouter un dossier de symboles (DWG, DXF)…', cmd: 'BIBLIODOSSIER', icon: 'import' },
      { label: 'Exporter des bibliothèques (.xlib)…', cmd: 'BIBLIOEXPORT', icon: 'export' },
      '-',
      { label: 'Restaurer une bibliothèque supprimée…', cmd: 'BIBLIORESTAURER' },
    ],
  },
  {
    label: 'Format',
    items: [
      { label: 'Calques…', cmd: 'CALQUE', icon: 'layers' },
      { label: 'Calque de l’objet courant', cmd: 'CALCOURANT' },
      { label: 'Couleur…', cmd: 'COULEUR' },
      {
        label: 'Ordre de tracé',
        children: [
          { label: 'Premier plan', action: (app) => reorderSelection(app, 'front') },
          { label: 'Avancer', action: (app) => reorderSelection(app, 'forward') },
          { label: 'Reculer', action: (app) => reorderSelection(app, 'backward') },
          { label: 'Arrière-plan', action: (app) => reorderSelection(app, 'back') },
          { label: 'Ordre de tracé…', cmd: 'ORDRETRACE' },
        ],
      },
      { label: 'Élévation et hauteur', cmd: 'ELEV' },
      '-',
      { label: 'Style de cote…', cmd: 'STYLECOTE' },
      '-',
      { label: 'Matériau…', cmd: 'MATERIAU', only3d: true },
      { label: 'Matières réalistes…', cmd: 'MATIERES', only3d: true },
      { label: 'Texture (image)…', cmd: 'TEXTURE', only3d: true },
      { label: 'Classe IFC (BIM)…', cmd: 'CLASSEIFC', only3d: true },
      { label: 'Mode de filetage…', cmd: 'MODEFILETAGE', only3d: true },
    ],
  },
  {
    label: 'Outils',
    items: [
      {
        label: 'SCU',
        children: [
          { label: 'Nouveau SCU…', cmd: 'SCU', icon: 'ucs' },
          { label: 'SCU général', action: (app) => app.setUcs(null), icon: 'ucs-world' },
          { label: 'SCU nommés…', cmd: 'GESTSCU' },
          { label: 'Vue en plan du SCU', cmd: 'PLAN' },
        ],
      },
      {
        label: 'Mesurer',
        children: [
          { label: 'Distance', cmd: 'DIST' },
          { label: 'Aire et périmètre', cmd: 'AIRE' },
          { label: 'Coordonnées d’un point', cmd: 'ID' },
          { label: 'Mesure rapide', cmd: 'MESUREGEOM' },
          { label: 'Rapporteur', cmd: 'RAPPORTEUR' },
          { label: 'Propriétés de masse', cmd: 'PROPMASSE', only3d: true },
        ],
      },
      { label: 'Liste des propriétés', cmd: 'LISTE' },
      '-',
      { label: 'Vérifier le solide', cmd: 'VERIFSOLIDE', only3d: true },
      { label: 'Contrôle d’imprimabilité', cmd: 'IMPRIMABILITE', only3d: true },
      { label: 'Interférences', cmd: 'INTERFERENCE', only3d: true },
      { label: 'Analyse de coupe', cmd: 'ANALYSECOUPE', only3d: true },
      { label: 'Nomenclature', cmd: 'NOMENCLATURE', only3d: true },
      '-',
      { label: 'Script de commandes…', cmd: 'SCRIPT' },
      { label: 'Connexion IA…', cmd: 'MCP' },
      { label: 'Paramètres', cmd: 'PARAMETRES' },
      '-',
      { label: 'Personnaliser (raccourcis, Mon onglet)…', cmd: 'PERSONNALISER' },
      { label: 'Options…', cmd: 'OPTIONS' },
    ],
  },
  {
    label: 'Dessin',
    items: [
      { label: 'Ligne', cmd: 'LIGNE', icon: 'line' },
      { label: 'Ligne de construction', cmd: 'GUIDE' },
      { label: 'Polyligne', cmd: 'POLYLIGNE', icon: 'pline' },
      { label: 'Polygone', cmd: 'POLYGONE', icon: 'polygon' },
      { label: 'Rectangle', cmd: 'RECTANGLE', icon: 'rect' },
      {
        label: 'Arc',
        children: [
          { label: '3 points', cmd: 'ARC' },
          { label: 'Centre, départ, fin', cmd: ['ARC', 'C'] },
        ],
      },
      {
        label: 'Cercle',
        children: [
          { label: 'Centre, rayon', cmd: 'CERCLE' },
          { label: '2 points', cmd: ['CERCLE', '2P'] },
          { label: '3 points', cmd: ['CERCLE', '3P'] },
          { label: 'Tangent, tangent, rayon', cmd: ['CERCLE', 'TTR'] },
        ],
      },
      { label: 'Ellipse', cmd: 'ELLIPSE', icon: 'ellipse' },
      { label: 'Spline', cmd: 'SPLINE', icon: 'spline' },
      { label: 'Hélice', cmd: 'HELICE' },
      { label: 'Point', cmd: 'POINT' },
      { label: 'Hachures…', cmd: 'HACHURES', icon: 'hatch' },
      { label: 'Multiligne (murs)', cmd: 'MULTILIGNE' },
      { label: 'Contour', cmd: 'CONTOUR' },
      { label: 'Région', cmd: 'REGION' },
      { label: 'Nuage de révision', cmd: 'NUAGE' },
      { label: 'Texte', cmd: 'TEXTE' },
      { label: 'Texte multiligne', cmd: 'TEXTEM' },
      '-',
      {
        label: 'Modélisation',
        only3d: true,
        children: [
          { label: 'Boîte', cmd: 'BOITE' },
          { label: 'Cylindre', cmd: 'CYLINDRE' },
          { label: 'Cône', cmd: 'CONE' },
          { label: 'Sphère', cmd: 'SPHERE' },
          { label: 'Pyramide', cmd: 'PYRAMIDE' },
          { label: 'Tore', cmd: 'TORE' },
          { label: 'Esquisse sur une face', cmd: 'ESQUISSE' },
          { label: 'Extrusion', cmd: 'EXTRUSION' },
          { label: 'Révolution', cmd: 'REVOLUTION' },
          { label: 'Balayage', cmd: 'BALAYAGE' },
          { label: 'Lissage', cmd: 'LISSAGE' },
          { label: 'Appuyer / tirer', cmd: 'APPUYERTIRER' },
          { label: 'Épaissir', cmd: 'EPAISSIR' },
          { label: 'Perçage', cmd: 'PERCAGE' },
          { label: 'Tôle pliée', cmd: 'TOLE' },
        ],
      },
      {
        label: 'Surfaces',
        only3d: true,
        children: [
          { label: 'Surface plane', cmd: 'SURFPLANE' },
          { label: 'Extrusion', cmd: 'SURFEXTRU' },
          { label: 'Révolution', cmd: 'SURFREVOL' },
          { label: 'Balayage', cmd: 'SURFBALAYAGE' },
          { label: 'Lissage', cmd: 'SURFLISSAGE' },
          { label: 'Réseau de courbes', cmd: 'SURFRESEAU' },
          { label: 'Raccord entre deux arêtes', cmd: 'SURFRACCORD' },
          { label: 'Coudre / réparer', cmd: 'SURFREPARER' },
        ],
      },
      {
        label: 'Contraintes',
        children: [
          { label: 'Horizontale', cmd: 'CGHORIZONTAL' },
          { label: 'Verticale', cmd: 'CGVERTICAL' },
          { label: 'Parallèle', cmd: 'CGPARALLELE' },
          { label: 'Perpendiculaire', cmd: 'CGPERPENDICULAIRE' },
          { label: 'Coïncidente', cmd: 'CGCOINCIDENT' },
          { label: 'Concentrique', cmd: 'CGCONCENTRIQUE' },
          { label: 'Tangente', cmd: 'CGTANGENT' },
          { label: 'Égale', cmd: 'CGEGAL' },
          { label: 'Fixe', cmd: 'CGFIXE' },
          { label: 'Automatiques', cmd: 'CONTAUTO' },
          { label: 'Supprimer les contraintes', cmd: 'SUPPRCONT' },
          { label: 'Afficher / masquer', cmd: 'CONTRAINTES' },
        ],
      },
    ],
  },
  {
    label: 'Cotation',
    items: [
      { label: 'Linéaire', cmd: 'COTLIN' },
      { label: 'Alignée', cmd: 'COTALI' },
      { label: 'Angulaire', cmd: 'COTANG' },
      { label: 'Longueur d’arc', cmd: 'COTARC' },
      { label: 'Rayon', cmd: 'COTRAYON' },
      { label: 'Diamètre', cmd: 'COTDIA' },
      { label: 'Coordonnée', cmd: 'COTORD' },
      { label: 'Cotation rapide', cmd: 'COTRAP' },
      { label: 'Continue', cmd: 'COTCONTINUE' },
      { label: 'Ligne de base', cmd: 'COTLIGNEBASE' },
      { label: 'Cote 3D', cmd: 'COT3D', only3d: true },
      '-',
      { label: 'Ligne de repère', cmd: 'REPERE' },
      { label: 'Bulle', cmd: 'BULLE' },
      { label: 'Étiquette', cmd: 'ETIQUETTE' },
      { label: 'Rappel de trou', cmd: 'RAPPELTROU' },
      { label: 'Tolérance géométrique', cmd: 'TOLGEO' },
      { label: 'Marque de centre', cmd: 'MARQUECENTRE' },
      { label: 'Axe', cmd: 'AXE' },
      { label: 'Tableau', cmd: 'TABLEAU' },
      { label: 'Modifier un tableau', cmd: 'MODIFTABLEAU' },
      '-',
      { label: 'Coupure de cote', cmd: 'COUPURECOTE' },
      { label: 'Espacer les cotes', cmd: 'ESPACECOTE' },
      { label: 'Échelle d’annotation…', cmd: 'ECHELLEANNOT' },
      { label: 'Annotatif', cmd: 'ANNOTATIF' },
      '-',
      {
        label: 'Cotes pilotées',
        children: [
          { label: 'Alignée', cmd: 'CDALIGNEE' },
          { label: 'Horizontale', cmd: 'CDHORIZONTALE' },
          { label: 'Verticale', cmd: 'CDVERTICALE' },
          { label: 'Rayon', cmd: 'CDRAYON' },
          { label: 'Diamètre', cmd: 'CDDIAMETRE' },
          { label: 'Angle', cmd: 'CDANGULAIRE' },
        ],
      },
      { label: 'Propriétés d’une cote…', cmd: 'PROPCOTE', icon: 'pal-props' },
      { label: 'Cotes associatives', cmd: 'COTASSOC' },
      { label: 'Style de cote…', cmd: 'STYLECOTE' },
    ],
  },
  {
    label: 'Modifier',
    items: [
      { label: 'Propriétés', cmd: 'PROPRIETES', shortcut: 'Ctrl+1' },
      { label: 'Copier les propriétés (pinceau)', cmd: 'PINCEAU' },
      { label: 'Nom de l’objet…', cmd: 'NOMOBJET' },
      {
        label: 'Groupes',
        children: [
          { label: 'Grouper…', cmd: ['GROUPE', 'C'] },
          { label: 'Dégrouper', cmd: 'DEGROUPER' },
          { label: 'Ajouter au groupe', cmd: ['GROUPE', 'A'] },
          { label: 'Retirer du groupe', cmd: ['GROUPE', 'R'] },
          { label: 'Liste des groupes', cmd: ['GROUPE', 'L'] },
          { label: 'Sélection par groupe (Ctrl+Maj+A)', cmd: 'SELGROUPE' },
        ],
      },
      '-',
      { label: 'Déplacer', cmd: 'DEPLACER' },
      { label: 'Copier', cmd: 'COPIER' },
      { label: 'Rotation', cmd: 'ROTATION' },
      { label: 'Miroir', cmd: 'MIROIR' },
      { label: 'Échelle', cmd: 'ECHELLE' },
      { label: 'Étirer', cmd: 'ETIRER' },
      { label: 'Décaler', cmd: 'DECALER' },
      {
        label: 'Réseau',
        children: [
          { label: 'Rectangulaire', cmd: 'RESEAURECT' },
          { label: 'Polaire', cmd: 'RESEAUPOLAIRE' },
          { label: 'Le long d’une courbe', cmd: 'RESEAUCHEMIN' },
          { label: 'Réseau 3D', cmd: 'RESEAU3D', only3d: true },
        ],
      },
      '-',
      { label: 'Ajuster', cmd: 'AJUSTER' },
      { label: 'Prolonger', cmd: 'PROLONGER' },
      { label: 'Coupure', cmd: 'COUPURE' },
      { label: 'Coupure au point', cmd: 'COUPUREPOINT' },
      { label: 'Joindre', cmd: 'JOINDRE' },
      { label: 'Raccord', cmd: 'RACCORD' },
      { label: 'Chanfrein', cmd: 'CHANFREIN' },
      { label: 'Diviser', cmd: 'DIVISER' },
      { label: 'Mesurer (intervalle)', cmd: 'MESURER' },
      { label: 'Modifier la longueur', cmd: 'MODIFLONG' },
      { label: 'Modifier une polyligne', cmd: 'EDITPOLY' },
      { label: 'Aligner', cmd: 'ALIGNER' },
      { label: 'Décomposer', cmd: 'DECOMPOS' },
      { label: 'Aplanir', cmd: 'APLANIR' },
      '-',
      {
        label: 'Opérations 3D',
        only3d: true,
        children: [
          { label: 'Déplacer 3D', cmd: 'DEPLACER3D' },
          { label: 'Rotation 3D', cmd: 'ROTATION3D' },
          { label: 'Miroir 3D', cmd: 'MIROIR3D' },
          { label: 'Raccord d’arêtes', cmd: 'RACCORDBORD' },
          { label: 'Chanfrein d’arêtes', cmd: 'CHANFREINBORD' },
          { label: 'Coque', cmd: 'COQUE' },
          { label: 'Couper par un plan', cmd: 'COUPE' },
          { label: 'Convertir en solide', cmd: 'CONVSOLIDE' },
          { label: 'Lisser le maillage (subdivision)', cmd: 'LISSERMAILLAGE' },
          { label: 'Filetages réels', cmd: 'FILETAGEREEL' },
        ],
      },
      {
        label: 'Faces de solides',
        only3d: true,
        children: [
          { label: 'Supprimer des faces', cmd: 'SUPPRFACE', icon: 'face-delete' },
          { label: 'Déplacer des faces', cmd: 'DEPLACERFACE', icon: 'face-move' },
          { label: 'Tourner des faces', cmd: 'ROTATIONFACE' },
          { label: 'Décaler des faces', cmd: 'DECALERFACE', icon: 'face-offset' },
          { label: 'Dépouille', cmd: 'DEPOUILLE', icon: 'face-taper' },
          { label: 'Copier des faces', cmd: 'COPIERFACE' },
        ],
      },
      {
        label: 'Opérations booléennes',
        only3d: true,
        children: [
          { label: 'Union', cmd: 'UNION' },
          { label: 'Soustraction', cmd: 'SOUSTRACTION' },
          { label: 'Intersection', cmd: 'INTERSECT' },
        ],
      },
      {
        label: 'Bloc',
        children: [
          { label: 'Créer un bloc…', cmd: 'BLOC' },
          { label: 'Modifier un bloc…', cmd: 'MODIFBLOC' },
          { label: 'Fermer l’éditeur de bloc', cmd: 'FERMERBLOC' },
          { label: 'Bloc dynamique…', cmd: 'BLOCDYN', icon: 'dynblock' },
          { label: 'Modifier un bloc dynamique…', cmd: 'MODIFDYN' },
        ],
      },
    ],
  },
  {
    label: 'Fenêtre',
    items: [
      { label: 'Nouveau dessin', cmd: 'NOUVEAU' },
      { label: 'Fermer', cmd: 'FERMER' },
      { label: 'Fermer tout', cmd: 'FERMERTOUT' },
      '-',
      {
        label: 'Fenêtres de vue',
        children: [
          { label: 'Une fenêtre', cmd: ['FENETRES', '1'] },
          { label: 'Deux, côte à côte', cmd: ['FENETRES', '2V'] },
          { label: 'Deux, l’une sur l’autre', cmd: ['FENETRES', '2H'] },
          { label: 'Trois', cmd: ['FENETRES', '3'] },
          { label: 'Quatre', cmd: ['FENETRES', '4'] },
        ],
      },
      {
        label: 'Palettes',
        children: [
          { label: 'Propriétés', action: (app) => app.showPanel('properties'), shortcut: 'Ctrl+1' },
          { label: 'Calques', action: (app) => app.showPanel('layers') },
          { label: 'Paramètres', action: (app) => app.showPanel('params') },
          { label: 'Fonds de plan', action: (app) => app.showPanel('underlays') },
          { label: 'Navigateur', action: (app) => app.showPanel('browser') },
          { label: 'Pièces', action: (app) => app.showPanel('parts') },
        ],
      },
      { label: 'Page Démarrage', action: (app) => app.showStart(true) },
    ],
  },
  {
    label: 'Métier',
    module: 'metier',
    items: [
      { label: 'Mur', cmd: 'MUR', icon: 'mep-wall' },
      { label: 'Porte', cmd: 'PORTE', icon: 'mep-door' },
      { label: 'Fenêtre', cmd: 'FENETRE', icon: 'mep-window' },
      { label: 'Porte-fenêtre', cmd: 'PORTEFENETRE', icon: 'mep-frenchwindow' },
      { label: 'Compositions des parois…', cmd: 'PAROI', icon: 'mep-paroi' },
      { label: 'Pièce', cmd: 'LOCAL', icon: 'mep-room' },
      { label: 'Guide : du plan DWG à la présentation imprimée', action: (app) => app.ui.showGuide?.('plan-implantation'), icon: 'help' },
      { label: 'Lire un plan d’architecte (murs, pièces)', cmd: 'DETECTERPLAN', icon: 'mep-check' },
      '-',
      { label: 'Climat du projet…', cmd: 'CLIMAT', icon: 'mep-climate' },
      { label: 'Déperditions (NF EN 12831)', cmd: 'DEPERDITIONS', icon: 'mep-heatloss' },
      '-',
      { label: 'Tuyau', cmd: 'TUYAU', icon: 'mep-pipe' },
      { label: 'Pente d’un tuyau', cmd: 'PENTE', icon: 'mep-slope' },
      { label: 'Raccords', cmd: 'RACCORDS', icon: 'mep-fittings' },
      { label: 'Gaine de ventilation', cmd: 'GAINE', icon: 'mep-duct' },
      { label: 'Dimensionner les réseaux…', cmd: 'DIMENSIONNER', icon: 'mep-sizing' },
      { label: 'Émetteurs de chauffage…', cmd: 'EMETTEURS', icon: 'mep-emitter' },
      '-',
      {
        label: 'Appareil électrique',
        icon: 'mep-socket',
        children: [
          { label: 'Prise de courant 16 A', cmd: ['APPAREIL', 'P'] },
          { label: 'Prise spécialisée 20 A', cmd: ['APPAREIL', 'S'] },
          { label: 'Sortie cuisson 32 A', cmd: ['APPAREIL', 'C'] },
          { label: 'Point lumineux', cmd: ['APPAREIL', 'L'] },
          { label: 'Interrupteur', cmd: ['APPAREIL', 'I'] },
          { label: 'Va-et-vient', cmd: ['APPAREIL', 'V'] },
          { label: 'Tableau', cmd: ['APPAREIL', 'T'] },
          { label: 'Radiateur électrique', cmd: ['APPAREIL', 'R'] },
          { label: 'Chauffe-eau', cmd: ['APPAREIL', 'E'] },
          { label: 'Autre…', cmd: 'APPAREIL' },
        ],
      },
      { label: 'Chemin de câbles', cmd: 'CHEMINCABLE', icon: 'mep-tray' },
      { label: 'Affecter un circuit', cmd: 'CIRCUIT', icon: 'mep-circuit' },
      { label: 'Circuits et contrôle NF C 15-100', cmd: 'CIRCUITS', icon: 'mep-check' },
      { label: 'Règles et contrôle d’implantation', cmd: 'IMPLANTATION', icon: 'mep-check' },
      { label: 'Implantation automatique', cmd: 'IMPLANTERAUTO', icon: 'mep-socket' },
      { label: 'Schéma unifilaire', cmd: 'UNIFILAIRE', icon: 'mep-singleline' },
      '-',
      { label: 'Maquette 3D', cmd: 'MAQUETTE3D', icon: 'mep-model3d' },
      { label: 'Métré', cmd: 'METRES', icon: 'mep-takeoff' },
      { label: 'Devis quantitatif (DQE)…', cmd: 'DQE', icon: 'mep-dqe' },
      { label: 'Détection des conflits…', cmd: 'CONFLITS', icon: 'mep-clash' },
      { label: 'Schéma de principe', cmd: 'SCHEMAPRINCIPE', icon: 'mep-diagram' },
      { label: 'Note de calcul (PDF)…', cmd: 'NOTECALCUL', icon: 'mep-note' },
      { label: 'Propriétés métier…', cmd: 'PROPMETIER', icon: 'mep-props' },
    ],
  },
  {
    // le parcours complet, dans l'ordre : chaque entrée lance l'étape, le guide suit l'avancement
    label: 'Implantation',
    module: 'metier',
    items: [
      { label: 'Guide pas à pas de l’implantation', action: (app) => app.ui.showGuide?.('plan-implantation'), icon: 'help' },
      '-',
      { label: '1. Installer ma bibliothèque (.xlib, DWG)…', cmd: 'BIBLIOIMPORT' },
      { label: '2. Ouvrir le plan de l’architecte…', cmd: 'OUVRIR' },
      { label: '2. ou importer un plan PDF (vectoriel)…', cmd: 'IMPORTERPDF' },
      { label: '3. Lire le plan (murs, portes, pièces)', cmd: 'DETECTERPLAN', icon: 'mep-check' },
      { label: '4. Nommer ou corriger une pièce', cmd: 'LOCAL', icon: 'mep-room' },
      { label: '5. Implanter automatiquement', cmd: 'IMPLANTERAUTO', icon: 'mep-socket' },
      { label: '6. Contrôler ce qui manque', cmd: ['IMPLANTATION', 'C'], icon: 'mep-check' },
      { label: '7. Légende des symboles', cmd: 'BIBLIONOMENCLATURE' },
      { label: '8. Mettre en page (présentation)…', cmd: 'MISEENPAGE' },
      { label: '9. Imprimer ou exporter en PDF…', cmd: 'IMPRIMERPRES' },
      '-',
      { label: 'Règles d’implantation par pièce', cmd: ['IMPLANTATION', 'T'] },
      { label: 'Circuits et contrôle NF C 15-100', cmd: 'CIRCUITS', icon: 'mep-check' },
      { label: 'Schéma unifilaire', cmd: 'UNIFILAIRE', icon: 'mep-singleline' },
    ],
  },
  {
    label: 'Aide',
    items: [
      { label: 'Aide et liste des commandes', action: (app) => app.ui.showHelp(), shortcut: 'F1', icon: 'help' },
      { label: 'Poser une question…', action: (app) => app.ui.showHelp('') },
      { label: 'Guides pas à pas', cmd: 'PASAPAS' },
      { label: 'Quoi de neuf', cmd: 'QUOIDENEUF' },
      { label: 'Rechercher les mises à jour', cmd: 'MISEAJOUR' },
      '-',
      { label: 'À propos de Xylform CAD', action: (app) => app.ui.showHelp() },
    ],
  },
];

/** Lance une entrée : commande (avec ses premières réponses) ou action. */
function runEntry(app: AppHost, e: MenuEntry): void {
  if (e.action) e.action(app);
  else if (Array.isArray(e.cmd)) app.runSequence(e.cmd);
  else if (e.cmd) app.run(e.cmd);
}

/** Menu déroulant tel qu'affiché : entrées filtrées selon l'espace 2D / 3D. */
export function menuItems(app: AppHost, items: (MenuEntry | '-')[]): MenuItem[] {
  const in3d = app.settings.workspace === '3d';
  const out: MenuItem[] = [];
  for (const e of items) {
    if (e === '-') {
      if (out.length && !out[out.length - 1]!.separator) out.push({ label: '', separator: true });
      continue;
    }
    if (e.only3d && !in3d) continue;
    out.push({
      label: e.label,
      ...(e.icon ? { icon: e.icon } : {}),
      ...(e.shortcut ? { shortcut: e.shortcut } : {}),
      ...(e.checked ? { checked: e.checked(app) } : {}),
      ...(e.children ? { children: menuItems(app, e.children) } : { action: () => runEntry(app, e) }),
    });
  }
  while (out.length && out[out.length - 1]!.separator) out.pop();
  return out;
}

/** Fenêtre : liste des dessins ouverts (le dessin actif coché). */
function windowItems(app: AppHost, base: MenuItem[]): MenuItem[] {
  if (app.docs.length < 2) return base;
  const docs: MenuItem[] = app.docs.map((t, i) => ({
    label: `${i + 1} ${t.doc.fileName}${t.doc.dirty ? ' *' : ''}`,
    checked: t === app.tab,
    action: () => app.activate(t),
  }));
  return [...base, { label: '', separator: true }, ...docs];
}

/** Menus affichés : ceux du logiciel et, avant « Aide », le menu sur mesure (PERSONNALISER › Menu). */
export function shownMenus(app: AppHost): MenuDef[] {
  const cm = app.settings.customMenu;
  const base = MENUS.filter((m) => !m.module || !!app.settings.metier);
  if (!cm?.items.length) return base;
  const custom: MenuDef = {
    label: cm.label || 'Mon menu',
    items: cm.items.map((c) => {
      const words = c.trim().split(/\s+/);
      const def = app.registry.resolve(words[0] ?? '')?.def;
      return { label: def && words.length === 1 ? `${c} — ${def.description}` : c, cmd: words.length > 1 ? words : c };
    }),
  };
  return [...base.slice(0, -1), custom, base[base.length - 1]!];
}

export function MenuBar() {
  const app = useHost(['settings', 'tabs']);
  const menus = shownMenus(app);
  const [open, setOpen] = useState<{ index: number; x: number; y: number } | null>(null);
  // titre dont le menu vient d'être fermé par ce même clic (pas de réouverture immédiate)
  const closed = useRef<{ index: number; at: number } | null>(null);
  const show = (index: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setOpen({ index, x: r.left, y: r.bottom });
  };
  const items = open && menus[open.index] ? menuItems(app, menus[open.index]!.items) : [];
  return (
    <nav className="menubar" role="menubar" aria-label="Menus">
      {menus.map((m, i) => (
        <button
          key={m.label}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open?.index === i}
          className={`mb-item ${open?.index === i ? 'on' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const c = closed.current;
            if (c && c.index === i && performance.now() - c.at < 300) return;
            show(i, e.currentTarget);
          }}
          onMouseEnter={(e) => open && open.index !== i && show(i, e.currentTarget)}
        >
          {m.label}
        </button>
      ))}
      {open && (
        <ContextMenu
          key={open.index}
          x={open.x}
          y={open.y}
          items={menus[open.index]?.label === 'Fenêtre' ? windowItems(app, items) : items}
          onClose={() => {
            closed.current = { index: open.index, at: performance.now() };
            setOpen(null);
          }}
        />
      )}
    </nav>
  );
}

