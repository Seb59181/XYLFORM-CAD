# Notice d'utilisation de Xylform CAD

Cette notice explique comment travailler avec Xylform CAD, de la première ligne au dossier
d'exécution : dessin 2D, modélisation 3D, impression 3D, présentations, module métier (génie
climatique, plomberie, électricité). Elle se termine par l'**index de toutes les commandes**.

Dans le logiciel, `F1` ouvre l'aide : tapez une question en français (« comment faire un trou ? »)
ou le début d'une commande. Les réponses reprennent cette notice, le guide et les notes de version.

Pour apprendre en faisant, `PASAPAS` (menu **Aide › Guides pas à pas**) ouvre un **guide pas à pas**
à côté du dessin : chaque étape explique quoi faire, propose ses commandes en boutons et se coche
toute seule quand le dessin montre qu'elle est faite. Trois guides : **Implantation : du plan DWG à la
présentation imprimée**, **Installer et utiliser une bibliothèque de symboles**, **Faire travailler un
assistant IA dans Xylform CAD**. Le bouton ▾ le réduit en une ligne ; il retrouve l'étape où vous
vous êtes arrêté.

---

## 1. Installer, ouvrir, enregistrer

- **Windows** : téléchargez l'installateur `Xylform-CAD-Setup-x.y.z.exe` sur la page des versions
  (<https://github.com/Seb59181/XYLFORM-CAD/releases/latest>). Il se met à jour tout seul. La version
  **portable** se lance sans installation et signale les nouvelles versions.
- **Navigateur** : `lancer-xylform.bat` (ou `npm run dev`) puis <http://localhost:5173>.
- Le format natif est **.xcad** (un seul fichier : dessin, blocs, fonds de plan, présentations,
  réglages). `ENREG` (Ctrl+S), `ENREGSOUS` (Ctrl+Maj+S), `ENREGTOUT`, `OUVRIR` (Ctrl+O).
- **Ouvrir un DWG ou un DXF** : `OUVRIR`, ou glissez le fichier sur la zone de dessin. `ENREGDWG`
  et `EXPORTDXF` écrivent dans ces formats.
- **Copie de secours** : le dessin est sauvegardé en tâche de fond (`TEMPSSAUV` règle la période).
  Après un arrêt brutal, `RECUPDESSIN` ou la page **Démarrage** proposent de le récupérer.
- **Plusieurs dessins** : un onglet par dessin sous le ruban, Ctrl+Tab pour passer de l'un à
  l'autre, `FERMER`, `FERMERTOUT`. Copier / coller fonctionne d'un dessin à l'autre.

### 1.1 Projets partagés : plusieurs plans, plusieurs personnes

Un **projet** regroupe tous les plans d'une affaire dans un dossier, par exemple sur un disque
réseau ou un NAS. Plusieurs personnes ouvrent le même projet en même temps ; chacune ne modifie que
les plans qu'elle a ouverts.

- **Barre Projet** à gauche de la vue : l'arborescence du projet. Le bouton ‹ la masque (une
  languette « Projet » reste pour la rouvrir), `PROJET` aussi ; son bord droit règle sa largeur.
  Menu **Fichier › Projet partagé**, ou bouton ⋯ en haut de la barre.
- **Créer** : `PROJETNOUVEAU` demande le nom, l'arborescence de départ (Plans Archi avec fdp 1 et
  fdp 2, Plan Elec avec Elec1 et Elec2, Plan CVC avec CVC1 et CVC2 ; ou celle du projet ouvert ; ou
  vide) puis le dossier. **Ouvrir** : `PROJETOUVRIR` (dossier qui contient `projet.json`), ou un
  projet récent dans la barre.
- **Ranger** : clic droit sur un dossier › Nouveau plan, Nouveau sous-dossier, Importer des plans
  (DWG, DXF, PDF, .xcad) ; sur un plan › Ouvrir, Ouvrir en lecture seule, Dupliquer, Renommer,
  Supprimer (les plans vont dans la corbeille du projet). Glissez un plan ou un dossier pour le
  ranger ; déposez des fichiers DWG ou PDF de l'Explorateur sur un dossier pour en faire des plans.
- **Ouvrir un plan** : double-clic. Il s'ouvre dans un onglet (✎ devant son nom) et se
  **verrouille** : les autres voient 🔒 avec votre nom, votre poste et l'heure. `ENREG` (Ctrl+S)
  l'enregistre dans le projet. Fermer l'onglet le libère.
- **Plan déjà ouvert par quelqu'un** : il s'ouvre en **lecture seule** (🔒 sur l'onglet, bandeau
  jaune au-dessus de la vue). Regarder, mesurer, imprimer, copier vers un autre dessin : oui ;
  modifier : non. **Recharger** apparaît quand son propriétaire enregistre une nouvelle version,
  **Passer en modification** quand il ferme le plan, **Enregistrer une copie** garde votre version
  comme nouveau plan à côté.
- **Poste planté ou réseau coupé** : un verrou sans nouvelles depuis 5 minutes peut être forcé à
  l'ouverture, après confirmation. Le travail de l'autre poste n'est jamais écrit par-dessus : il
  pourra seulement l'enregistrer en copie.
- **Qui fait quoi** : le bas de la barre liste les personnes qui ont le projet ouvert ;
  `PROJETINFO` écrit l'arborescence avec les verrous.
- **Sauvegarde en un seul fichier** : `PROJETSAUVER` écrit tout le projet (arborescence et plans)
  dans un fichier **.xprojet**, même pendant que d'autres travaillent (dernière version enregistrée
  de chaque plan). `PROJETRESTAURER` le rouvre dans un nouveau dossier. Chaque jour, la première
  ouverture fait une sauvegarde automatique dans le dossier `sauvegardes` du projet (les 10
  dernières sont gardées).
- **Travailler hors du bureau** : `PROJETSORTIR` passe tous les plans en lecture seule pour les
  autres et enregistre une sauvegarde à emporter ; au retour, `PROJETRENTRER` avec la sauvegarde
  modifiée remplace les plans du bureau (les anciens vont dans la corbeille).
- **Fond de plan lié** : dans un plan élec ou CVC, `PROJETFDP` (ou clic droit sur fdp 1 ›
  Attacher comme fond de plan lié) affiche un autre plan du projet en fond de plan. Quand il change,
  Xylform le signale et `PROJETMAJFDP` le met à jour.
- **Options** (`PROJETOPTIONS`) : nom affiché aux autres (nom de session Windows par défaut),
  rechargement automatique des plans en lecture seule, nombre de sauvegardes automatiques.
- À éviter : les dossiers synchronisés avec un stockage en ligne ; les verrous n'y arrivent pas à
  temps sur les autres postes. Préférez un partage réseau ou un NAS. Dans la version navigateur, le projet reste dans le navigateur, pour une
  seule personne : pensez à le sauvegarder.

## 2. L'écran

| Zone | Rôle |
|---|---|
| Barre de menus | Toutes les commandes rangées par thème (Fichier, Édition, Dessin, Cotation…) |
| Ruban | Les commandes courantes en boutons, par onglet ; les groupes se replient sans défilement quand la fenêtre rétrécit, et se réordonnent en glissant leur titre |
| Zone de dessin | Molette = zoom au curseur, clic milieu = panoramique, Maj + clic milieu = orbite (3D), double-clic milieu = tout voir |
| Ligne de commande | Tapez une commande ou son alias, ses options entre crochets se cliquent ; F2 = historique ; son bord du haut se tire à la souris pour voir plus ou moins de lignes (gardé d'une fois sur l'autre, double-clic = 3 lignes) |
| Palettes (à droite) | Propriétés, Calques, Paramètres, Fonds de plan, Bibliothèques, Navigateur ; ⧉ les détache |
| Barre d'état | Grille, résolution, ortho, polaire, accrochages, saisie dynamique, épaisseurs ; espace 2D / 3D ; échelle d'annotation |

- **Espaces de travail** : `ESPACETRAVAIL` ou le sélecteur **2D | 3D**. L'espace 2D est plus léger
  (le noyau 3D n'est chargé qu'au besoin).
- **Clic droit** : un clic court vaut Entrée (valider, terminer, répéter la dernière commande) ; un
  clic maintenu une demi-seconde ouvre le menu contextuel (`CLICDROIT` règle la durée).
- **Personnaliser** : `PERSONNALISER` (boutons, raccourcis, onglet personnel du ruban), `THEME`
  (clair ou sombre), `OPTIONS` (réglages généraux, module métier).

## 3. Saisir une commande et des points

1. Tapez le nom de la commande (`LIGNE`, `L`, `_LINE`…) puis Entrée, ou cliquez son bouton.
2. Répondez aux invites : un clic dans le dessin, une valeur, ou une option (lettre majuscule de
   l'option, ou clic sur l'option dans la ligne de commande).
3. Entrée, Espace ou un clic droit court terminent ; Échap annule.

| Saisie | Signification |
|---|---|
| `10,20` ou `10,20,5` | Point absolu (X,Y[,Z]) |
| `@30,0` | Relatif au dernier point |
| `@50<30` | Polaire : 50 dans la direction 30° |
| `50` | Distance dans la direction du curseur (avec ortho ou polaire, c'est la façon la plus rapide de dessiner) |
| `largeur/2+5` | Expression ; les paramètres utilisateur (`PARAMETRES`) sont acceptés |
| `'ZOOM` | Commande transparente, pendant une autre commande |

**Aides au dessin** : accrochage aux objets (`F3` : extrémité, milieu, centre, intersection,
perpendiculaire, tangente, proche…), ortho (`F8`), polaire (`F10`), grille (`F7`), résolution
(`F9`), saisie dynamique près du curseur (`F12`), guides de construction (`GUIDE`, `RAPPORTEUR`).

**Choisir des objets** : clic, fenêtre de gauche à droite (objets entièrement dedans) ou de droite à
gauche (objets touchés). À l'invite « Choisissez les objets », `P` reprend la sélection précédente et
`D` le dernier objet créé. `SELECTRAPIDE`, `SELECTSIMILAIRE`, `TOUTSEL` et `SELGROUPE` sélectionnent
par critères.

## 4. Dessiner en 2D

- **Tracés** : `LIGNE`, `POLYLIGNE` (segments et arcs), `RECTANGLE`, `POLYGONE`, `CERCLE`
  (centre-rayon, 2P, 3P, TTR), `ARC`, `ELLIPSE`, `SPLINE`, `POINT`, `MULTILIGNE`, `NUAGE`.
- **Hachures** : `HACHURES` remplit un contour (clic à l'intérieur) : motifs, plein, dégradé,
  matériaux (bois, isolant, béton, brique, sable, acier), îlots respectés, échelle et angle.
- **Textes** : `TEXTE` (une ligne), `TEXTEM` (texte multiligne), `MODIFTEXTE`, champs automatiques
  (`CHAMP` : titre, date, échelle, indice…).
- **Tableaux** : `TABLEAU`, `MODIFTABLEAU` ; export CSV.
- **Contours et régions** : `CONTOUR` crée la polyligne fermée de la zone cliquée, `REGION`.

## 5. Modifier

`DEPLACER`, `COPIER`, `ROTATION`, `ECHELLE`, `MIROIR`, `ETIRER`, `DECALER`, `AJUSTER`, `PROLONGER`,
`COUPURE`, `RACCORD`, `CHANFREIN`, `JOINDRE`, `DECOMPOS`, `DIVISER`, `MESURER`, `ALIGNER`, réseaux
(`RESEAURECT`, `RESEAUPOLAIRE`, `RESEAUCHEMIN`), `EFFACER`. Les **poignées** d'un objet sélectionné
s'étirent à la souris ; un objet se **glisse** aussi au clic gauche maintenu. `EDITPOLY` modifie une
polyligne (fermer, joindre, sommets). `PINCEAU` (`COPIERPP`) recopie les propriétés d'un objet sur
d'autres. `ORDRETRACE` règle ce qui passe dessus ou dessous.

La palette **Propriétés** (Ctrl+1) modifie en direct calque, couleur, type et épaisseur de ligne,
coordonnées, rayons, hauteurs, textes… et les paramètres des blocs dynamiques.

## 6. Calques, styles et paramètres

- **Calques** (`CALQUE`) : couleur, type et épaisseur de ligne, activé, gelé, verrouillé, impression ;
  états de calque. `CALCOURANT` rend courant le calque d'un objet.
- **Contraintes** (onglet Paramétrique) : horizontal, vertical, parallèle, perpendiculaire,
  tangent, coïncident, concentrique, égal, et cotes pilotantes ; `PARAMETRES` gère les variables
  utilisées dans les expressions et les cotes.
- **Styles** : styles de cote (`STYLECOTE`), styles de tracé (`STYLESTRACE`), styles visuels 3D
  (`STYLEVISUEL`).

## 7. Coter et annoter

- Cotes linéaire (`COTLIN`), alignée (`COTALI`), angulaire (`COTANG`), d'arc (`COTARC`), ordonnée
  (`COTORD`), rayon et diamètre, cotes associatives (`COTASSOC`) qui suivent les objets.
- **Cotation rapide** (`COTRAP`) : choisissez les objets, puis l'emplacement de la ligne de cote :
  toutes les cotes en une fois (série, base, total).
- `ESPACECOTE`, `COUPURECOTE`, `PROPCOTE`, `ECHELLEANNOT` (échelle d'annotation : textes et cotes à
  la bonne taille à l'impression), `ANNOTATIF`, `REPERE`, `ETIQUETTE`, `BULLE`, `MARQUECENTRE`,
  `AXE`, `TOLGEO`.

## 8. Blocs, symboles et bibliothèques

- **Blocs** : `BLOC` regroupe des objets sous un nom, `INSERER` en pose des copies liées,
  `MODIFBLOC` / `FERMERBLOC` les modifient toutes. Les **attributs** (`DEFATT`) sont des textes
  variables demandés à la pose (`MODIFATT` ou double-clic pour les changer, `EXTRATTRIB` pour les
  extraire en tableau).
- **Blocs dynamiques** (`BLOCDYN`) : porte, fenêtre, table et chaises, lit, radiateur, escalier
  droit, bouche de ventilation. Choisissez la famille, réglez largeur, épaisseur, sens, nombre de
  vantaux ou de chaises… puis cliquez pour poser. Ensuite, sélectionnez la copie : la section
  **Bloc dynamique** de la palette Propriétés change ses dimensions en direct ; le double-clic ou
  `MODIFDYN` ouvrent la même fiche (plusieurs copies à la fois avec `MODIFDYN`). Les copies
  identiques partagent leur définition ; elles s'impriment, s'accrochent et s'exportent comme des
  blocs ordinaires.
- **Bibliothèques** (`BIBLIO`) : palette d'onglets de symboles (électricité, génie climatique, vos
  propres onglets), favoris, récents, glisser-déposer sur le dessin, pose en série, rotation par
  Tab, hauteur Z. `BIBLIOIMPORT` lit les blocs d'un DWG ou DXF et les classe ; `BIBLIOEXPORT` et
  `BIBLIORESTAURER` sauvegardent et restaurent. `BIBLIONOMENCLATURE` compte les symboles posés.
  **Pièces 3D à vous** : `BIBLIOAJOUTER` accepte les solides et les corps STL/3MF du dessin (seuls
  ou avec un dessin 2D) ; `BIBLIODOSSIER` lit aussi les dossiers de fichiers STEP, IGES, STL, 3MF
  et OBJ ; `BIBLIOIMPORT` garde les volumes 3D des blocs d'un DWG ou DXF. Une pièce posée devient
  un solide indépendant, modifiable, qui reste reconnu comme venant de la bibliothèque (sélection
  des copies, remplacement, nomenclature).
  **Poser au clavier ou par script** : `INSERERSYMBOLE` (ou `BIBLIOPOSER`) suivi du nom du symbole
  (« Bibliothèque › Nom », le nom seul s'il est unique, ou quelques mots), puis des points ; options
  Rotation, HauteurZ, Échelle, Variante (« 230V », ou nom du bloc), Mur, Série.
- **Pièces 3D** (`PIECES`) : visserie, tubes et profilés, boîtes, charnières, raccords PVC, aux cotes
  modifiables.

## 9. Fonds de plan

`ATTACHER` pose un DWG, un DXF, un PDF (page au choix) ou une image en référence : estompé, non
modifiable, mais on s'y accroche. La palette **Fonds de plan** (`REFEXT`) charge, décharge, recharge,
estompe (`ESTOMPAGE`), masque des calques du fond, **lie** (convertit en objets) ou détache.

## 10. Présentations, cartouche et impression

1. `MISEENPAGE` crée une **présentation** : format A4 à A0, orientation, cadre, une ou plusieurs
   fenêtres sur le dessin, chacune à son échelle (vue de l'écran, fenêtre choisie ou tout le dessin).
2. `CARTOUCHE` choisit le cartouche : standard, modèle à champs (dont un modèle « société » avec
   logo), ou un bloc à vous. Ses champs se remplissent avec les propriétés du dessin
   (`PROPSDESSIN` : titre, projet, client, auteur…) et de la feuille (échelle, numéro, format).
3. **Indices de révision** (`INDICES`) : **Ajouter** propose l'indice suivant (A, B, C…), la date du
   jour, la modification et l'auteur. Un tableau « Ind. / Date / Modification / Par » se place
   au-dessus du cartouche (les 8 derniers indices, le plus récent en haut) et le champ INDICE du
   cartouche prend le dernier indice. **Modifier** et **Supprimer** agissent sur le dernier indice.
   Avec une présentation ouverte, seuls ses indices changent ; sinon, toutes les présentations.
4. Dans l'éditeur de présentation, **Dessiner sur la feuille** permet d'ajouter traits, textes,
   images (logo) et de modifier le cartouche comme un dessin.
5. `GESTMEP` règle l'impression de chaque présentation (papier, zone, échelle, centrage,
   épaisseurs) ; `IMPRIMERPRES` imprime ou crée un PDF d'une présentation ou de toutes ;
   `EXPORTPDF` et `EXPORTSVG` exportent la vue.

## 11. Modéliser en 3D

- **Primitives** : `BOITE`, `CYLINDRE`, `CONE`, `SPHERE`, `PYRAMIDE`, `TORE` ; leurs cotes restent
  modifiables dans les Propriétés.
- **Formes à partir d'un profil** : `EXTRUSION` (hauteur, dépouille, trajectoire), `REVOLUTION`,
  `BALAYAGE`, `LISSAGE`, `HELICE`, `APPUYERTIRER` (tirer une face ou un contour fermé).
- **Booléens** : `UNION`, `SOUSTRACTION`, `INTERSECT`, et `INTERFERENCE` pour contrôler deux pièces.
- **Finitions** : `RACCORDBORD`, `CHANFREINBORD`, `COQUE`, `DEPOUILLE`, `EPAISSIR`, faces
  (`DECALERFACE`, `DEPLACERFACE`, `ROTATIONFACE`, `SUPPRFACE`, `COPIERFACE`).
- **Esquisser sur une face** : `ESQUISSE` place le plan de travail sur la face cliquée ;
  `GESTSCU` gère les repères (SCU).
- **Perçages** : `PERCAGE` (passage, lamé, fraisé, taraudé, inserts, écrous captifs), `RAPPELTROU`.
- **Tôlerie** : `TOLE`, `DEPLIER`. **Assemblages** : liaisons et `PILOTER`.
- **Mise en plan** : `MISEENPLAN` (vues projetées à arêtes cachées), `VUECOUPE`, `VUEDETAIL`,
  `NOMENCLATURE`.
- **Historique** : la palette Historique rejoue les étapes d'un solide avec de nouvelles valeurs.

## 12. Imprimer en 3D

1. Vérifiez la pièce : `VERIFSOLIDE` (solide valide et étanche), `IMPRIMABILITE` (parois trop fines,
   porte-à-faux, solides qui se chevauchent), `ESTIMATION` (masse, filament, coût, durée).
2. Exportez : `EXPORTSTL` ou `EXPORT3MF` ; finesse du maillage, unités (le fichier est en mm),
   réparation, un objet par solide pour le 3MF.
3. Visserie imprimée : jeu par côté réglable, plaquette de calibration (Pièces › Visserie),
   compensation des trous (`COMPTROU`), filetage réel calculé à l'export (`MODEFILETAGE`,
   `FILETAGEREEL`). `DECOUPEPLATEAU` coupe une pièce trop grande pour le plateau.

## 13. Rendu et images

`STYLEVISUEL` (Réaliste, Ombré, Filaire, Rayons X, Technique, Rendu, Photoréaliste), `MATERIAU` et
bibliothèque de matériaux, `TEXTURE`, `LUMIERE` / `LUMIERES`, `RENDU`, `RAYONS` (lancer de rayons),
`CAMERA`, `ANIMCHEMIN`, `CAPTURE`.

Style **Croquis** : dessin d'esquisse sur fond papier (profils épais, traits qui dépassent aux
coins, tremblé à main levée). `ARETES` règle les arêtes des styles Réaliste, Ombré et Croquis
(couleur, épaisseur, profils, dépassement, arêtes cachées). `SOLEIL` place le soleil réel d'après
le lieu, la date et l'heure : les ombres suivent l'heure en direct et un curseur de l'heure apparaît
dans la barre d'état (`REGLERSOLEIL` pour les scripts). `BROUILLARD` ajoute un brouillard de
profondeur (`REGLERBROUILLARD`). Les **onglets de scènes** en haut de la vue 3D rejoignent une vue
nommée par une transition animée, soleil et brouillard compris (clic droit : mettre à jour,
renommer, supprimer).

Dans `RAYONS` : préréglages (Intérieur jour, Intérieur nuit, Extérieur, Studio produit), effets
photo appliqués sans recalcul (éblouissement, vignettage, balance des blancs, contraste,
saturation), **Zone…** pour recalculer un seul détail, **Toutes les scènes…** pour une image par
scène dans un ZIP. `RAYONSDIRECT` lance le rendu interactif dans la vue. `CIELHDR` importe un ciel
`.hdr` / `.exr` (rotation, intensité). `EDITMATIERE` crée vos propres matériaux avec un aperçu sur
une sphère ; ils apparaissent dans la famille « Personnels ».

## 14. Échanger des fichiers

| Format | Lecture | Écriture |
|---|---|---|
| DWG | `OUVRIR`, `ATTACHER` (volumes 3D compris) | `ENREGDWG` |
| DXF | `OUVRIR`, `ATTACHER` | `EXPORTDXF`, `EXPORTDXFR12` |
| STEP, IGES | `IMPORTER` | `EXPORTSTEP` |
| STL, 3MF, OBJ, glTF | `IMPORTER` (maillages) | `EXPORTSTL`, `EXPORT3MF`, `EXPORTOBJ`, `EXPORTGLTF` |
| IFC (BIM) | `IMPORTER` | `EXPORTIFC`, `CLASSEIFC` |
| PDF, SVG | `ATTACHER` (PDF en fond) | `EXPORTPDF`, `IMPRIMERPRES`, `EXPORTSVG`, `NOTECALCUL` |
| Tableur | — | CSV (tableaux, métrés, déperditions…), **.xlsx** (`DQE`) |

`PAQUET` rassemble le dessin et ses fichiers liés ; `COMPARER` montre les différences avec une autre
version d'un dessin.

## 15. Module métier : génie climatique, plomberie, ventilation, électricité

Le module s'active dans **Outils › Options… › Module métier** : l'onglet et le menu **Métier**
apparaissent. Désactivé, il ne montre rien. Les objets métier sont des polylignes et des textes
ordinaires qui portent des données (épaisseur, U, consigne, diamètre, débit, circuit…) : ils
s'impriment et s'exportent comme les autres. `PROPMETIER` ou la palette Propriétés (section
**Métier**) modifient ces données.

### 15.1 Bâtiment et déperditions

1. `MUR` : cliquez les points de l'axe, `C` pour fermer. `P` règle épaisseur, hauteur, type de paroi
   (extérieur, sur local non chauffé, intérieur) et composition. `PAROI` crée des compositions
   (couches et isolants → coefficient U).
2. `PORTE`, `FENETRE`, `PORTEFENETRE` : cliquez sur le mur.
3. `LOCAL` : cliquez dans chaque pièce ; usage, consigne, hauteur, plancher, plafond, ventilation.
4. `CLIMAT` : département et altitude → température extérieure de base.
5. `DEPERDITIONS` : pertes pièce par pièce (transmission, renouvellement d'air, relance) ; tableau,
   détail paroi par paroi, CSV.

### 15.2 Chauffage : émetteurs

`EMETTEURS` choisit l'émetteur de chaque pièce d'après ses déperditions, majorées d'une marge :

- **Radiateurs à panneaux** : type (11, 21, 22, 33), hauteur (300 à 900 mm) ; la longueur la plus
  courte qui couvre le besoin est retenue (plusieurs radiateurs identiques si un seul ne suffit pas).
  La puissance catalogue à Δθ 50 K est corrigée selon le régime d'eau (75/65, 70/55, 55/45, 45/35).
- **Plancher chauffant** : densité de flux, température de surface (28 °C au plus, 33 °C en salle
  d'eau), pas de pose, longueur de tube et nombre de boucles (100 m au plus).

L'étiquette de chaque pièce affiche l'émetteur ; le tableau donne puissances et débits d'eau.

### 15.3 Plomberie et ventilation

- `TUYAU` : réseau (`R` : eau froide, eau chaude, bouclage, chauffage aller / retour, eaux usées,
  eaux vannes, eaux pluviales, gaz), matériau et diamètre (`P`). Les évacuations prennent leur pente
  toutes seules ; `PENTE` la modifie. Commencez sur un tuyau existant pour vous y raccorder.
- `GAINE` : gaine de ventilation 3D, ronde (Ø80 à Ø630) ou rectangulaire (largeur × hauteur), réseau
  (soufflage, reprise, extraction, air neuf, rejet), hauteur d'axe (2 400 mm par défaut, en faux
  plafond). Un point de départ sur une gaine existante fait un piquage. `V` monte ou descend.
- `RACCORDS` liste et repère les coudes (angle normalisé), tés, réductions, manchons, croix et
  **transitions** rond / rectangulaire des tuyaux et des gaines.
- `MAQUETTE3D` construit les volumes : murs percés de leurs ouvertures, tuyaux, gaines (coudes
  fermés, réductions et transitions modélisées), chemins de câbles.

### 15.4 Dimensionner les réseaux

`DIMENSIONNER` (Entrée = tous les tuyaux et gaines) :

1. **Débit** (`D`) : saisi directement, ou calculé d'après la **puissance** transportée pour le
   chauffage (Q = P / 1,163·Δθ), ou d'après les **points de puisage** desservis pour l'eau
   sanitaire (débits de base et simultanéité 0,8/√(n−1)). Il est enregistré sur l'objet.
2. Le calcul donne la vitesse, les pertes de charge linéaires (Pa/m), les pertes singulières des
   raccords trouvés sur l'objet, la perte totale et le **diamètre conseillé** : le plus petit de la
   série qui respecte 2 m/s en eau sanitaire, 1 m/s et 150 Pa/m en chauffage, 4 m/s et 1 Pa/m en
   gaines (5 m/s en air neuf et rejet).
3. **Appliquer** (`A`) prend les sections conseillées. **Tableau** (`T`) pose le tableau ou écrit un
   CSV.

Les évacuations sont vérifiées par leur capacité à mi-hauteur (Manning-Strickler, selon la pente) ;
Ø100 au moins pour les eaux vannes. Le gaz n'est pas traité (règles propres).

### 15.5 Électricité

`APPAREIL` (prises, points lumineux, interrupteurs, tableau, radiateurs, chauffe-eau, VMC, RJ45, TV),
`CIRCUIT` (affectation, option Auto), `CIRCUITS` (contrôle NF C 15-100 : sections, calibres,
nombre de points, différentiels, chutes de tension, équipement des pièces), `UNIFILAIRE` (schéma),
`CHEMINCABLE`. `IMPLANTATION` donne, pour chaque pièce créée avec `LOCAL`, les équipements à poser
(électricité, bouches VMC, entrées d'air, émetteurs) avec leur hauteur et leur emplacement, et
contrôle ce qui est posé ; l'assistant IA s'en sert avec l'outil `xylform_implantation`.

#### Lire un plan d'architecte et l'équiper automatiquement

Le menu **Implantation** (module métier actif) reprend tout le parcours dans l'ordre : chaque entrée
lance son étape, de l'installation de la bibliothèque à l'impression. Sa première entrée, comme
`IMPLANTATION` option **Guide** (`G`) ou le bouton **Guide** de l'onglet Métier, ouvre le guide pas
à pas **Implantation : du plan DWG à la présentation imprimée**, qui vérifie chaque étape dans le
dessin.

0. Une seule fois : installez votre bibliothèque de symboles avec `BIBLIOIMPORT` (fichier `.xlib`,
   ou blocs d'un DWG/DXF). Elle reste sur cet ordinateur ; l'implantation pose alors vos symboles.
1. Ouvrez le plan DWG ou DXF de l'architecte (ou attachez-le en fond de plan), module métier actif.
   Plan reçu en **PDF** (1.35) : `IMPORTERPDF` (menu Fichier ou Implantation) reprend les traits, les
   arcs et les textes d'un PDF vectoriel exporté par un logiciel de dessin, rangés par calque si le
   PDF en a (sinon par épaisseur et couleur de trait, « PDF-Traits 0,30 mm 000000 », et les textes
   sur **PDF-Textes** ; `DETECTERPLAN` choisit alors les murs parmi les traits épais), à l'échelle réelle : l'échelle écrite sur
   le plan (« 1:50 ») est proposée, un nombre la remplace (100 pour 1:100) et **Auto** essaie 1:20 à
   1:200 et garde celle où les pièces se lisent le mieux. Pour un PDF de plusieurs pages, la page est
   demandée. Un PDF scanné n'a pas de traits : il se pose seulement en fond de plan (`ATTACHER`).
   Sur un plan d'immeuble, l'escalier et le couloir sans nom sont reconnus comme **parties
   communes** (« Escalier », « Circulation ») et ne sont pas équipés comme un logement.
2. `DETECTERPLAN` lit le plan :
   - **murs** : paires de traits parallèles (4,5 à 50 cm) sur les calques de murs, reconnus par leur
     nom (MUR, CLOISON, VOILE, WALL…) ; les parois accolées (mur + doublage) font un seul mur. Si les
     calques ne sont pas reconnus, l'option **Calques** (`C`) permet de les désigner ;
   - **portes** (arc de débattement ou traits du calque des portes), **fenêtres** (traits dans la
     baie) et **passages** (baie sans menuiserie) ;
   - **pièces** : contours fermés au droit des ouvertures (le vantail d'une porte ferme aussi la
     pièce quand la cloison est trop courte pour être reconnue), noms lus sur le plan (« Séjour »,
     « Chambre 2 », « SDB », « Dégt »…), usage déduit du nom, aire comparée à celle écrite sur le
     plan. Si le plan a un calque d'**étiquettes de pièces** (AREA, ROOM, PIECE, LOCAL…), seuls ses
     textes nomment les pièces : les noms d'appareils (« WC suspendu », « Douche 120x90 ») ne s'en
     mêlent plus. Une pièce coupée par un trait isolé (limite de carrelage, bord de receveur) est
     réunie quand l'aire écrite sur le plan le confirme. Balcons, loggias et terrasses sont écartés ;
   - **unité** : mm, cm ou m, devinée d'après le plan (option **Unité** pour l'imposer) ; les unités
     du dessin sont réglées en conséquence.
   Le résultat est en couleur : murs extérieurs en rouge, intérieurs en bleu, portes en violet,
   fenêtres en cyan, pièces par usage, **pièces sans nom en orange**. Choisissez une zone (deux
   coins) quand le fichier contient plusieurs plans.
3. Vérifiez et corrigez : `LOCAL` dans une pièce pour la renommer ou changer son usage, `MUR`,
   `PORTE`, `FENETRE` pour compléter, `EFFACER` pour retirer. Relancer `DETECTERPLAN` remplace la
   lecture précédente.
4. `IMPLANTERAUTO` pose ce qui manque dans chaque pièce selon les règles d'`IMPLANTATION` :
   commandes à côté des portes, émetteur sous la fenêtre, entrée d'air sur la menuiserie, bouche
   d'extraction dans l'angle le plus éloigné de la porte, TV et RJ45 ensemble, prises du plan de
   travail regroupées, autres prises réparties sur le pourtour, point lumineux et DAAF au plafond ;
   puis le tableau, le DAAF et les circuits spécialisés du logement. Les symboles viennent de vos
   bibliothèques (`BIBLIO`), sinon du module métier. Option **Électricité** ou **CVC** pour n'équiper
   qu'un métier. `IMPLANTATION` `C` liste ensuite ce qui reste à compléter.
5. `BIBLIONOMENCLATURE` pose la légende des symboles, `MISEENPAGE` crée la présentation (format,
   échelle, cartouche avec `CARTOUCHE`), `IMPRIMERPRES` l'imprime ou l'enregistre en PDF.

La lecture dépend de la qualité du plan : calques mélangés, murs dessinés en un seul trait ou
textes des pièces absents demandent des corrections à la main.

#### Chemins de câbles fil et dalle marine

`CHEMINCABLE` trace un chemin par son axe, à la hauteur de pose (2 500 mm par défaut). Deux
familles, avec les formats courants du marché :

| Famille | Hauteurs d'aile (mm) | Largeurs (mm) | Coudes |
| --- | --- | --- | --- |
| **Dalle marine** (tôle perforée 0,75 mm, emboîtement mâle/femelle) | 25, 50, 100 | 50 à 600 (500 au plus en hauteur 25) | préfabriqués 15°, 30°, 45°, 90°, rayon intérieur 100 mm |
| **Fil** (treillis soudé, maille 50 × 100 mm) | 30, 54, 80, 105, 150 | 50 à 600 selon la hauteur | façonnés sur chantier, petit rayon (50 mm) |

Options au cours du tracé : `F` famille, `O` format (`300x50`), `R` rayon intérieur des coudes
(`0` = angles vifs), `P` tous les réglages, dont **Angles des coudes du catalogue** (coché : la
direction ne change que de 15°, 30°, 45° ou 90° en dalle, de 45° ou 90° en fil), `N` **changement
de niveau** (nouvelle hauteur de pose : le chemin continue plus haut ou plus bas), `U` annuler le
dernier point. Les coudes sont dessinés arrondis en plan. Partir d'un point situé sur un chemin
existant reprend sa hauteur et sa famille : c'est un **té**.

`RACCORDS` liste et repère les coudes (angle du catalogue ou « hors catalogue, à façonner »), tés,
croix, réductions, changements de niveau montants ou descendants, éclisses entre deux chemins
jointifs et embouts des bouts libres. `METRES` et `DQE` comptent la longueur développée par format,
les éléments droits de 3 m, les éclisses de jonction et tous ces raccords. `MAQUETTE3D` modélise la
dalle en tôle pliée en U et le fil en treillis (fils longitudinaux et fils en U), coudes compris,
avec une pièce verticale à chaque changement de niveau. `PROPMETIER` (ou un clic sur le chemin)
change la famille, le format, le rayon des coudes ; un format hors catalogue est noté « sur mesure ».

### 15.6 Détecter les conflits

`CONFLITS` compare en 3D tous les réseaux (tuyaux, gaines, chemins de câbles) :

- deux réseaux **trop proches** (écart minimal réglable, 20 mm par défaut) ; deux réseaux raccordés
  ne sont pas signalés ;
- un réseau **dans l'épaisseur d'un mur** ;
- un réseau contre une **poutre** ou un **poteau** : solides dont le nom ou le calque contient
  « poutre » ou « poteau », ou classés poutre / poteau en IFC ;
- les **traversées de murs** : ce ne sont pas des conflits mais des **réservations** à prévoir ; leur
  diamètre (encombrement + écart, arrondi au centimètre) est noté.

Les conflits sont cerclés en rouge (calque Métier-Conflits, repères C1, C2…) et les réservations en
orange (Métier-Réservations) ; relancer la commande remplace les repères. Le tableau donne la
position de chacun.

### 15.7 Métré et devis quantitatif (DQE)

`METRES` donne les quantités : murs, menuiseries, pièces, tuyaux par réseau et diamètre, raccords,
gaines et leurs raccords, chemins de câbles, appareils.

`DQE` en fait un **devis quantitatif estimatif** :

1. **Prix** (`P`) : saisissez les prix unitaires HT. Ils sont gardés sur cet ordinateur et repris pour
   tous les dessins (même désignation = même prix).
2. **Tva** : 0, 5,5, 10 ou 20 %.
3. **Xlsx** (`X`) : classeur tableur avec une feuille DQE (lots numérotés 1.1, 1.2…, quantités, prix,
   totaux en **formules** : changez un prix dans le tableur, tout se recalcule) et une feuille Métré.
   **Csv** et **Tableau** donnent la même chose en texte ou dans le dessin.

### 15.8 Schémas de principe et note de calcul

- `SCHEMAPRINCIPE` dessine dans le plan (groupe sur le calque Métier-Schémas) :
  **Chauffage** : générateur (chaudière ou pompe à chaleur selon le régime), collecteur aller /
  retour, un émetteur par pièce avec puissance et débit ; **Ventilation** : caisson simple ou double
  flux (double flux dès qu'une gaine de soufflage existe), bouches d'extraction des pièces humides
  (débits usuels du logement : cuisine 105, salle de bains 30, WC 15 m³/h, ou le débit de la pièce)
  et de soufflage des pièces sèches.
- `NOTECALCUL` écrit une **note de calcul PDF** (A4, en-tête, pages numérotées) : hypothèses et
  méthodes, déperditions par pièce et par paroi, émetteurs, dimensionnement des réseaux, circuits
  électriques, conflits et réservations, schémas de principe, métré. Cochez les parties voulues ;
  seules celles qui ont des données sont imprimées. Titre, projet et auteur viennent de `PROPSDESSIN`.

> Les valeurs climatiques, les règles électriques, les puissances de radiateurs et les critères de
> dimensionnement sont des valeurs usuelles résumées : elles aident à concevoir mais ne remplacent
> pas les normes, DTU et catalogues des fabricants pour un dossier réel.

### 15.9 Bassins et composants techniques (aquatechnique)

- `BASSIN` crée un bassin (rectangle, rond ou contour dessiné) : paroi et fond en béton, sur le
  calque BASSIN. `EQUIPBASSIN` (menu **Insertion › Bassin et composants techniques**) pose un
  équipement générique paramétrique : bonde de fond, skimmer, buse de refoulement, pompe, filtre,
  stérilisateur UV, diffuseur d'air, pompe à air. Ses cotes (diamètre, DN, débit, puissance…) se
  changent ensuite avec `MODIFCOMPOSANT` ou le bouton **Modifier…** des Propriétés.
- Chaque équipement est un **composant** : identifiant unique, catégorie, référence, fabricant, DN,
  débit, puissance, prix et champs libres (`PROPTECH`, ou directement dans les Propriétés). Tout
  solide 3D peut devenir un composant. `CATEGORIES` gère vos catégories (couleur, champs proposés).
- **Points de raccordement** : position, direction et diamètre (`POINTRACCORD` : sur une face, à un
  point, lister, retirer). Les raccords PVC de la bibliothèque ont déjà les leurs.
- `RACCORDER` emboîte deux points (DN et sens de l'eau contrôlés), `ASSEMBLERAUTO` raccorde tout un
  groupe d'un coup, `RELIERTUYAU` tire un tube entre deux points éloignés, `RELATION` note un lien
  libre (alimente, commande…), `ECLATER` écarte l'assemblage (vue éclatée) puis le rétablit.
- `EAU` remplit le bassin jusqu'au niveau voulu et donne le **volume** et le **temps de
  renouvellement** (débit des pompes). Les options Animation, Circulation et Bulles animent la
  surface, les jets des buses, l'aspiration et les bulles des diffuseurs dans la vue 3D. Les pertes
  de charge ne sont pas calculées.
- `LISTECOMPOSANTS` liste les composants, ou les écrit en CSV ou en JSON. L'export IFC garde les
  propriétés et les raccordements de chaque composant.

## 16. Scripts et intelligence artificielle

- `SCRIPT` exécute un fichier de commandes (`.xscr`) : une commande par ligne, objets nommés
  (`plaque = BOITE …`, puis `$plaque`), variables et boucles. La fiche [scripts-ia.md](scripts-ia.md)
  sert de consigne à une IA qui écrit le script.
- `MCP` (version bureau) relie un assistant IA compatible MCP qui dessine directement. Il voit aussi
  vos bibliothèques (liste, recherche, fiche d'un symbole), y pose des symboles et des pièces 3D,
  en ajoute ou en importe (fichier ou dossier désigné par son chemin). Une **suppression** demandée
  par l'assistant (bibliothèque, gabarit, composant) affiche toujours la fenêtre de confirmation :
  c'est vous qui répondez.
- Dans un script, les fenêtres d'une commande se remplissent sur sa ligne avec `clé=valeur`
  (`BIBLIOAJOUTER $piece 0,0 nom="Coude 45" onglet=CVC`), les fichiers avec `fichier="C:\…"` ou
  `dossier="C:\…"`.
- L'assistant peut aussi lire un plan et l'équiper : `DETECTERPLAN "" G` (lecture gardée) puis
  `IMPLANTERAUTO T` et le contrôle `IMPLANTATION`. Sans fenêtre, `PASAPAS` écrit le guide choisi
  et l'état de chaque étape dans la ligne de commande.
- `QUESTION` ou `F1` : aide par questions hors ligne ; l'**assistant IA** facultatif répond aux
  questions libres avec votre propre clé (rien du dessin n'est envoyé).

## 17. Raccourcis clavier

| Touche | Action |
|---|---|
| F1 | Aide et questions |
| F2 | Historique de la ligne de commande |
| F3 / F7 / F8 / F9 / F10 / F12 | Accrochages / grille / ortho / résolution / polaire / saisie dynamique |
| Entrée, Espace, clic droit court | Valider, terminer, répéter la commande |
| Échap | Annuler la commande, puis vider la sélection |
| Suppr | Effacer la sélection |
| Ctrl+Z / Ctrl+Y | Annuler / rétablir |
| Ctrl+N / Ctrl+O / Ctrl+S | Nouveau / ouvrir / enregistrer |
| Ctrl+C / Ctrl+X / Ctrl+V | Copier / couper / coller |
| Ctrl+A | Tout sélectionner |
| Ctrl+1 | Palette Propriétés |
| Ctrl+0 | Écran épuré |
| Ctrl+Tab | Dessin suivant |

## 18. En cas de souci

| Problème | Solution |
|---|---|
| Une commande est introuvable | `F1` et tapez ce que vous voulez faire ; les commandes du module métier n'existent que s'il est activé (`OPTIONS`) |
| L'extrusion donne une surface | Le profil n'est pas fermé ou pas plan : `JOINDRE`, `CONTOUR`, `EDITPOLY`, `APLANIR` |
| Un calcul 3D est trop long | Échap ou bouton **Arrêter** : le noyau 3D redémarre et recharge les solides |
| Le dessin est lent (gros DWG) | Gelez les calques inutiles, attachez le DWG en fond de plan plutôt que de l'ouvrir |
| `LOCAL` ne trouve pas la pièce | Les murs doivent fermer la pièce (jonctions en onglet) ; cliquez bien à l'intérieur |
| `DIMENSIONNER` ne conseille rien | Le débit n'est pas renseigné : option **Débit** |
| `CONFLITS` ignore une poutre | Nommez le solide ou son calque « poutre » / « poteau », ou classez-le avec `CLASSEIFC` |
| Windows bloque l'installateur | **Informations complémentaires** puis **Exécuter quand même** |

---

## Index des commandes

<!-- INDEX-DEBUT : généré, ne pas modifier à la main -->

367 commandes, rangées par menu. Les commandes marquées ◆ appartiennent au module métier (Outils › Options › Module métier).

### Fichier

| Commande | Alias | Rôle |
|---|---|---|
| `ATTACHER` | `XATTACH`, `XA`, `ATTACHERX`, `FONDPLAN` | Attache un DWG, DXF, PDF ou une image comme fond de plan (non modifiable) |
| `CAPTURE` | `PNG`, `PNGOUT` | Enregistre une image PNG du viewport |
| `CARTOUCHE` | `CARTOUCHES`, `CADRE` | Cartouche des présentations : modèle à champs (modifiable par MODIFBLOC), bloc du dessin au choix, valeurs par feuille |
| `COMPARER` | `COMPARAISON`, `COMPAREDESSINS`, `DIFF` | Compare le dessin à une autre version (.xcad, .dxf, .dwg) : objets ajoutés sélectionnés, objets retirés recopiés en rouge sur un calque à part |
| `ENREG` | `QSAVE`, `ENR` | Enregistre le dessin (Ctrl+S) |
| `ENREGDWG` | `DWGOUT`, `EXPORTDWG`, `EDWG` | Enregistre une copie du dessin au format DWG 2000 |
| `ENREGGABARIT` | `ENREGISTRERGABARIT`, `SAVEASTEMPLATE`, `NOUVEAUGABARIT` | Enregistre le dessin actif comme gabarit (calques, styles, cartouche, présentations, propriétés), proposé par NOUVEAU et GABARITS |
| `ENREGSOUS` | `ES` | Enregistre le dessin sous un autre nom (Ctrl+Maj+S) |
| `ENREGTOUT` | `ENRTOUT` | Enregistre tous les dessins modifiés |
| `EXPORT3MF` | `E3MF` | Exporte les solides en 3MF (unités, couleurs, objets) |
| `EXPORTDXF` | `DXFOUT`, `EDXF` | Exporte le dessin en DXF 2000 (blocs, textes multilignes, cotes, hachures) |
| `EXPORTDXFR12` | `DXFR12` | Exporte le dessin en DXF R12 (ancien format, objets simples) |
| `EXPORTGLTF` | `GLTFOUT`, `EGLTF`, `EXPORTGLB` | Exporte les volumes en glTF binaire (.glb) avec leurs couleurs : visionneuses web, réalité augmentée, moteurs 3D |
| `EXPORTIFC` | `IFCOUT`, `EIFC`, `EXPORTBIM` | Exporte les solides en IFC pour les logiciels BIM (murs, dalles, poteaux… avec calques, matériaux et dimensions) |
| `EXPORTOBJ` | `OBJOUT`, `EOBJ` | Exporte les volumes en OBJ (un objet par corps, couleurs par sommet), lu par les logiciels de rendu et de modélisation |
| `EXPORTPDF` | `PDF`, `PDFOUT`, `TRACER`, `PLOT` | Exporte une mise en plan (ou le dessin 2D) en PDF vectoriel à l’échelle |
| `EXPORTSTEP` | `STEPOUT`, `ESTEP` | Exporte les solides en STEP (B-rep exact) |
| `EXPORTSTL` | `STLOUT`, `ESTL` | Exporte les solides en STL pour l’impression 3D |
| `EXPORTSVG` | `SVGOUT` | Exporte la vue de dessus en SVG (impression, découpe laser) |
| `FERMER` | `FERMERDESSIN` | Ferme le dessin courant (Ctrl+F4) |
| `FERMERTOUT` |  | Ferme tous les dessins ouverts |
| `GABARITS` | `GABARIT`, `NOUVEAUDEPUIS`, `NEWFROMTEMPLATE` | Gabarits de dessin : nouveau dessin à partir d’un gabarit, gabarit par défaut, importer / exporter (.xtpl), supprimer |
| `GESTMEP` | `GESTIONMISEENPAGE`, `GESTIONNAIREMEP`, `PAGESETUP` | Gestionnaire de mise en page : créer, renommer, dupliquer, supprimer les présentations et régler leur impression (papier, orientation, zone, échelle ou ajustement, centrage, épaisseurs, style de tracé) ; enregistré avec le dessin |
| `IMPORTER` | `IMP` | Insère un fichier DXF, DWG, STEP, IGES, STL, 3MF, OBJ ou IFC dans le dessin |
| `IMPORTERPDF` | `PDFVECTEUR`, `LIREPDF`, `PDFPLAN`, `PDFENDESSIN` | Plan PDF vectoriel en objets du dessin : traits, arcs et textes à l’échelle réelle (1:50, 1:100 ou Auto), par calque si le PDF en a ; DETECTERPLAN le lit ensuite |
| `IMPRIMERPRES` | `PRESPDF`, `IMPPRES` | Imprime ou exporte en PDF une présentation ou toutes les présentations du dessin |
| `INDICES` | `INDICESREVISION`, `TABLEAUREVISIONS`, `TABLEAUINDICES` | Indices de révision du cartouche : ajouter un indice (A, B, C… avec date, modification, auteur), modifier ou supprimer le dernier ; tableau au-dessus du cartouche des présentations, champ INDICE mis à jour |
| `MISEENPAGE` | `PRESENTATIONPAGE`, `NOUVPRES`, `PAGE`, `LAYOUT` | Nouvelle présentation : feuille A4 à A0 avec cadre, cartouche et vues du dessin à l’échelle (vue de l’écran, tout le dessin ou fenêtre), à imprimer ou exporter en PDF |
| `MISEENPLAN` | `MEP`, `VUESBASE`, `VIEWBASE`, `PLAN2D` | Mise en plan : vues 2D (face, dessus, côtés, iso) cotables générées depuis la 3D, cadre et cartouche |
| `NOUVEAU` | `NV`, `QNEW` | Nouveau dessin dans un nouvel onglet, à partir du gabarit par défaut (Ctrl+N ; GABARITS pour en choisir un autre) |
| `OUVRIR` | `OU` | Ouvre un dessin .xcad (ou .sebcad), DXF, DWG, STEP, IGES, STL, 3MF, OBJ ou IFC dans un nouvel onglet (Ctrl+O) |
| `PAQUET` | `PAQUETTRANSMISSION`, `TRANSMETTRE` | Paquet de transmission : un ZIP avec le dessin, une copie DXF, le PDF des présentations, les images des fonds de plan et un rapport |
| `PROJET` | `PROJECT`, `BARREPROJET` | Affiche ou masque la barre Projet à gauche (arborescence du projet partagé) |
| `PROJETFDP` | `PRFDP`, `PROJETLIER` | Attache un autre plan du projet comme fond de plan lié (mis à jour quand ce plan change) |
| `PROJETFERMER` | `PRFERMER` | Ferme le projet partagé et ses plans ouverts (les verrous sont rendus) |
| `PROJETINFO` | `PRINFO` | Arborescence du projet, plans verrouillés et personnes connectées |
| `PROJETMAJFDP` | `PRMAJFDP` | Met à jour les fonds de plan liés à des plans du projet qui ont changé |
| `PROJETNOUVEAU` | `PRNOUVEAU` | Crée un projet partagé dans un dossier (réseau ou NAS) : Plans Archi, Plan Elec, Plan CVC… |
| `PROJETOPTIONS` | `PROPTIONS` | Options des projets partagés : nom affiché sur les verrous, rechargement des plans en lecture seule, sauvegardes automatiques |
| `PROJETOUVRIR` | `PROUVRIR` | Ouvre un projet partagé (dossier qui contient projet.json) ; plusieurs personnes peuvent l’ouvrir en même temps |
| `PROJETPLAN` | `PRPLAN` | Ouvre un plan du projet par son chemin (ex. Plan Elec/Elec1) : verrouillé pour vous, ou en lecture seule s’il est pris |
| `PROJETRENTRER` | `PRRENTRER` | Rentre le projet sorti : les plans de la sauvegarde rapportée remplacent ceux du bureau (anciens dans la corbeille) |
| `PROJETRESTAURER` | `PRRESTAURER` | Restaure une sauvegarde de projet (.xprojet) dans un nouveau dossier et l’ouvre |
| `PROJETSAUVER` | `PRSAUVER`, `PROJETSAUVEGARDER` | Sauvegarde tout le projet (arborescence et plans) dans un seul fichier .xprojet |
| `PROJETSORTIR` | `PRSORTIR` | Sort le projet pour travailler hors du bureau : sauvegarde à emporter, plans en lecture seule pour les autres jusqu’au retour |
| `PROPSDESSIN` | `PROPRIETESDESSIN`, `PROPDESSIN`, `INFOSDESSIN` | Propriétés du dessin (titre, projet, client, auteur, indice…) : valeurs des champs du cartouche et des textes |
| `PURGER` | `PU` | Supprime les calques vides |
| `RECUPDESSIN` | `RECUPERER`, `RECOVER` | Récupère les copies de secours (sauvegarde automatique), chacune dans un onglet |
| `STYLESTRACE` | `STYLETRACE`, `STYLESIMPRESSION`, `CTB`, `STB` | Styles de tracé : noir et blanc, couleurs, niveaux de gris, ou vos styles (par calque : ne pas imprimer, tramé, noir, épaisseur) |
| `TEMPSSAUV` | `SAUVAUTO` | Sauvegarde automatique : intervalle en minutes (0 = désactivée) |

### Édition

| Commande | Alias | Rôle |
|---|---|---|
| `ANNULER` | `U` | Annule la dernière commande |
| `COLLERORIG` |  | Colle le presse-papiers aux coordonnées d’origine |
| `COLLERPP` | `CTRLV` | Colle le presse-papiers (Ctrl+V) |
| `COPIERBASE` | `CTRLMAJC` | Copie avec point de base dans le presse-papiers (Ctrl+Maj+C) |
| `COPIERPP` | `CTRLC` | Copie les objets dans le presse-papiers (Ctrl+C) |
| `COUPERPP` | `CTRLX` | Coupe les objets vers le presse-papiers (Ctrl+X) |
| `EFFACER` | `E`, `EF`, `DELETE` | Supprime des objets |
| `RECHERCHER` | `CHERCHER`, `REMPLACER` | Recherche (et remplace) du texte dans les textes et les cotes |
| `RETABLIR` | `RET` | Rétablit la commande annulée |
| `SELECTRAPIDE` | `QS`, `SELRAPIDE` | Sélection rapide par type, calque, couleur ou texte |
| `SELECTSIMILAIRE` | `SELSIM` | Sélectionne tous les objets de même type et de même calque |
| `TOUTSEL` | `TS`, `AI_SELALL` | Sélectionne tous les objets (Ctrl+A) |

### Vue

| Commande | Alias | Rôle |
|---|---|---|
| `AFFICHERTOUT` | `UNHIDE`, `UNISOLATE`, `AFFICHER` | Réaffiche les objets masqués ou isolés |
| `ANIMCHEMIN` | `ANIMATIONCHEMIN`, `VISITE`, `PARCOURS` | Animation de caméra le long d’un chemin (ligne, polyligne, polyligne 3D, spline, arc) : visite d’un bâtiment, tour d’un objet ; aperçu, vidéo WebM ou GIF |
| `CAMERA` | `CAM`, `POINTDEVUE` | Caméra : position de l’œil et point visé, enregistrée comme vue nommée (scène) en perspective |
| `ISOLER` | `ISOLATE`, `ISO` | N’affiche que les objets choisis |
| `LUMIERES` | `AMBIANCE`, `ECLAIRAGE`, `GESTLUMIERES` | Lumières et ambiance du rendu réaliste : couleur, intensité, environnement, exposition, aperçu en direct |
| `MASQUEROBJETS` | `MASQUER`, `HIDE` | Masque les objets choisis (œil du Navigateur) |
| `PAN` | `P` | Panoramique |
| `PRESENTATION` | `DIAPORAMA`, `PRES` | Mode Présentation : enchaîne les scènes en plein écran avec des transitions animées |
| `RAYONS` | `LANCERRAYONS`, `RENDUPHOTO`, `RENDURAYONS`, `PATHTRACE` | Rendu photoréaliste par lancer de rayons : lumière globale, reflets et réfractions physiques, ombres douces, image qui s’affine |
| `REGEN` | `RE`, `REGENALL` | Régénère l’affichage |
| `RENDU` | `REN`, `IMAGERENDU` | Image de rendu réaliste (matériaux, reflets, ombres) en PNG haute définition |
| `VUESNOMMEES` | `VN`, `SCENES`, `SCENE` | Vues nommées (scènes) : enregistre et rappelle un cadrage avec sa projection, son style, les calques visibles et la coupe active |
| `ZOOM` | `Z` | Agrandit ou réduit la vue (Étendu, Fenêtre, facteur) |

### Insertion

| Commande | Alias | Rôle |
|---|---|---|
| `AJOUTSYMBOLE` | `NOUVEAUSYMBOLE` | Ajoute des objets du dessin à vos symboles (onglet « Mes symboles » de la palette Bibliothèques) |
| `ASSEMBLERAUTO` | `ASSEMBLAGEAUTO`, `AUTOASSEMBLAGE` | Assemblage automatique : les composants choisis se raccordent entre eux par leurs points libres de même diamètre |
| `BASSIN` | `CUVE`, `NOUVEAUBASSIN` | Bassin à parois : rectangle, rond ou contour fermé, profondeur et épaisseurs (l’eau se remplit ensuite avec EAU) |
| `CATEGORIES` | `CATEGORIE`, `CATEGORIESCOMPOSANTS` | Catégories personnalisées des composants : nom, couleur et champs proposés |
| `CHAMP` | `INSERERCHAMP`, `CHAMPS` | Texte à champ : titre, auteur, indice, date, nom du fichier… mis à jour tout seul (code %<NOM>% aussi utilisable dans tout texte) |
| `CONTRAINTE3D` | `ASSEMBLAGE`, `COAXIAL`, `CONTRAINDRE3D`, `POSITIONNER` | Contraintes d’assemblage : plaquer deux faces, les aligner, mettre deux axes en coïncidence ou insérer (axe + appui) ; la première pièce désignée se déplace |
| `DEFATT` | `ATT`, `ATTRIBUT`, `DEFATTRIBUT` | Définition d’attribut : texte variable d’un bloc (n° de pièce, puissance, référence…), demandé à chaque insertion et extrait par EXTRATTRIB |
| `EAU` | `NIVEAUEAU`, `REMPLIRBASSIN`, `ANIMEREAU` | Eau d’un bassin : remplissage au niveau voulu, volume et temps de renouvellement, animation de la circulation et des bulles |
| `ECLATER` | `VUEECLATEE`, `ECLATE` | Vue éclatée : écarte les pièces d’un assemblage (Rétablir les remet en place) |
| `EQUIPBASSIN` | `EQUIPEMENTBASSIN`, `COMPOSANTBASSIN` | Pose un équipement de bassin réglable (bonde, skimmer, buse, pompe, filtre, UV, diffuseur, pompe à air) avec ses points de raccordement |
| `EXTRATTRIB` | `EATTEXT`, `EXTRACTION`, `DATAEXTRACTION`, `NOMENCLATUREBLOCS` | Extraction des attributs et comptage des blocs : tableau CSV (tableur), une ligne par copie ou par valeurs identiques |
| `INSERER` | `I`, `INSERERBLOC` | Pose une copie liée d’un bloc : point, échelle, rotation |
| `INSERERPIECE` |  | Insère la pièce réglée dans la bibliothèque |
| `LIAISON` | `JNT`, `ASSEMBLER` | Assemblage : liaison pivot ou glissière entre des corps (charnière, couvercle, tiroir…) |
| `LISTECOMPOSANTS` | `NOMENCLATURECOMPOSANTS`, `EQUIPEMENTS` | Liste des composants techniques (identifiant, catégorie, propriétés, points, raccordements) ; export CSV ou JSON |
| `LUMIERE` | `LAMPE`, `NOUVELLELUMIERE` | Pose une source de lumière (ampoule, projecteur ou soleil) réglable en couleur et en intensité |
| `MESCOMPOSANTS` | `MCO`, `BIBLIOBLOCS`, `COMPOSANTS` | Mes composants : vos symboles de la bibliothèque (ajouter un bloc du dessin, insérer, supprimer) |
| `MODIFATT` | `ATE`, `EATTEDIT`, `MODIFATTRIBUTS` | Modifie les valeurs des attributs d’une copie de bloc (double-clic aussi) |
| `MODIFCOMPOSANT` | `COTESCOMPOSANT`, `MODIFEQUIPEMENT` | Modifie les cotes d’un équipement du catalogue (reconstruit à la même place, identifiant et propriétés gardés) |
| `POINTRACCORD` | `PORT`, `RACCORDEMENT`, `POINTRACCORDEMENT` | Ajoute (ou retire) un point de raccordement sur un solide : position, direction, diamètre et nature |
| `POLY3D` | `P3D`, `POLYLIGNE3D` | Polyligne 3D : segments droits entre des points quelconques de l’espace (tuyauteries, chemins de balayage, trajectoires de caméra) |
| `PROPTECH` | `FICHETECHNIQUE`, `IDENTIFIANT`, `PROPRIETESTECHNIQUES` | Propriétés techniques d’un composant 3D : identifiant unique, catégorie, référence, fabricant, DN, débit, puissance, prix et champs libres |
| `RACCORDER` | `RACCORDERPOINTS`, `EMBOITER` | Raccorde deux composants par leurs points de raccordement : le premier vient se placer sur le second (diamètres égaux) |
| `REFEXT` | `XREF`, `XR`, `ER`, `FONDSDEPLAN` | Ouvre la palette de gestion des fonds de plan |
| `RELATION` | `RELATIONS`, `LIEN` | Relation entre deux objets (alimente, commande, contenu dans…) ; Lister montre les relations d’un composant |
| `RELIERTUYAU` | `RELIER`, `TUYAUENTREPOINTS` | Tuyau entre deux points de raccordement (tracé droit ou à angles droits), raccordé aux deux bouts |
| `SYMBOLES` | `PALETTEOUTILS`, `TOOLPALETTE`, `SYM` | Vos symboles : onglet « Mes symboles » de la palette Bibliothèques (depuis la 1.18.0, une seule bibliothèque) |
| `TEXTE` | `TX`, `DT`, `DTEXT` | Crée du texte sur une ligne |
| `TEXTE3D` | `T3D`, `GRAVER`, `EMBOSSER` | Texte en relief : posé sur le plan de travail, gravé dans une face ou embossé sur une face |
| `TEXTEFLIP` | `FLIP`, `TEXTE3DFLIP`, `AMBIGRAMME` | Texte 3D « flip » : un volume qui lit un mot de face et un autre vu de côté (à 90°), ou deux mots lus à −45° et +45° (digraphe), à imprimer en 3D |
| `TEXTEM` | `MT`, `T`, `TEXTEMULTI`, `TEXTEMULTILIGNE` | Crée un texte multiligne dans un cadre (retour à la ligne, gras, italique, souligné, masque) |

### Bibliothèques

| Commande | Alias | Rôle |
|---|---|---|
| `BIBLIO` | `BIBLIOTHEQUES`, `PALETTEBIBLIO` | Palette Bibliothèques : vos symboles rangés dans vos onglets (électricité, CVC, symboles à vous…), variantes, favoris, récents, glisser-déposer sur le dessin |
| `BIBLIOAJOUTER` | `BIBLIONOUVEAU`, `NOUVEAUSYMBOLEBIBLIO`, `BIBLIOPIECE` | Crée un symbole de bibliothèque à partir d’objets du dessin : dessin 2D et/ou pièces 3D (solides, corps STL/3MF), point de base, nom, onglet, mots-clés ; gardé sur cet ordinateur |
| `BIBLIODOSSIER` | `BIBLIOFICHIERS` | Ajoute un dossier de fichiers à la bibliothèque : DWG/DXF (dessin 2D et volumes) et pièces 3D STEP, IGES, STL, 3MF, OBJ ; chaque fichier devient un symbole, les sous-dossiers des groupes, rangés dans un onglet |
| `BIBLIOEXPORT` | `EXPORTBIBLIO` | Enregistre une bibliothèque, ou toutes, en fichier .xlib avec leurs favoris (copie de sécurité, partage avec un autre poste) |
| `BIBLIOIMPORT` | `IMPORTBIBLIO` | Ajoute une bibliothèque de symboles : blocs d’un DWG/DXF classés par métier et par type (ou fichier .xlib) ; gardée sur cet ordinateur |
| `BIBLIONOMENCLATURE` | `NOMENCLATURESYMBOLES`, `BIBLIOCOMPTER`, `COMPTERSYMBOLES` | Nomenclature des symboles posés : quantités par symbole et variante, par onglet ou par bibliothèque ; tableau dans le dessin et/ou fichier CSV |
| `BIBLIOREMPLACER` | `REMPLACERSYMBOLE` | Remplace des symboles ou pièces 3D posés par un autre symbole de la bibliothèque (position, rotation, calque gardés) |
| `BIBLIORESTAURER` | `BIBLIOSAUVEGARDES` | Liste les sauvegardes datées des bibliothèques (faites à chaque suppression ou remplacement) et en restaure une |

### Format

| Commande | Alias | Rôle |
|---|---|---|
| `CALCOURANT` | `LAYMCUR` | Rend courant le calque de l’objet désigné |
| `CALQUE` | `LA`, `CA` | Gestionnaire des propriétés des calques |
| `CLASSEIFC` | `BIMCLASSE`, `CLASSEBIM` | Choisit la classe IFC des solides (mur, dalle, poteau, poutre, porte…) pour l’export BIM |
| `COULEUR` | `COUL`, `COL` | Couleur propre des objets choisis (nom, #RRGGBB, r,g,b ou DuCalque) ; reprise dans l’export 3MF |
| `ELEV` | `ELEVATION` | Élévation du plan de travail (Z des nouveaux objets 2D) |
| `MATERIAU` | `MATERIAUX`, `MAT` | Attribue un matériau de rendu aux solides (métaux, plastiques, bois, verre…) |
| `MATIERES` | `BIBLIOTEXTURES`, `TEXTURESREELLES`, `BIBLIOMATIERES`, `MATIERE` | Bibliothèque de matériaux réalistes (pelouse, carrelage, plâtre, béton, macadam, bois, pierre bleue…) plaqués à leur taille réelle, avec relief |
| `MODEFILETAGE` | `FILETAGES` | Filetages réels : aperçu cosmétique pendant le dessin et filet exact à l’export, ou exact tout de suite |
| `ORDRETRACE` | `DR`, `ORDRE` | Ordre de tracé : premier plan, avancer, reculer, arrière-plan (écran, impression et PDF) |
| `STYLECOTE` | `DST`, `STYLESCOTE` | Styles de cote : flèches, décimales, séparateur, préfixe/suffixe, tolérances |
| `TEXTURE` | `TEXTURES`, `PLAQUER` | Plaque une image (bois, métal brossé, logo…) sur les faces des solides, avec la taille du motif réglable |

### Outils

| Commande | Alias | Rôle |
|---|---|---|
| `AIRE` | `AA` | Calcule l’aire et le périmètre |
| `ANALYSECOUPE` | `SECTION`, `COUPEVUE`, `ANACOUPE` | Coupe de visualisation des solides par un plan (sans les modifier) |
| `DIST` | `DI`, `DISTANCE` | Mesure la distance et l’angle entre deux points |
| `GESTSCU` | `SCUNOMME`, `SCUNOMMES`, `UC` | SCU nommés : restaurer, enregistrer le SCU courant, renommer, supprimer |
| `ID` | `IDPOINT` | Affiche les coordonnées d’un point (dans le SCU courant et dans le repère du dessin) |
| `IMPRIMABILITE` | `ANALYSEIMPRESSION`, `CONTROLEIMPRESSION` | Contrôle d’imprimabilité : chevauchements, parois trop fines, porte-à-faux (zones colorées) |
| `INTERFERENCE` | `INF`, `COLLISION` | Détecte les corps qui se chevauchent (volumes communs) |
| `LISTE` | `LI`, `LS` | Affiche les propriétés des objets |
| `MCP` | `CONNEXIONIA`, `SERVEURMCP` | Connexion IA : serveur MCP local pour qu’un assistant IA dessine dans Xylform CAD (version bureau) |
| `MESUREGEOM` | `MESURE3D`, `MES3D`, `METRE`, `MEA` | Mètre 3D : distance, angle, épaisseur de paroi, distance entre faces |
| `NOMENCLATURE` | `NOM`, `PARTSLIST`, `LISTEPIECES` | Nomenclature de la mise en plan : repère, quantité, désignation (nom du solide), matière |
| `OPTIONS` | `OP`, `PREFERENCES` | Options de l’application (clic droit, repérage, ligne de commande…) |
| `PARAMETRES` | `PARAM`, `PAR` | Gestionnaire de paramètres |
| `PERSONNALISER` | `CUI`, `RACCOURCIS`, `PERSO` | Personnaliser : raccourcis clavier et onglet du ruban sur mesure |
| `PLAN` | `VUEPLAN`, `PLANSCU` | Vue de dessus du SCU courant : on regarde son plan XY de face |
| `PROPMASSE` | `PM` | Propriétés de masse des solides |
| `RAPPORTEUR` | `RAP`, `GUIDEANGLE` | Rapporteur : guide à un angle donné depuis un sommet et une direction de référence |
| `SCRIPT` | `SCR`, `EXECSCRIPT`, `SCRIPTIA` | Exécute un script de commandes (.xscr, .scr, .txt), par exemple écrit par une IA |
| `SCU` | `SCUCOURANT`, `SYSCOORD` | Système de coordonnées utilisateur : origine, 3 points, face, objet, vue, rotations X/Y/Z, axe Z, précédent, général ; SCU nommés. Les coordonnées tapées, la grille, l’ortho et le polaire suivent le SCU (« * » devant des coordonnées = repère du dessin) |
| `VERIFSOLIDE` | `VS3D`, `CHECKSOLID` | Vérifie la validité et l’étanchéité d’un solide |

### Dessin

| Commande | Alias | Rôle |
|---|---|---|
| `APPUYERTIRER` | `PP`, `APPUYER`, `TIRER`, `PRESSPULL` | Tire ou pousse une face plane d’un solide, ou extrude un contour fermé |
| `ARC` | `A` | Crée un arc (3 points, ou centre/départ/fin) |
| `BALAYAGE` | `BAL` | Balaye un profil le long d’une trajectoire |
| `BOITE` | `BO` | Crée un parallélépipède |
| `CERCLE` | `C` | Crée un cercle |
| `CGCOINCIDENT` | `GCC` | Fait coïncider deux points |
| `CGCONCENTRIQUE` | `GCCO` | Rend deux cercles/arcs concentriques |
| `CGEGAL` | `GCE` | Égalise deux longueurs ou deux rayons |
| `CGFIXE` | `GCF` | Fixe un point à sa position actuelle |
| `CGHORIZONTAL` | `GCH` | Contraint une ligne à être horizontale |
| `CGPARALLELE` | `GCPA` | Rend deux lignes parallèles |
| `CGPERPENDICULAIRE` | `GCPE` | Rend deux lignes perpendiculaires |
| `CGTANGENT` | `GCT` | Rend une ligne et un cercle, ou deux cercles, tangents |
| `CGVERTICAL` | `GCV` | Contraint une ligne à être verticale |
| `CONE` | `CON` | Crée un cône ou un tronc de cône |
| `CONTAUTO` | `AUTOC`, `CONTRAINTEAUTO`, `AUTOCONTRAINTE` | Ajoute les contraintes évidentes (coïncidences, horizontales, verticales) |
| `CONTOUR` | `CONTOURS`, `POLYCONTOUR` | Polyligne fermée du contour entourant un point (îlots en option) : surface d’une pièce, zone à hachurer, profil à extruder |
| `CONTRAINTES` | `CBAR` | Affiche ou masque les contraintes |
| `CYLINDRE` | `CYL` | Crée un cylindre |
| `ELLIPSE` | `EL` | Crée une ellipse |
| `EPAISSIR` | `EP` | Transforme une surface en solide d’épaisseur donnée |
| `ESQUISSE` | `ESQ`, `SKETCHONFACE` | Dessine sur une face plane d’un solide, horizontale ou inclinée, puis tire ou creuse le contour |
| `EXTRUSION` | `EXT` | Extrude des profils fermés (solides) ou ouverts (surfaces) |
| `GUIDE` | `XL`, `DROITE`, `CONSTRUCTION`, `LIGNECONSTRUCTION` | Ligne de construction infinie (guide) : par deux points, horizontale, verticale, angle, décalage d’une ligne (mètre), bissectrice |
| `HACHURES` | `H`, `BHATCH` | Remplit une zone fermée de hachures, d’un aplat ou d’un dégradé |
| `HELICE` | `HEL` | Crée une hélice (trajectoire de balayage pour ressorts et filetages) |
| `LIGNE` | `L` | Crée des segments de droite |
| `LISSAGE` | `LIS` | Crée un solide entre plusieurs sections |
| `MULTILIGNE` | `ML`, `MUR`, `MURS`, `DOUBLELIGNE` | Murs, cloisons, gaines : deux traits parallèles d’épaisseur donnée (calage haut, centre, bas ; extrémités fermées) |
| `NUAGE` | `NUAGEREVISION`, `REVISION` | Nuage de révision : entoure une modification d’arcs (rectangle, polygone, à main levée ou objet existant) |
| `PERCAGE` | `TROU`, `PERCER`, `TARAUDAGE` | Assistant de perçage : trous de passage, lamés, fraisés, taraudés, inserts, écrous captifs (M3 à M20) |
| `POINT` | `PO` | Crée des points |
| `POLYGONE` | `POL` | Crée un polygone régulier |
| `POLYLIGNE` | `PL`, `POLYLINE` | Crée une polyligne (segments droits et arcs) |
| `PYRAMIDE` | `PYR` | Crée une pyramide (ou un tronc de pyramide) |
| `RECTANGLE` | `REC`, `RECTANG` | Crée un rectangle (coins arrondis ou chanfreinés en option) |
| `REGION` | `REG`, `SURFACE2D` | Transforme des contours fermés en régions (surfaces planes) : aire, centre de gravité, booléens, extrusion |
| `REVOLUTION` | `REV` | Crée un solide par rotation d’un profil autour d’un axe |
| `SPHERE` | `SPH` | Crée une sphère |
| `SPLINE` | `SPL` | Crée une spline passant par des points (clic sur le premier point ou Clore : spline fermée) |
| `SUPPRCONT` | `DELCON` | Supprime les contraintes des objets sélectionnés |
| `SURFBALAYAGE` | `SBAL` | Surface balayée le long d’une trajectoire |
| `SURFEXTRU` | `SEXT` | Surface extrudée à partir de courbes |
| `SURFLISSAGE` | `SLIS` | Surface lissée entre des courbes |
| `SURFPLANE` | `SP` | Surface plane (rectangle ou contour fermé) |
| `SURFRACCORD` | `RACCORDSURF`, `SURFACERACCORD` | Surface de raccord entre deux arêtes ou courbes (combler l’espace entre deux surfaces, transition de forme) |
| `SURFREPARER` | `REPARERSURF`, `COUDRE`, `SURFCOUDRE` | Coud des surfaces voisines (tolérance réglable), corrige les défauts et ferme en solide si plus aucun bord n’est ouvert |
| `SURFRESEAU` | `SR`, `SURFCARREAU` | Surface tendue sur un contour de courbes (même gauches) |
| `SURFREVOL` | `SREV` | Surface de révolution |
| `TOLE` | `TOLERIE`, `TOLEBASE`, `BORDTOLE`, `SM` | Tôlerie : tôle de base depuis un contour fermé et bords pliés (angle, longueur, rayon, facteur K) |
| `TORE` | `TOR` | Crée un tore |

### Cotation

| Commande | Alias | Rôle |
|---|---|---|
| `ANNOTATIF` | `ANNOT` | Rend des textes et cotes annotatifs (ou non), ou les nouveaux textes et cotes automatiquement annotatifs |
| `AXE` | `AXESYM`, `LIGNEAXE` | Axe de symétrie entre deux lignes (trait mixte, dépassant de 3 mm) : perçages vus de côté, pièces de révolution |
| `BULLE` | `BUL`, `REPEREPIECE` | Bulle de repère : numéro de la pièce dans la nomenclature, mis à jour automatiquement |
| `CDALIGNEE` | `DCA`, `CDLONGUEUR` | Cote pilotée : longueur ou distance vraie |
| `CDANGULAIRE` | `DCAN` | Cote pilotée : angle entre deux lignes |
| `CDDIAMETRE` | `DCD` | Cote pilotée : diamètre |
| `CDHORIZONTALE` | `DCH`, `CDLINEAIRE` | Cote pilotée : distance horizontale |
| `CDRAYON` | `DCR` | Cote pilotée : rayon |
| `CDVERTICALE` | `DCV` | Cote pilotée : distance verticale |
| `COT3D` | `D3`, `COTE3D` | Cote dans l’espace entre deux points (arêtes, sommets de solides), texte toujours lisible |
| `COTALI` | `DAL`, `COTE` | Cote alignée entre deux points |
| `COTANG` | `DAN`, `COTEANGLE` | Cote angulaire entre deux lignes, d’un arc, d’un cercle ou par trois points |
| `COTARC` | `DAR`, `COTLONGARC` | Cote de longueur d’arc (arc ou arc de polyligne) |
| `COTASSOC` | `CASSOC` | Cotes associatives : les nouvelles cotes suivent les objets cotés quand ils changent |
| `COTCONTINUE` | `DCO`, `COTSERIE` | Cotes en série, à la suite de la cote précédente |
| `COTDIA` | `DDI` | Cote de diamètre |
| `COTLIGNEBASE` | `DBA`, `COTBASE` | Cotes depuis la même ligne de base que la cote précédente (empilées) |
| `COTLIN` | `DLI` | Cote linéaire horizontale ou verticale |
| `COTORD` | `DOR`, `COTEORDONNEE` | Cote ordonnée : abscisse ou ordonnée d’un point depuis une origine |
| `COTRAP` | `COTATIONRAPIDE`, `QCOTE` | Cotation rapide : cote d’un coup les points des objets choisis (en série ou depuis une base, avec cote d’ensemble) |
| `COTRAYON` | `DRA` | Cote de rayon |
| `COUPURECOTE` | `COUPECOTE` | Interrompt les lignes de cote et d’attache là où elles croisent d’autres objets (automatique ou point par point), ou retire les coupures |
| `ECHELLEANNOT` | `ECHELLEANNOTATION`, `CANNOSCALE` | Échelle d’annotation (1:50, 1:100…) : textes et cotes annotatifs gardent la même taille sur le papier ; les présentations les adaptent à l’échelle de chaque fenêtre |
| `ESPACECOTE` | `ESPACERCOTES`, `ALIGNERCOTES` | Espace régulièrement des cotes parallèles à partir d’une cote de base (0 = alignées sur la même ligne) |
| `ETIQUETTE` | `ETI`, `TEXTEETIQUETTE` | Étiquette : aire, longueur, volume ou nom de l’objet désigné, mis à jour s’il change |
| `MARQUECENTRE` | `CM`, `MARQUECENTRES`, `CENTRE` | Marque de centre des cercles et arcs : petite croix et axes en trait mixte dépassant du cercle |
| `MODIFTABLEAU` | `MODIFIERTABLEAU`, `EDITTABLEAU` | Modifie un tableau : texte des cellules, ajout et suppression de lignes et colonnes, largeurs, titre, export CSV |
| `PROPCOTE` | `PROPRIETESCOTE`, `DIMEDIT` | Propriétés d’une cote : style, taille d’affichage, tolérance, texte, hauteur du texte (aussi par clic droit sur la cote) |
| `RAPPELTROU` | `RTR`, `NOTETROU`, `HOLECALLOUT` | Rappel de perçage : désignez un trou sur une vue (« 4× M8 prof. 12 », lamage, fraisure) |
| `REPERE` | `LE`, `MLEADER`, `LIGNEREPERE` | Repère : flèche, ligne de rappel et texte (plusieurs lignes avec « \n ») |
| `TABLEAU` | `TB`, `TABLEAUX` | Tableau dans le dessin : vide, depuis un fichier CSV (tableur) ou depuis les attributs des blocs (nomenclature) ; formules =SOMME, =NB, =MOYENNE |
| `TOLGEO` | `GDT`, `TOLERANCEGEO`, `CADRETOL` | Tolérance géométrique : cadre avec symbole (planéité, perpendicularité, localisation…), valeur, Ø, modificateur Ⓜ/Ⓛ et références |

### Modifier

| Commande | Alias | Rôle |
|---|---|---|
| `AJUSTER` | `AJ`, `TR` | Coupe les objets à leurs intersections (mode rapide) |
| `ALIGNER` | `AL` | Aligne des objets : un point source sur un point de destination, puis une direction sur une autre (mise à l’échelle en option) |
| `APLANIR` | `APL` | Ramène des courbes à plat (même hauteur Z) |
| `BLOC` | `B`, `CREERBLOC`, `COMPOSANT` | Bloc / composant : regroupe des objets 2D sous un nom ; ses copies (INSERER) restent liées à la définition |
| `BLOCDYN` | `BLOCSDYNAMIQUES`, `BLOCDYNAMIQUE`, `SYMBOLEPARAMETRE` | Blocs dynamiques : porte, fenêtre, table et chaises, lit, radiateur, escalier, bouche de ventilation ; largeur, hauteur et variantes réglables à la pose puis à tout moment (Propriétés, double-clic, MODIFDYN) |
| `CHANFREIN` | `CHA` | Chanfreine l’angle entre deux lignes (ou les arêtes d’un solide) |
| `CHANFREINBORD` | `CB3`, `CHB` | Chanfrein sur les arêtes d’un solide |
| `CONVSOLIDE` | `CVS`, `CONVSOL` | Convertit un corps maillé (STL/3MF) en solide B-rep modifiable (raccords, coque, appuyer/tirer) |
| `COPIER` | `CP`, `CO` | Copie des objets |
| `COPIERFACE` | `COPIERFACES`, `EXTRAIREFACE` | Copie des faces d’un solide en surface (pour une esquisse, un gabarit, une découpe) |
| `COQUE` | `GAINE` | Évide un solide avec une épaisseur de paroi (faces ouvertes en option) |
| `COUPE` | `CP3D`, `SL` | Coupe des solides par un plan |
| `COUPURE` | `CB`, `BR` | Coupe un objet entre deux points |
| `COUPUREPOINT` | `CBP` | Coupe un objet en deux en un point |
| `DECALER` | `DC`, `O` | Crée des courbes parallèles (décalage) |
| `DECALERFACE` | `DECALERFACES`, `DECFACE` | Décale des faces planes le long de leur normale (positif : vers l’extérieur, la matière grandit) |
| `DECOMPOS` | `X` | Décompose polylignes, cotes, hachures et copies de blocs |
| `DEGROUPER` | `DEGROUPE`, `DISSOCIER` | Supprime les groupes des objets choisis (les objets restent) |
| `DEPLACER` | `DE`, `M` | Déplace des objets |
| `DEPLACER3D` |  | Déplace des objets en 3D (x, y, z) |
| `DEPLACERFACE` | `DEPLACERFACES`, `DEPFACE` | Déplace des faces : un trou, une poche ou un bossage change de place ; une face plane avance le long de sa normale |
| `DEPOUILLE` | `DEPOUILLEFACE`, `INCLINERFACE` | Dépouille : incline des faces d’un angle par rapport à la direction de démoulage (pièces moulées, imprimées) |
| `DIVISER` | `DIV` | Place des points régulièrement espacés sur un objet |
| `ECHELLE` | `EC`, `SC` | Agrandit ou réduit des objets |
| `EDITPOLY` | `PE`, `MODIFPOLY`, `EDITERPOLY` | Modifie une polyligne : ouvrir/fermer, joindre, lisser en spline, délisser, inverser, sommets (ajouter, supprimer, déplacer) ; convertit lignes et arcs |
| `ETIRER` | `ET`, `S` | Étire les objets traversés par une fenêtre de capture |
| `FERMERBLOC` | `BC`, `FINBLOC` | Termine MODIFBLOC : le bloc est redéfini et toutes ses copies suivent |
| `FILETAGEREEL` | `FILREEL` | Calcule tout de suite le filet exact des corps à filetage réel (aperçu cosmétique) |
| `GROUPE` | `GRP`, `GROUPER` | Groupes nommés : un clic sur un membre sélectionne tout le groupe ; ajouter, retirer, renommer, rendre (non) sélectionnable, liste |
| `INTERSECT` | `IN` | Conserve le volume commun à plusieurs solides |
| `JOINDRE` | `J` | Joint lignes, arcs et polylignes contigus en une polyligne |
| `LISSERMAILLAGE` | `SUBDIVISION`, `MAILLAGELISSE`, `LISSER3D` | Maillage de subdivision : arrondit un solide ou un corps maillé (formes organiques, poignées, galets) ; option conversion en solide |
| `MESURER` | `ME`, `MESURE` | Place des points ou des copies d’un bloc à intervalle régulier le long d’un objet |
| `MIROIR` | `MI` | Crée une copie symétrique |
| `MIROIR3D` | `MI3D` | Symétrie par rapport à un plan |
| `MODIFBLOC` | `BE`, `EDITERBLOC` | Modifie un bloc sur place (toutes ses copies suivront à FERMERBLOC) |
| `MODIFDYN` | `MODIFBLOCDYN`, `PARAMDYN` | Change les paramètres d’un bloc dynamique posé (largeur, hauteur, variante) ; les copies choisies passent toutes aux nouvelles valeurs |
| `MODIFLONG` | `LEN`, `ALLONGER` | Allonge ou raccourcit lignes, arcs et polylignes ouvertes : de, en pourcentage, longueur totale, ou à la souris |
| `NOMOBJET` | `NOMMER`, `RENOMMEROBJET` | Donne un nom à un solide (Navigateur, nomenclature, objets du fichier 3MF) |
| `PINCEAU` | `CORRESPROP`, `MA`, `CP2`, `COPIERPROPRIETES` | Pinceau : copie le calque, la couleur, le matériau, la texture, le style de texte, de cote ou de hachures d’un objet vers d’autres |
| `PROLONGER` | `PR`, `EX` | Prolonge des objets jusqu’aux limites les plus proches |
| `PROPRIETES` | `PROPS`, `CH`, `MO` | Palette des propriétés |
| `RACCORD` | `RA`, `F` | Arrondit l’angle entre deux lignes (ou les arêtes d’un solide) |
| `RACCORDBORD` | `RB`, `CONGE` | Congé sur les arêtes d’un solide (rayon constant ou variable) |
| `RESEAU3D` | `RES3D`, `MOTIF` | Réseau 3D : copies en grille X×Y×Z, en cercle autour d’un axe ou le long d’un chemin |
| `RESEAUCHEMIN` | `RC`, `RESCHEMIN` | Réseau le long d’un chemin (orienté sur la tangente) |
| `RESEAUPOLAIRE` | `RP` | Réseau polaire autour d’un centre |
| `RESEAURECT` | `RR` | Réseau rectangulaire (rangées × colonnes) |
| `ROTATION` | `RO` | Fait pivoter des objets autour d’un point |
| `ROTATION3D` | `ROT3D` | Rotation autour d’un axe X, Y, Z ou quelconque |
| `ROTATIONFACE` | `TOURNERFACE`, `ROTFACE` | Tourne des faces (trou oblong, bossage, poche) autour d’un axe |
| `SELGROUPE` | `SELECTIONGROUPE` | Active ou désactive la sélection par groupe (Ctrl+Maj+A) |
| `SOUSTRACTION` | `SOUS`, `SU` | Soustrait des solides à d’autres |
| `SUPPRFACE` | `SUPPRIMERFACE`, `SUPPRFACES`, `EFFACERFACE`, `DEFEATURE` | Supprime des faces d’un solide (congé, chanfrein, trou, bossage, poche) : les faces voisines se prolongent pour refermer |
| `UNION` | `UNI` | Fusionne des solides |

### Fenêtre

| Commande | Alias | Rôle |
|---|---|---|
| `FENETRES` | `FMULT`, `FENETRESVUE`, `VUESMULT` | Fenêtres de vue : 1, 2, 3 ou 4 vues du dessin (Dessus, Face, Droite…) ; on dessine dans la vue active |

### Métier

| Commande | Alias | Rôle |
|---|---|---|
| `APPAREIL` ◆ | `APPAREILELEC`, `ELEC` | Appareils électriques en plan : prise 16 A, prise spécialisée 20 A, cuisson 32 A, point lumineux, interrupteur, va-et-vient, tableau, radiateur, chauffe-eau, VMC, RJ45, TV ; circuit, puissance, rotation |
| `CHEMINCABLE` ◆ | `CDC`, `CHEMINDECABLES` | Chemin de câbles fil ou dalle marine : formats du catalogue (largeur × hauteur d’aile), coudes arrondis aux angles du catalogue, changements de niveau, départ en té sur un chemin existant |
| `CIRCUIT` ◆ | `AFFECTERCIRCUIT` | Range des appareils sur un circuit (C1, C2…) ; option Auto : répartition des appareils sans circuit selon la NF C 15-100 |
| `CIRCUITS` ◆ | `NFC15100`, `CONTROLEELEC`, `TABLEAUELEC` | Circuits du tableau (NF C 15-100) : type, section, calibre, nombre de points, différentiels 30 mA, longueur et chute de tension, équipement minimal des pièces ; tableau ou CSV |
| `CLIMAT` ◆ | `TEMPERATUREBASE` | Climat du projet : département et altitude → température extérieure de base ; ponts thermiques, relance, récupération de chaleur |
| `CONFLITS` ◆ | `DETECTIONCONFLITS`, `COLLISIONS`, `SYNTHESE` | Détection des conflits : réseaux trop proches entre eux, réseau dans un mur, contre une poutre ou un poteau (solides nommés poutre/poteau ou classés IFC) ; traversées de murs = réservations à prévoir ; repérage et tableau |
| `DEPERDITIONS` ◆ | `DEPERDITION`, `THERMIQUE`, `BILANTHERMIQUE` | Déperditions de base pièce par pièce (NF EN 12831) : transmission par les murs, baies, planchers et plafonds, renouvellement d’air, relance ; tableau, détail, CSV |
| `DETECTERPLAN` ◆ | `RECONNAITREPLAN`, `DETECTERPIECES`, `LECTUREPLAN` | Lit un plan d’architecte (DWG/DXF ouvert ou fond de plan) : murs (traits parallèles des calques de murs), portes, fenêtres, pièces fermées au droit des portes, noms et usages lus sur le plan ; résultat en couleur à vérifier, puis IMPLANTERAUTO |
| `DIMENSIONNER` ◆ | `DIMENSIONNEMENT`, `PERTESDECHARGE`, `CALCULRESEAU` | Dimensionnement des tuyaux et des gaines : débit (saisi, d’après la puissance ou les points de puisage), vitesse, pertes de charge linéaires et singulières, diamètre conseillé, application ; tableau ou CSV |
| `DQE` ◆ | `DEVIS`, `DEVISQUANTITATIF`, `ESTIMATION_TRAVAUX` | Devis quantitatif estimatif à partir du métré : lots numérotés, prix unitaires (gardés sur ce poste), sous-totaux, TVA, TTC ; classeur .xlsx à formules, CSV ou tableau dans le dessin |
| `EMETTEURS` ◆ | `RADIATEURS`, `PLANCHERCHAUFFANT`, `EMETTEUR` | Choix des émetteurs d’après les déperditions : radiateurs à panneaux (type, hauteur, longueur) ou plancher chauffant (pas, longueur de tube, boucles), régime d’eau, débits ; étiquettes des pièces, tableau ou CSV |
| `FENETRE` ◆ | `FEN` | Fenêtre dans un mur : cliquez sur le mur (côté d’ouverture pour une porte) ; largeur, hauteur, allège et U réglables |
| `GAINE` ◆ | `GAINES`, `CONDUIT`, `VENTILATION` | Gaine de ventilation 3D (soufflage, reprise, extraction, air neuf, rejet) : ronde ou rectangulaire, hauteur d’axe ; part d’une gaine existante en reprenant son réseau (piquage) |
| `IMPLANTATION` ◆ | `REGLESIMPLANTATION`, `CONTROLEIMPLANTATION` | Règles d’implantation pièce par pièce (prises, éclairage, commandes, RJ45, TV, DAAF, bouches VMC, entrées d’air, émetteurs, hauteurs de pose), contrôle du plan équipé, et option Guide : pas à pas du plan DWG à la présentation imprimée |
| `IMPLANTERAUTO` ◆ | `IMPLANTATIONAUTO`, `EQUIPERPIECES`, `EQUIPERAUTO` | Pose automatiquement ce qui manque dans chaque pièce (LOCAL ou DETECTERPLAN) selon les règles d’implantation : prises, éclairage, commandes, RJ45, TV, DAAF, bouches VMC, entrées d’air, émetteurs ; symboles des bibliothèques, sinon ceux du module métier |
| `LOCAL` ◆ | `PIECEMETIER`, `LOCAUX` | Pièce : clic à l’intérieur d’un espace fermé par des murs → contour, nom, usage, consigne, hauteur, plancher, plafond, ventilation ; étiquette avec l’aire |
| `MAQUETTE3D` ◆ | `MAQUETTE`, `MODELE3DMETIER` | Volumes 3D des murs (ouvertures soustraites), des tuyaux, des gaines (coudes, réductions et transitions compris) et des chemins de câbles, sur le calque Métier-3D ; relancer la commande les régénère |
| `METRES` ◆ | `QUANTITATIF` | Métré des objets métier : murs (longueurs, surfaces nettes), menuiseries, pièces, tuyaux par réseau et diamètre, raccords, chemins de câbles, appareils ; tableau ou CSV |
| `MUR` ◆ | `MURMETIER` | Murs par leur axe (épaisseur, hauteur, extérieur / intérieur / sur local non chauffé, composition et U), raccordés en onglet |
| `NOTECALCUL` ◆ | `NOTEDECALCUL`, `NOTESCALCUL`, `RAPPORTMETIER` | Note de calcul en PDF : hypothèses, déperditions (pièce et paroi), émetteurs, dimensionnement des réseaux, électricité, conflits, schémas de principe et métré ; parties au choix |
| `PAROI` ◆ | `PAROIS`, `COMPOSITION` | Compositions de parois : couches (matériau, épaisseur) → coefficient U ; enregistrées et appliquées aux murs choisis |
| `PENTE` ◆ | `PENTETUYAU` | Pente d’un tuyau (%) : altitudes recalculées depuis son début (sens d’écoulement) ; option Inverser |
| `PORTE` ◆ |  | Porte dans un mur : cliquez sur le mur (côté d’ouverture pour une porte) ; largeur, hauteur et U réglables |
| `PORTEFENETRE` ◆ | `PFEN` | Porte-fenêtre dans un mur : cliquez sur le mur (côté d’ouverture pour une porte) ; largeur, hauteur et U réglables |
| `PROPMETIER` ◆ | `PROPRIETESMETIER`, `DONNEESMETIER` | Modifie les données métier d’un objet : épaisseur et U d’un mur, consigne d’une pièce, diamètre et pente d’un tuyau, circuit d’un appareil… |
| `RACCORDS` ◆ | `ACCESSOIRES` | Raccords trouvés automatiquement sur les tuyaux, les gaines et les chemins de câbles : coudes (angle normalisé), tés, réductions, manchons, croix, transitions rond / rectangulaire, changements de niveau, éclisses, embouts ; liste et repérage sur le plan |
| `SCHEMAPRINCIPE` ◆ | `SCHEMADEPRINCIPE`, `SYNOPTIQUE` | Schéma de principe dessiné dans le plan : chauffage (générateur, collecteur aller / retour, émetteurs, puissances et débits) ou ventilation (caisson, bouches d’extraction et de soufflage, débits) ; repris dans NOTECALCUL |
| `TUYAU` ◆ | `TUYAUTERIE`, `CANALISATION` | Tuyauterie 3D par réseau (EF, ECS, bouclage, chauffage aller/retour, EU, EV, EP, gaz) : matériau, diamètre, hauteur, pente des évacuations ; part d’un tuyau existant en reprenant son réseau |
| `UNIFILAIRE` ◆ | `SCHEMAUNIFILAIRE` | Schéma unifilaire du tableau dessiné d’après les circuits : AGCP, interrupteurs différentiels, disjoncteurs, sections et chutes de tension |

### Aide

| Commande | Alias | Rôle |
|---|---|---|
| `MISEAJOUR` | `MAJ`, `UPDATE` | Recherche une nouvelle version de Xylform CAD (ou règle la vérification automatique au démarrage) |
| `PASAPAS` | `TUTORIEL`, `GUIDEPASAPAS`, `GUIDESPASAPAS` | Guides pas à pas (implantation : du plan DWG à la présentation imprimée, bibliothèques, assistant IA) : étapes, commandes à lancer et vérification dans le dessin |
| `QUOIDENEUF` | `NOUVEAUTES`, `NOUVEAUTÉS` | Affiche les nouveautés de cette version de Xylform CAD |

### Autres commandes (ligne de commande)

| Commande | Alias | Rôle |
|---|---|---|
| `ACCROBJ` | `OS`, `AC` | Modes d’accrochage aux objets |
| `AFFEPAIS` | `LWT`, `LWDISP` | Affiche les épaisseurs de ligne |
| `AIDE` |  | Aide et liste des commandes |
| `AJUSTEMENT` | `TOLERANCE`, `ISO286` | Ajustements ISO (H7/g6…) : tolérances d’alésage et d’arbre, jeu ou serrage |
| `ARETES` | `STYLEARETES`, `PROFILS` | Arêtes du style visuel : affichage, couleur, arêtes cachées, profils épais, dépassements, main levée |
| `BIBLIOPOSER` |  | Pose un symbole de la bibliothèque : celui choisi dans la palette, ou son nom tapé (accrochages aux objets, hauteur Z, Tab = rotation de 90°, Variante, Mur = collé au mur, Série = le long d’une ligne ; Entrée pour terminer) ; les pièces 3D deviennent des solides indépendants |
| `BIBLIOREDEFINIR` | `REDEFINIRSYMBOLE` | Redessine un symbole de la bibliothèque à partir d’objets du dessin, puis met à jour ses copies (version précédente sauvegardée) |
| `BIBLIORETIRER` | `BIBLIOSUPPRIMER` | Supprime une bibliothèque de cet ordinateur, après confirmation ; une sauvegarde datée est gardée pour la restaurer |
| `BROUILLARD` | `BRUME` | Brouillard de profondeur de la vue 3D |
| `CIELHDR` | `HDR`, `CIELIMAGE`, `ENVIRONNEMENTHDR` | Ciel en image HDR (.hdr, .exr) : éclairage, reflets et fond du rendu réaliste |
| `CLICDROIT` | `RIGHTCLICK`, `DUREEMENU` | Clic droit court = Entrée, appui long = menu contextuel : durée de l’appui long |
| `COMPTROU` | `COMPENSATION` | Compensation des trous imprimés : agrandit les nouveaux trous de passage (Ø) |
| `COORDSDYN` |  | Saisie dynamique : coordonnées des points suivants relatives (par défaut) ou absolues |
| `COUPE2D` | `SECTIONPLATE`, `C2D` | Pose à plat dans le dessin la section des solides par un plan de coupe (contours + hachures) |
| `DECOUPEPLATEAU` | `DECOUPEIMPRESSION`, `DECOUPAGE` | Découpe une pièce trop grande pour le plateau, avec goupilles de centrage |
| `DEMARRAGE` | `ACCUEIL`, `START` | Affiche la page Démarrage (nouveau, ouvrir, dessins récents) |
| `DEPLIER` | `MISEAPLAT`, `DEVELOPPE`, `FLAT`, `DEPLIAGE` | Mise à plat d’une tôle : contour développé, lignes de pliage, perçages, export DXF pour la découpe |
| `DIGRAPHE` | `AMBIGRAMME45`, `LETTRAGE3D` | Digraphe : deux mots (prénoms) lisibles à −45° et +45° dans un même volume, lissé, avec socle et découpe pour le plateau de l’imprimante |
| `ECRANEPURE` | `EPURE`, `CLEANSCREEN`, `CLEANSCREENOFF` | Écran épuré : masque ou rétablit le ruban et les onglets (Ctrl+0) |
| `EDITMATIERE` | `EDITEURMATERIAUX`, `MATPERSO`, `NOUVEAUMATERIAU` | Éditeur de matériaux : couleur, rugosité, métal, vernis, verre, matière lumineuse, avec aperçu |
| `EDITSOLIDE` | `MODIFFACES`, `EDITFACES` | Édition de faces : supprimer, déplacer, tourner, décaler, dépouille, copier |
| `EFFGUIDES` | `EFG`, `EFFACERGUIDES` | Efface toutes les lignes de construction (guides) |
| `ESPACETRAVAIL` | `ESPACE`, `WS` | Espace de travail : dessin 2D (léger) ou modélisation 3D |
| `ESTIMATION` | `ESTIMIMPRESSION`, `FILAMENT`, `COUTIMPRESSION` | Estimation d’impression 3D : masse, filament, coût et durée |
| `ESTOMPAGE` | `XFADE`, `PDFFADE`, `ESTOMPERREF` | Estompage des fonds de plan (0 à 90 %) |
| `EXPORTPRESENTATION` | `EXPPRES`, `VIDEO`, `GIFANIME` | Enregistre la visite des scènes en vidéo (WebM) ou en GIF animé |
| `GRILLE` | `GR` | Grille (F7) : affiche, masque ou règle le pas |
| `INSERERSYMBOLE` | `POSERSYMBOLE` | Pose un symbole de la bibliothèque par son nom (plusieurs fois ; Entrée pour terminer) |
| `MAJVUES` | `MAJMEP`, `ACTUALISERVUES`, `VIEWUPD` | Met à jour les vues des mises en plan d’après le modèle 3D modifié (les cotes associées suivent) |
| `MODIFTEXTE` | `DDEDIT`, `ED`, `MODIFTEXT`, `EDITTEXTE` | Modifie le contenu et la mise en forme d’un texte |
| `MODIFVAR` | `SET` | Consulte ou modifie une variable système |
| `ONGLETSDESSIN` | `ONGLETS`, `FILETABCLOSE` | Affiche ou masque la barre d’onglets des dessins |
| `ORTHO` | `OR` | Mode orthogonal (F8) |
| `PERSPECTIVE` | `PERS` | Bascule projection perspective / parallèle |
| `PIECES` | `BIB`, `BIBLIOTHEQUE`, `PIECE` | Bibliothèque de pièces : visserie, tubes, profilés, boîtes |
| `PILOTER` | `PIL`, `ANIMER` | Fait bouger une liaison d’assemblage (valeur, bornes, animation) |
| `PLANCOUPE` | `PCOUPE`, `SPLANE` | Crée un plan de coupe nommé, enregistré dans le dessin |
| `PLANSCOUPE` | `GPLANCOUPE` | Gère les plans de coupe du dessin : activer, désactiver, inverser, renommer, supprimer |
| `POLAIRE` | `POLA` | Repérage polaire (F10) |
| `QUESTION` | `QUESTIONS`, `DEMANDER`, `AIDEQ` | Aide par questions : tapez votre question en français (ex. « comment faire un trou »), la réponse s’affiche avec les commandes à lancer |
| `RAYONSDIRECT` | `RENDUDIRECT`, `RENDUINTERACTIF`, `RENDUVUE` | Rendu interactif par lancer de rayons dans la vue (relancer pour arrêter) |
| `REGLERBROUILLARD` |  | Brouillard à la ligne de commande : activer, début, fin |
| `REGLERSOLEIL` | `SOLEILHEURE` | Soleil réel à la ligne de commande : activer, heure, date, lieu, nord |
| `RESOL` | `SN` | Accrochage à la grille (F9) : active ou règle le pas |
| `SAISIEDYN` | `DYN` | Saisie dynamique au curseur (F12) |
| `SOLEIL` | `OMBRES`, `ENSOLEILLEMENT` | Soleil réel : lieu, date, heure ; ombres en direct dans la vue 3D |
| `STYLEVISUEL` | `SV`, `VS` | Style visuel du viewport |
| `THEME` | `THM`, `THEMEINTERFACE` | Thème des barres de menu : sombre ou clair |
| `VUE` | `V` | Vues prédéfinies (dessus, face, isométriques…) |
| `VUECOUPE` | `VCO`, `COUPEMEP` | Vue en coupe hachurée : tracez le trait de coupe sur une vue, choisissez le côté regardé, placez la coupe |
| `VUEDETAIL` | `VDE`, `DETAIL` | Vue de détail : cercle sur une vue, agrandi à l’échelle choisie |

<!-- INDEX-FIN -->
