# Journal des versions de Xylform CAD, by Seb.

Toutes les évolutions du logiciel, de la plus récente à la plus ancienne. Les versions publiées
sont téléchargeables sur <https://github.com/Seb59181/XYLFORM-CAD/releases>.

---

## 1.38.0 — 1er janvier 2027

Xylform CAD 1.38.0 : projets partagés. Tous les plans d'une affaire (archi, élec, CVC…) dans un
projet, affiché dans une barre à gauche ; plusieurs personnes ouvrent le projet en même temps, un
plan ouvert est verrouillé pour les autres, qui le voient en lecture seule.

- **Barre Projet** (`PROJET`, menu **Fichier › Projet partagé**) : arborescence du projet à gauche
  de la vue, masquable (une languette reste pour la rouvrir) et redimensionnable. Dossiers et
  sous-dossiers sans limite, plans ; clic droit pour créer, importer, dupliquer, renommer,
  supprimer ; glisser-déposer pour ranger, ou pour déposer des DWG, DXF et PDF comme nouveaux plans.
  En bas : les personnes qui ont le projet ouvert.
- **Nouveau projet** (`PROJETNOUVEAU`) : dans un dossier, sur un partage réseau ou un NAS, avec
  l'arborescence de départ Plans Archi (fdp 1, fdp 2), Plan Elec (Elec1, Elec2), Plan CVC (CVC1,
  CVC2), celle du projet ouvert, ou vide. `PROJETOUVRIR`, projets récents, `PROJETFERMER`.
- **Plan verrouillé** : un plan ouvert (double-clic) est réservé à la personne qui l'a ouvert ; les
  autres voient 🔒 avec son nom, son poste et l'heure. Deux postes qui demandent le même plan à la
  même seconde ne peuvent pas l'obtenir tous les deux. `ENREG` écrit le plan dans le projet sans
  jamais laisser un fichier à moitié écrit ; fermer l'onglet le libère.
- **Lecture seule** : un plan pris par quelqu'un d'autre s'ouvre quand même, avec un bandeau qui dit
  qui l'a ouvert. Toute modification est refusée avec un message clair. **Recharger** quand son
  propriétaire enregistre une nouvelle version (ou rechargement automatique, `PROJETOPTIONS`),
  **Passer en modification** quand il le ferme, **Enregistrer une copie** à côté de l'original.
- **Verrou orphelin** : un poste planté ou débranché ne donne plus de nouvelles ; après 5 minutes,
  son verrou peut être forcé, avec confirmation. S'il revient, son travail n'écrase jamais celui de
  l'autre : il lui est proposé de l'enregistrer en copie dans le projet.
- **Arborescence à plusieurs** : deux personnes peuvent créer, renommer ou ranger des dossiers en
  même temps sans perdre les changements de l'autre ; supprimer un plan ouvert par quelqu'un est
  refusé. Les plans supprimés vont dans la corbeille du projet.
- **Sauvegarde du projet en un seul fichier** (`PROJETSAUVER`) : arborescence et plans dans un
  fichier `.xprojet`, même pendant que d'autres travaillent ; `PROJETRESTAURER` le rouvre dans un
  nouveau dossier. Sauvegarde automatique une fois par jour dans le dossier `sauvegardes` du projet
  (les 10 dernières gardées, réglable).
- **Sortir / rentrer le projet** (`PROJETSORTIR`, `PROJETRENTRER`) : pour travailler hors du
  bureau, tous les plans passent en lecture seule pour les autres jusqu'au retour ; la sauvegarde
  rapportée remplace alors les plans du bureau (les anciens vont dans la corbeille).
- **Fonds de plan liés entre plans** (`PROJETFDP`, `PROJETMAJFDP`) : un plan élec ou CVC affiche
  le plan archi du projet en fond de plan ; quand celui-ci est enregistré à nouveau, Xylform le
  signale et le met à jour d'une commande.
- **Verrous et personnes connectées** (`PROJETINFO`) ; **options** (`PROJETOPTIONS`) : nom affiché
  aux autres, rechargement automatique, nombre de sauvegardes automatiques.
- **Assistant IA** : nouvel outil MCP `xylform_projet` (arborescence, verrous, ouverture d'un plan,
  création de dossiers et de plans) ; un plan en lecture seule ne peut pas être modifié par script.

---

## 1.37.1 — 29 décembre 2026

Xylform CAD 1.37.1 : les plans chargés de symboles redeviennent fluides au zoom et au déplacement.

- **Symboles posés (fonds de plan de blocs) dessinés par lots** : leurs traits et leurs hachures
  pleines sont regroupés par couleur pour tout le dessin, au lieu d'un objet par hachure et par
  symbole. Sur un plan d'implantation électrique de 748 symboles (17 700 petites hachures), on passe
  de 18 500 objets tracés à une soixantaine, et d'environ 400 ms à 2 ms par image. L'affichage est
  inchangé ; les hachures en dégradé restent tracées une par une.

---

## 1.37.0 — 25 décembre 2026

Xylform CAD 1.37.0 : conception de bassins et de leurs équipements techniques, avec assemblage
automatique, points de raccordement, propriétés techniques et animation de l'eau.

- **Équipements de bassin paramétriques** (`EQUIPBASSIN`, menu **Insertion › Bassin et composants
  techniques**) : bonde de fond, skimmer, buse de refoulement, pompe, filtre, stérilisateur UV,
  diffuseur d'air et pompe à air, avec leurs cotes, DN, débit et puissance réglables
  (`MODIFCOMPOSANT` ou bouton **Modifier…** des Propriétés). `BASSIN` crée le bassin (rectangle,
  rond ou contour).
- **Identifiant unique et propriétés techniques** sur tout solide 3D : référence, fabricant, DN,
  débit, puissance, prix et champs libres (`PROPTECH`, ou directement dans les Propriétés),
  **catégories personnalisées** (`CATEGORIES`) et **relations** entre objets (`RELATION`). Tout est
  enregistré dans le `.xcad`, listé par `LISTECOMPOSANTS` (CSV, JSON) et écrit à l'export IFC.
- **Points de raccordement** (position, direction, diamètre, nature : eau, entrée, sortie, air…) :
  `POINTRACCORD` ; les raccords PVC d'évacuation de la bibliothèque ont maintenant les leurs.
- **Assemblage automatique** : `RACCORDER` emboîte deux points (DN et sens de l'eau contrôlés),
  `ASSEMBLERAUTO` raccorde un groupe entier, `RELIERTUYAU` tire un tube entre deux points.
  **Vues éclatées** : `ECLATER` (radiale ou verticale), puis rétablir.
- **Eau** : `EAU` remplit le bassin jusqu'au niveau voulu, donne le volume et le temps de
  renouvellement selon le débit des pompes, et anime la surface, la circulation (jets, aspiration)
  et les bulles dans la vue 3D. Les pertes de charge ne sont pas calculées.
- Scripts et connexion IA : les commandes de bassin et de composants sont dans la consigne des
  scripts.

---

## 1.36.0 — 24 décembre 2026

Xylform CAD 1.36.0 : les pièces d'un plan reçu se reconnaissent mieux, pour une implantation
automatique plus juste.

- Portes dessinées entrouvertes (à partir de 25° environ) et arcs de porte en tirets d'un PDF : la
  baie est fermée et les deux pièces restent séparées (salles de bains, chambres qui se mêlaient à
  l'entrée ou au dégagement).
- Petits jours de quelques centimètres laissés aux angles (bout de mur arrêté avant le tableau d'une
  fenêtre) refermés : une pièce ne fuit plus vers l'extérieur et garde son nom et son aire.
- Cases du cartouche et cadres de la feuille ne sont plus pris pour des pièces sans nom : une pièce
  sans nom doit être entourée de murs et voisine de pièces nommées. Le cadre de la feuille d'un PDF
  ne cache plus le côté extérieur des murs de façade.
- Plan d'immeuble : un vantail dessiné dans un mur de façade est une **fenêtre**, ou une
  **porte-fenêtre** si le plan l'écrit à côté (« PF », « porte-fenêtre ») ; `IMPLANTERAUTO` ne le
  traite plus comme une porte (prises, commandes d'éclairage placées à côté des vraies portes).
- Sur un plan d'étage d'immeuble reçu en PDF : 74 pièces reconnues dont 70 nommées
  (57 avant), 54 aires conformes au plan (38 avant), 4 pièces sans nom (17 avant), et des portes
  ramenées de 115 à 74 au profit des fenêtres.

---

## 1.35.0 — 24 décembre 2026

Xylform CAD 1.35.0 : les plans reçus en PDF se lisent comme un DWG.

- **IMPORTERPDF** (menu Fichier et menu Implantation) : les traits, les arcs et les textes d'un PDF
  vectoriel, exporté par un logiciel de dessin, deviennent des objets du dessin à l'échelle réelle.
  Les calques du PDF sont repris ; sans calques, les traits sont rangés par épaisseur et couleur
  (« PDF-Traits 0,30 mm 000000 ») et `DETECTERPLAN` choisit les murs parmi les traits épais, sans
  confondre les lignes de cote. Les arcs de porte (courbes, ou tirets séparés) redeviennent des
  arcs ; les textes gardent leur position, leur hauteur et leur angle.
- Cadres des étiquettes de pièces d'un PDF mis à part (calque « PDF-Cadres ») : ils ne font plus de
  faux murs au milieu des pièces.
- Parties communes : sur un plan d'immeuble (plusieurs logements), un escalier sans nom (marches
  droites ou balancées) devient « Escalier » et un couloir long et étroit « Circulation », au nouvel
  usage **Parties communes**, qu'`IMPLANTERAUTO` n'équipe pas comme un logement ; un nom écrit
  « commun », « palier d'étage » ou « ascenseur » donne le même usage.
- Une pièce n'est plus écartée parce qu'un petit trait parallèle (placard, gaine) passe en son milieu.
- Aires des étiquettes de pièces lues aussi sans « m² » : « S 9.17 », ou le nombre seul sous le
  nom de la pièce.
- Échelle : celle écrite sur le plan (« Échelle 1:50 », « 1/100 ») est proposée ; **Auto** essaie
  1:20 à 1:200 et garde celle où les pièces se lisent le mieux. Choix de la page pour un PDF de
  plusieurs pages ; une page tournée est remise droite.
- `DETECTERPLAN` reconnaît ensuite murs, portes et pièces avec leurs noms et leurs aires, puis
  `IMPLANTERAUTO` équipe les pièces. Un PDF scanné (image) n'a pas de traits : il reste posé en fond
  de plan avec `ATTACHER`.
- Guide pas à pas de l'implantation, aide F1 (« Lire un plan reçu en PDF ») et notice mis à jour.

---

## 1.34.0 — 24 décembre 2026

Xylform CAD 1.34.0 : des pièces mieux reconnues sur les plans d'architecte, et un menu
Implantation qui conduit de l'import du DWG à la présentation imprimée.

### Reconnaissance des pièces (`DETECTERPLAN`)

- **Étiquettes de pièces** : quand le plan a un calque d'étiquettes (AREA, ROOM, PIECE, LOCAL…),
  seuls ses textes nomment les pièces et donnent leur aire. Les noms d'appareils (« WC suspendu »,
  « Douche 120x90 ») et les surfaces des logements ne nomment plus les pièces. Une étiquette posée
  dans l'épaisseur d'un faux mur (bâti-support, habillage) revient à la pièce voisine, et chaque
  texte va à la plus petite pièce qui le contient.
- **Pièces coupées réunies** : un morceau sans nom séparé d'une pièce par un simple trait (limite de
  carrelage, bord de receveur, trait de placard) lui est rattaché quand l'aire écrite sur le plan le
  confirme.
- **Portes** : un arc de porte n'ouvre qu'une baie (celle dont la largeur s'accorde au vantail, et
  où le vantail fermé revient sur l'axe du mur) : plus de mur fantôme à travers une entrée à cause
  d'une porte dans l'angle. Portes dessinées entrouvertes (45°) reconnues. Les bouts de bâti d'une
  porte voisine ne font plus une « porte en traits ». Quand la cloison est trop courte pour être
  reconnue, le vantail fermé de la porte ferme quand même la pièce.
- Anneaux entre nus extérieurs et intérieurs d'un contour de murs écartés des pièces.
- Sur un plan réel d'étage (96 pièces lues auparavant) : 51 aires conformes au plan au lieu de 36,
  11 pièces sans nom au lieu de 26, et beaucoup moins de portes en trop (bâtis, trappes).

### Parcours Implantation

- **Nouveau menu Implantation** (module métier) : guide pas à pas, puis les étapes dans l'ordre :
  bibliothèque, ouvrir le plan, lire le plan, nommer ou corriger une pièce, implanter
  automatiquement, contrôler, légende des symboles, mise en page, impression ou PDF ; règles par
  pièce, circuits et unifilaire.
- **`IMPLANTATION` option Guide** (`G`) : ouvre le guide (ou l'écrit dans la ligne de commande sans
  fenêtre). Les options Tout et Contrôle ne changent pas.
- Le guide devient **Implantation : du plan DWG à la présentation imprimée** : étapes ajoutées pour
  la légende (`BIBLIONOMENCLATURE`), la mise en page (`MISEENPAGE`, `CARTOUCHE`, `GESTMEP`, vérifiée
  dans le dessin) et l'impression (`IMPRIMERPRES`).
- Aide (F1) et notice complétées.

---

## 1.33.0 — 24 décembre 2026

Xylform CAD 1.33.0 : un guide pas à pas intégré au logiciel, du plan DWG à l'implantation
automatique, et une aide à jour des dernières nouveautés.

### Guides pas à pas

- **Nouvelle commande `PASAPAS`** (alias `TUTORIEL`, `GUIDEPASAPAS`) : un guide s'ouvre à côté du
  dessin, qui reste utilisable. Chaque étape explique quoi faire, propose ses commandes en boutons
  et **se coche toute seule** quand le dessin montre qu'elle est faite. Le bouton ▾ le réduit en une
  ligne, et il reprend à l'étape où vous vous étiez arrêté.
- **Du plan DWG à l'implantation automatique** : activer le module métier, installer sa bibliothèque
  (`.xlib`), ouvrir le plan, `DETECTERPLAN`, corriger les pièces orange avec `LOCAL`,
  `IMPLANTERAUTO`, contrôle `IMPLANTATION`, puis circuits, unifilaire, déperditions, métré et
  maquette 3D. Le guide compte ce qu'il trouve dans le dessin : murs, ouvertures et pièces lus,
  pièces encore à nommer, équipements posés, pièces où il manque quelque chose.
- **Installer et utiliser une bibliothèque de symboles** et **Faire travailler un assistant IA dans
  Xylform CAD** (connexion `MCP`, implantation demandée à l'assistant, scripts).
- Accès : menu **Aide › Guides pas à pas**, bouton **Guide** de l'onglet Métier, entrée du menu
  Métier, liste des guides dans l'aide (`F1`) ; une question comme « par où commencer ? » propose
  d'ouvrir le guide. À l'ouverture d'un DWG avec des calques de murs, la ligne de commande le
  signale. Sans fenêtre (script, assistant IA), `PASAPAS` écrit le guide et l'état de chaque étape.

### Aide mise à jour

- Nouvelles fiches de l'aide par questions : lire un plan d'architecte, corriger une pièce mal lue,
  équiper automatiquement les pièces, règles et contrôle d'implantation, installer un fichier
  `.xlib`, chemins de câbles, soleil réel, croquis, brouillard et rendu dans la vue ; fiches
  bibliothèques et assistant IA complétées (pose par le nom, implantation par l'IA).
- Notice : guides pas à pas, étape « bibliothèque » avant la lecture d'un plan, lecture et
  implantation par l'assistant IA ; présentation du module métier complétée.

---

## 1.32.0 — 24 décembre 2026

Xylform CAD 1.32.0 : un plan d'architecte ouvert se lit tout seul (murs, portes, fenêtres, pièces
nommées) et s'équipe pièce par pièce en électricité et en CVC.

### Lecture d'un plan d'architecte (module métier)

- **Nouvelle commande `DETECTERPLAN`** (alias `RECONNAITREPLAN`, `LECTUREPLAN`) sur un DWG/DXF ouvert
  ou un fond de plan :
  - **murs** reconnus aux paires de traits parallèles (4,5 à 50 cm) des calques de murs, devinés
    d'après leur nom (MUR, CLOISON, VOILE, WALL…, calques « en coupe » préférés aux contours vus) ;
    mur et doublage accolés font un seul mur ; option **Calques** pour les désigner à la main ;
  - **portes** (arc de débattement, en arc ou en polyligne, ou traits du calque des portes ; largeur
    du vantail), **fenêtres** (traits dans la baie) et **passages** ; la baie est franchie et le mur
    continue au-dessus, y compris pour une porte contre un mur en retour ;
  - **pièces** fermées au droit des ouvertures, noms lus sur le plan (« Séjour », « Chambre 2 »,
    « SDB », « Dégt », « Rgt »…) et usage déduit, aire comparée à celle écrite sur le plan, poteaux
    et gaines isolés retirés de l'aire ; balcons, loggias et terrasses écartés ;
  - murs **extérieurs / intérieurs / sur local non chauffé** d'après les pièces de chaque côté ;
  - **unité devinée** (mm, cm ou m) d'après la lecture qui reconnaît le mieux les pièces, unités du
    dessin réglées en conséquence ; option **Unité** pour l'imposer ; lecture d'une zone (deux coins)
    quand le fichier contient plusieurs plans.
- Résultat **en couleur** à vérifier (murs extérieurs en rouge, intérieurs en bleu, portes en violet,
  fenêtres en cyan, pièces par usage, pièces sans nom en orange), **Garder** ou **Annuler** ; une
  nouvelle lecture remplace la précédente. Les objets créés sont des murs, ouvertures et pièces du
  module métier : déperditions, métré, maquette 3D et implantation s'en servent directement.
- À l'ouverture d'un DWG/DXF qui a des calques de murs, la ligne de commande propose la lecture.
- Nouvel usage de pièce **Séjour avec cuisine ouverte** (règles du séjour et de la cuisine réunies).

### Implantation automatique

- **Nouvelle commande `IMPLANTERAUTO`** (alias `IMPLANTATIONAUTO`, `EQUIPERPIECES`) : pose ce qui
  manque dans chaque pièce selon les règles d'`IMPLANTATION` : commandes à côté des portes, émetteur
  sous la fenêtre, entrée d'air sur la menuiserie, bouche d'extraction dans l'angle le plus éloigné
  de la porte, TV et RJ45 ensemble, prises du plan de travail regroupées, autres prises réparties sur
  le pourtour, point lumineux et DAAF au plafond, puis le tableau, le DAAF et les circuits
  spécialisés du logement ; hauteurs de pose des règles.
- Symboles pris dans les **bibliothèques** installées (appareil électrique, nom et mots-clés), sinon
  ceux du module métier ; options **Électricité** et **CVC** ; `IMPLANTATION` contrôle ensuite.
- Boutons **Lire le plan** et **Implanter auto** dans l'onglet Métier, entrées dans le menu Métier ;
  scripts et connexion IA : `DETECTERPLAN "" G` puis `IMPLANTERAUTO T`.

---

## 1.31.0 — 23 décembre 2026

Xylform CAD 1.31.0 : l'assistant IA équipe un plan pièce par pièce en suivant les règles
d'implantation, et sa recherche dans les bibliothèques se fait par mots entiers.

### Implantation électricité et CVC (module métier)

- **Nouvelle commande `IMPLANTATION`** (alias `REGLESIMPLANTATION`, `CONTROLEIMPLANTATION`) :
  pour chaque pièce créée avec `LOCAL`, les équipements à poser selon son usage et son aire, avec
  leur nombre minimal, leur hauteur de pose et leur emplacement conseillé : prises de courant (une
  par 4 m² dans le séjour, 5 à 7 ; 4 au-dessus du plan de travail en cuisine), points lumineux,
  commandes, RJ45, TV, sortie cuisson 32 A, prises spécialisées, DAAF, bouches d'extraction VMC
  (cuisine, salle de bains, WC), entrées d'air (pièces principales), émetteurs ; puis les exigences
  du logement (tableau, DAAF, 3 circuits spécialisés, prises TV et RJ45).
- **Contrôle du plan équipé** : les symboles posés (appareils électriques et symboles des
  bibliothèques, reconnus par leur nom et leurs mots-clés) sont comptés dans chaque pièce, et ce
  qui manque est listé (option Contrôle pour ne voir que les manques).
- **Nouvel outil `xylform_implantation`** pour l'assistant IA : le même contenu, avec le contour,
  le centre et les ouvertures de chaque pièce et les mots à chercher dans la bibliothèque, pour
  poser les symboles puis contrôler le résultat. Sans pièce dans le dessin, `usage=` et `surface=`
  donnent les règles d'un usage. La consigne pour l'IA a une partie « Implanter un logement ».
- Règles usuelles résumées (NF C 15-100, ventilation générale permanente) : à vérifier avec les
  textes en vigueur.

### Connexion IA et bibliothèques

- **Recherche par mots entiers** dans l'outil `xylform_bibliotheque` : chaque mot cherché doit
  commencer un mot du nom, du type, des variantes ou des mots-clés (« pac » trouve « PAC » mais
  plus « Compact »). Accents et casse sont ignorés, et un mot peut couvrir des mots qui se suivent
  (« 230v » trouve « 230 V »).

---

## 1.30.0 — 23 décembre 2026

Xylform CAD 1.30.0 : un assistant IA relié par la connexion MCP se sert de vos bibliothèques
(chercher, poser, ajouter, importer), et la ligne de commande se règle à la souris.

### Connexion IA et bibliothèques

- **Nouvel outil `xylform_bibliotheque`** pour l'assistant IA : liste des bibliothèques et des
  onglets, recherche dans les noms, types, variantes et mots-clés, fiche d'un symbole (variantes,
  taille, 2D/3D, hauteur de pose) avec l'exemple de pose par script.
- **Poser un symbole par son nom** : `INSERERSYMBOLE` et `BIBLIOPOSER` acceptent « Bibliothèque ›
  Nom », le nom seul, le nom de bloc d'une variante ou quelques mots, puis les points d'insertion
  avec les options Rotation, HauteurZ, Échelle, **Variante** (nouvelle), Mur et Série. La pose se
  fait dans la commande : les points d'un script lui parviennent (avant, elle attendait un clic).
  Un nom introuvable ou qui désigne plusieurs symboles est une erreur qui les cite.
- **État du dessin** : les symboles posés y figurent (bibliothèque, bloc, calque, position,
  rotation) et les pièces 3D posées y sont signalées comme venant de la bibliothèque.
- **Suppressions confirmées à l'écran** : quand c'est l'assistant IA qui demande de supprimer une
  bibliothèque, d'en restaurer une, de retirer un composant ou de supprimer un gabarit, la fenêtre
  de confirmation s'affiche et c'est vous qui répondez. Les autres questions gardent leur réponse
  automatique. La suppression d'un gabarit et le retrait d'un composant demandent désormais une
  confirmation, aussi à la main.
- La consigne pour l'IA (`docs/scripts-ia.md`) a une partie « Bibliothèques », avec un exemple
  vérifié par les tests.

### Scripts

- **Fenêtres remplies sur la ligne** : `clé=valeur` ou `clé="texte avec espaces"` répondent aux
  fenêtres de la commande (`BIBLIOAJOUTER $piece 0,0 nom="Coude 45" onglet=CVC motscles="pvc"`).
  La clé est le début du libellé du champ ; le compte rendu montre chaque fenêtre avec ses clés et
  ses valeurs. Une valeur qu'aucune fenêtre ne prend est signalée ; à une invite de texte,
  `L=120` reste une réponse ordinaire.
- **Fichiers et dossiers par leur chemin** : `fichier="C:\…"` répond à une boîte « Ouvrir »
  (`BIBLIOIMPORT`, `IMPORTER`…), `dossier="C:\…"` à un choix de dossier (`BIBLIODOSSIER`),
  `bouton=` à une boîte à plusieurs boutons. Sans chemin, une commande lancée par l'assistant IA
  dit ce qu'il manque au lieu de s'arrêter sans rien faire.
- Quand une commande s'arrête sur une erreur, le compte rendu montre cette erreur (et non « il
  reste des valeurs »).

### Ligne de commande

- **Hauteur réglable à la souris** : tirez le bord du haut de la ligne de commande pour voir plus
  ou moins de lignes d'historique ; le réglage est gardé (double-clic : 3 lignes). F2 l'agrandit
  toujours d'un coup.
- Le réglage « Lignes d'historique » des `OPTIONS` va jusqu'à 60 lignes, et il est enfin respecté
  au-delà de 4 lignes (la hauteur était bloquée).

---

## 1.29.0 — 23 décembre 2026

Xylform CAD 1.29.0 : les blocs 3D des bibliothèques DWG et DXF gardent leurs volumes.

### Bibliothèques

- **`BIBLIOIMPORT` garde les volumes 3D des blocs** : un bloc qui contient des solides devient un
  symbole avec ses pièces 3D (et son dessin 2D s'il en a un). Posé, il donne la copie du bloc 2D
  et des solides indépendants, comme les pièces ajoutées en 1.28.0. Un bloc qui n'a que des
  volumes n'est plus écarté. L'écran de vérification indique combien de symboles ont des volumes.
- Les volumes sont gardés en corps maillés (comme un STL importé) : la conversion se fait sans le
  noyau 3D, même pour une grosse bibliothèque ; `CONVSOLIDE` les change en solides exacts.

### Fichiers

- **Volumes 3D des DXF et des DWG antérieurs à 2013** (modèle SAT écrit dans l'entité) : relus et
  maillés, à l'import (`IMPORTER`, `OUVRIR`) comme dans les bibliothèques. Jusqu'ici seuls les
  DWG 2013 et suivants donnaient leurs volumes. Les surfaces gauches sont approchées par leur plan
  moyen, comme pour les DWG récents.
- Les fonds de plan (`ATTACHER`) restent en dessin seul, sans les volumes.

---

## 1.28.0 — 23 décembre 2026

Xylform CAD 1.28.0 : vos pièces 3D entrent dans la bibliothèque. Un solide du dessin, un corps
STL/3MF ou un dossier de fichiers STEP, IGES, STL, 3MF, OBJ devient un symbole de la palette
Bibliothèques, qui se pose comme les autres et devient un solide indépendant, modifiable.

### Pièces 3D dans la bibliothèque

- **`BIBLIOAJOUTER` accepte les solides 3D** et les corps maillés (STL, 3MF, OBJ importés), seuls
  ou avec du dessin 2D (symbole de plan + volume). La forme exacte est gardée, ramenée au point de
  base, avec son nom, sa couleur, sa matière, ses cotes modifiables et ses filetages. Le dessin
  n'est pas modifié.
- **Vignette 3D** : les pièces 3D s'affichent en vue isométrique dans la palette, marquées « 3D ».
- **`BIBLIODOSSIER` lit aussi les pièces 3D** : chaque fichier STEP, IGES, STL, 3MF ou OBJ d'un
  dossier devient un symbole (les sous-dossiers deviennent des groupes) ; unité des STL/OBJ choisie
  une fois pour tout le dossier. Point de base : l'origine du fichier si elle est sur la pièce,
  sinon le centre de la pièce en plan, posée sur son dessous. Les volumes des DWG sont repris aussi.
- **Pose comme les symboles** : glisser-déposer ou `BIBLIOPOSER`, aperçu filaire de la pièce au
  curseur, accrochages aux objets, hauteur Z, Tab = +90°, échelle, collé au mur, pose en série.
- **Copies indépendantes** : chaque pièce posée est un solide ordinaire (perçage, booléens, congés,
  export STL/3MF/STEP…). Elle garde la trace de son symbole : clic droit › Sélectionner les copies,
  Tab sur les pièces sélectionnées (rotation autour de leur point d'insertion), `BIBLIOREMPLACER`
  (pièce 3D ↔ symbole 2D, à la même place, même rotation et même calque) et
  `BIBLIONOMENCLATURE` (une pose compte une fois, quel que soit le nombre de solides). Copier,
  coller ou mettre en réseau une pièce donne de nouvelles poses.
- **`BIBLIOREDEFINIR`** accepte aussi des solides ; les pièces déjà posées restent telles quelles
  (copies indépendantes).
- Les pièces 3D sont comprises dans l'export `.xlib`, les sauvegardes datées et la corbeille.
- Aide par questions (F1) : « Mettre mes pièces 3D dans la bibliothèque ».

---

## 1.27.0 — 22 décembre 2026

Xylform CAD 1.27.0 : un rendu entièrement retravaillé, de l'esquisse à main levée à l'image photo, avec le soleil réel, les scènes animées, un éditeur de matériaux et le rendu interactif dans la vue.

### Vue 3D en direct

- **Style Croquis** (`STYLEVISUEL` › Croquis, onglet Vue › Styles visuels) : dessin d'esquisse sur
  fond papier, profils épais autour des volumes, traits qui dépassent un peu aux coins, tremblé à
  main levée et trait doublé, faces adoucies comme une aquarelle légère.
- **Réglage des arêtes** (`ARETES`) pour les styles Réaliste, Ombré et Croquis : arêtes affichées
  ou non, couleur (teinte foncée de l'objet, couleur de l'objet, noir), épaisseur, profils,
  dépassement, main levée, trait doublé, arêtes cachées en tirets. Gardés d'une séance à l'autre.
- **Soleil réel** (`SOLEIL`) : lieu (villes proposées ou latitude et longitude), date, heure,
  heure d'été, angle du nord du plan. Les ombres portées suivent l'heure en direct, aussi dans les
  styles Réaliste, Ombré et Croquis ; lumière orangée au lever et au coucher, nuit sous l'horizon.
  Hauteur, direction, lever et coucher du soleil affichés. Le lancer de rayons prend le même soleil.
- **Curseur de l'heure** dans la barre d'état quand le soleil réel est activé : glissez, les
  ombres tournent ; un clic sur l'heure ouvre les réglages. `REGLERSOLEIL` règle tout à la ligne
  de commande (scripts).
- **Brouillard de profondeur** (`BROUILLARD`, `REGLERBROUILLARD`) : début et fin en % de la
  profondeur du modèle, couleur du fond ou couleur choisie ; les arêtes s'y fondent aussi.
- **Onglets de scènes** en haut de la vue 3D : un clic rejoint la scène par une transition animée
  (caméra, style, calques, coupe), l'heure du soleil glissant d'une scène à l'autre. Clic droit :
  mettre à jour, renommer, supprimer ; « + » crée une scène. Les scènes gardent le soleil et le
  brouillard.

### Image calculée (lancer de rayons)

- **Rendu interactif dans la vue** (`RAYONSDIRECT`, onglet Vue › Rendu) : le lancer de rayons
  tourne directement dans la vue ; on tourne autour du modèle, l'image repart grossière pendant
  le geste et s'affine dès que la vue s'arrête. Le dessin modifié est recalculé tout seul.
- **Préréglages en un clic** dans la fenêtre `RAYONS` : Intérieur jour, Intérieur nuit, Extérieur
  (soleil réel, ciel physique), Studio produit.
- **Effets photo sans recalcul** : éblouissement autour des lumières fortes, vignettage, balance
  des blancs (plus froid / plus chaud), contraste et saturation, appliqués à l'aperçu et à l'image
  enregistrée.
- **Rendu d'une zone** : bouton **Zone…**, tracez un rectangle sur l'image ; seul ce détail est
  recalculé, à pleine qualité, et vient se poser sur l'image.
- **Rendu de toutes les scènes** : une image par scène avec les mêmes réglages, rangées dans une
  archive ZIP.
- **Ciel en image HDR** (`CIELHDR`) : importez un fichier `.hdr` ou `.exr` ; il éclaire la scène,
  donne les reflets et sert de fond, en Photoréaliste comme dans le lancer de rayons. Rotation et
  intensité réglables ; l'image est enregistrée dans le dessin.
- **Éditeur de matériaux** (`EDITMATIERE`) : vos propres matériaux, créés d'après la bibliothèque —
  couleur, rugosité, métal, vernis, transparence et indice de réfraction (verre), matière
  lumineuse — avec un aperçu sur une sphère. Ils sont enregistrés dans le dessin et proposés dans
  `MATERIAU` et les Propriétés (famille « Personnels »).

---

## 1.26.0 — 22 décembre 2026

Xylform CAD 1.26.0 : des chemins de câbles fil et dalle marine aux formats du marché, avec leurs coudes et raccords.

### Nouveautés — module métier

- **Chemins de câbles fil et dalle marine** (`CHEMINCABLE`) : deux familles avec les formats
  courants. Dalle marine (tôle perforée) : hauteurs 25, 50 et 100 mm, largeurs 50 à 600 mm ; fil
  (treillis soudé, maille 50 × 100 mm) : hauteurs 30, 54, 80, 105 et 150 mm, largeurs 50 à
  600 mm. Option format `O` (`300x50`), famille `F`, rayon des coudes `R`, changement de niveau `N`,
  départ en té sur un chemin existant.
- **Coudes arrondis** au rayon intérieur du catalogue (100 mm en dalle, 50 mm façonnés en fil),
  directions limitées aux angles des coudes existants (15°, 30°, 45°, 90° en dalle ; 45°, 90° en fil),
  réglables.
- **Raccords des chemins** dans `RACCORDS`, `METRES` et `DQE` : coudes, tés, croix, réductions,
  changements de niveau, éclisses, embouts, éléments droits de 3 m.
- **Maquette 3D fidèle** (`MAQUETTE3D`) : tôle pliée en U pour la dalle, treillis de fils pour le
  fil, coudes compris, pièce verticale aux changements de niveau ; `CONFLITS` suit les coudes.
- Les propriétés d'un chemin changent sa famille, son format et le rayon de ses coudes ; les
  chemins des versions précédentes restent lus.

---

## 1.25.0 — 21 décembre 2026

Xylform CAD 1.25.0 : la ventilation, les calculs de réseaux et les livrables du module métier ; blocs dynamiques et indices de révision ; une notice complète.

### Nouveautés — module métier

- **Gaines de ventilation 3D** (`GAINE`) : rondes (Ø80 à Ø630) ou rectangulaires, réseaux soufflage,
  reprise, extraction, air neuf et rejet, hauteur d'axe en faux plafond, piquage en partant d'une
  gaine existante, montées et descentes verticales. `RACCORDS` trouve leurs coudes, tés,
  réductions et transitions rond / rectangulaire ; `MAQUETTE3D` les montre en volume (coudes
  fermés, réductions et transitions modélisées) ; `METRES` compte longueurs et raccords.
- **Dimensionnement des réseaux** (`DIMENSIONNER`) : débit saisi, calculé d'après la puissance
  (chauffage) ou d'après les points de puisage desservis (eau sanitaire, simultanéité) ; vitesse,
  pertes de charge linéaires et singulières, diamètre ou section conseillés, application en un clic ;
  capacité des évacuations selon leur pente ; tableau ou CSV.
- **Émetteurs de chauffage** (`EMETTEURS`) : radiateurs à panneaux (type, hauteur, longueur) ou
  plancher chauffant (pas de pose, température de surface, longueur de tube, boucles) choisis
  d'après les déperditions de chaque pièce et le régime d'eau ; débits d'eau ; étiquettes des pièces.
- **Détection des conflits** (`CONFLITS`) : réseaux trop proches, réseau dans un mur, contre une
  poutre ou un poteau ; les traversées de murs donnent les **réservations** à prévoir (diamètre) ;
  repérage sur le plan et tableau.
- **Devis quantitatif estimatif** (`DQE`) : à partir du métré, lots numérotés, prix unitaires gardés
  sur le poste, TVA ; **classeur tableur .xlsx** à formules (les totaux suivent les prix saisis dans
  le tableur), CSV ou tableau dans le dessin.
- **Schémas de principe** (`SCHEMAPRINCIPE`) du chauffage (générateur, collecteur, émetteurs,
  puissances, débits) et de la ventilation (caisson, bouches, débits), dessinés dans le plan.
- **Note de calcul PDF** (`NOTECALCUL`) : hypothèses, déperditions par pièce et par paroi,
  émetteurs, dimensionnement, électricité, conflits et réservations, schémas de principe, métré ;
  pages A4 numérotées, parties au choix.
- Propriétés métier : débit de calcul des tuyaux, réseau, section et débit des gaines.

### Nouveautés — dessin

- **Blocs dynamiques** (`BLOCDYN`, `MODIFDYN`) : porte (largeur, sens, poussant / tirant, un ou deux
  vantaux), fenêtre (vantaux, coulissant, fixe), table et chaises, lit, radiateur, escalier droit,
  bouche de ventilation. Les dimensions et variantes se changent à tout moment dans la palette
  Propriétés, par double-clic ou pour plusieurs copies à la fois.
- **Tableau des indices de révision** (`INDICES`) au-dessus du cartouche des présentations : indice
  suivant proposé (A, B, C…), date, modification, auteur ; le champ INDICE du cartouche suit ;
  les fenêtres de la feuille se décalent pour lui laisser la place.

### Notice

- **Notice d'utilisation complète** (`docs/NOTICE.md`) : 18 chapitres, du premier trait au dossier
  d'exécution, raccourcis, dépannage, et index de toutes les commandes (tenu à jour par les tests).
  Elle alimente aussi l'aide `F1`.
- Aide par questions : fiches sur les gaines, le dimensionnement, les émetteurs, les conflits, le
  DQE, les notes de calcul, les blocs dynamiques et les indices de révision.

### Contrôle

- Contrôle complet de la 1.24.0 avant ces ajouts (compilation, 470 tests, 112 tests du noyau 3D,
  construction, essai réel dans le navigateur) : aucun défaut relevé.

---

## 1.24.0 — 17 décembre 2026

Xylform CAD 1.24.0 : un assistant d'aide par IA, en option.

### Nouveautés

- **Assistant d'aide par IA (facultatif)** : dans l'aide, « Demander à l'IA » répond à une question
  libre et propose des boutons pour lancer les commandes citées (seules les commandes qui existent
  vraiment sont proposées). « Configurer l'assistant » demande votre propre clé d'accès et le
  modèle ; la clé reste sur cet ordinateur, hors des dessins. Seuls la question, la liste des
  commandes et quelques fiches d'aide sont envoyées : rien du dessin. Messages clairs en cas de clé
  refusée, de quota atteint, de modèle inconnu ou de réseau coupé. Sans clé, l'aide fonctionne
  comme avant.
- Aide par questions : fiche « Demander à un assistant IA (option) ».

---

## 1.23.0 — 17 décembre 2026

Xylform CAD 1.23.0 : coter d'un coup, et hachurer en bois, béton, isolant…

### Nouveautés

- **Cotation rapide** (`COTRAP`) : choisissez des objets (lignes, polylignes, cercles, points), puis
  cliquez l'emplacement de la ligne de cote : toutes les cotes sont posées d'un coup, horizontales
  (au-dessus ou en dessous) ou verticales (à gauche ou à droite). Options **Série** (bout à bout),
  **Base** (toutes depuis le premier point, lignes empilées), **Total** (cote d'ensemble),
  **Horizontal** et **Vertical**. Une seule opération annulable ; entrée dans le menu Cotation et le
  ruban.
- **Motifs de hachures de matériaux** : Bois, Isolant, Béton, Brique, Sable / terre et Acier,
  dans la commande `HACHURES` (option Motif), dans le ruban et dans le panneau Propriétés. Ils
  respectent contours, îlots, échelle et angle, sont stables d'un calcul à l'autre, s'impriment,
  s'exportent en PDF/SVG et sortent en traits dans le DXF.
- Aide par questions : fiches « Coter vite plusieurs points d'un coup » et « Hachures de matériaux ».

---

## 1.22.0 — 17 décembre 2026

Xylform CAD 1.22.0 : un logo dans le cartouche, le dernier objet d'un mot, la taille des flèches à portée de main.

### Nouveautés

- **Image (logo) dans le cartouche** : dans l'éditeur de feuille (Dessiner sur la feuille),
  « Ajouter une image… » pose un PNG ou un JPEG dans la case de gauche du cartouche, centré et à
  ses proportions. Le fond transparent est respecté. Position et largeur se règlent en mm ; elle
  s'affiche dans l'aperçu, sort à l'impression et en PDF (avec sa transparence), et suit
  l'enregistrement du dessin. « Logo des nouvelles feuilles » le mémorise sur ce poste, hors du
  dessin : chaque nouvelle feuille le reprend.
- **Cartouche société** : nouveau modèle de cartouche 180 × 40 mm (commande `CARTOUCHE`) avec une
  case de logo à gauche, le titre et le repère au centre, trois lignes d'adresse, la référence,
  puis l'échelle, la date, la feuille et l'indice à droite.
- **Option Dernier (D)** à l'invite « Choisissez les objets » de toutes les commandes : tapez **D**
  pour choisir le dernier objet créé. Elle s'ajoute aux objets cliqués et à **P** (Précédent).
- **Taille des flèches** dans le ruban de cotation, à côté de la hauteur du texte (elle se règle
  aussi par style de cote dans `STYLECOTE`, et par cote avec `PROPCOTE`).
- Aide par questions : fiche « Mettre un logo (une image) dans le cartouche » ; la fiche
  « Reprendre la sélection précédente » parle maintenant de D.

---

## 1.21.0 — 15 décembre 2026

Xylform CAD 1.21.0 : reprendre la sélection précédente, et dessiner, écrire et modifier le
cartouche directement sur les présentations.

### Nouveautés

- **Option Précédent (P)** à l'invite « Choisissez les objets » de toutes les commandes
  (`DEPLACER`, `COPIER`, `ROTATION`, `EFFACER`…) : tapez **P** pour reprendre le dernier jeu de
  sélection validé. Les objets supprimés depuis sont ignorés ; vous pouvez encore cliquer d'autres
  objets avant Entrée. L'invite propose maintenant `[Tout/Précédent]`.
- **Dessiner sur la feuille** : nouveau bouton de l'éditeur de présentation, avec les outils
  Choisir, Ligne, Polyligne, Rectangle, Cercle et Texte. Les objets sont posés en millimètres sur la
  feuille, par-dessus les vues, et sortent à l'impression et en PDF. Accrochage aux extrémités,
  milieux, centres et coins du cadre ; Maj = horizontal ou vertical. Avec Choisir : clic, Maj+clic
  ou fenêtre ; glisser pour déplacer ; poignées pour étirer ; Suppr pour effacer ; double-clic sur un
  texte pour le modifier (texte, hauteur, alignement et gras aussi dans le panneau de droite). Les
  textes acceptent les champs (`%<TITRE>%`, `%<DATE>%`…). Chaque modification s'annule par Ctrl+Z
  et tout est enregistré dans le fichier .xcad.
- **Cartouche modifiable** : « Rendre le cartouche modifiable » transforme le cartouche de la
  feuille (standard ou bloc à attributs) en traits et textes ordinaires de la feuille : changez sa
  forme, déplacez-le, ajoutez ou effacez des cases. Les champs restent remplis automatiquement et
  les valeurs propres à la feuille sont gardées. Le cartouche suit le coin bas droit quand le
  format change. « Cartouche d'origine » revient au cartouche choisi.
- Aide par questions : fiches « Reprendre la sélection précédente (option P) » et « Dessiner,
  écrire et modifier le cartouche sur une présentation ».

---

## 1.20.0 — 12 décembre 2026

Xylform CAD 1.20.0 : poser vite (contre un mur, en série) et compter ce qui est posé.

### Nouveautés

- **Coller au mur** : case en bas de la palette Bibliothèques, ou option **Mur** (M) pendant la
  pose. Le symbole se pose sur la ligne la plus proche (mur, cloison, contour), tourné
  perpendiculairement à elle, son haut vers le côté du curseur. La rotation saisie et Tab s'ajoutent
  à celle du mur. Le réglage vaut aussi pour un symbole glissé depuis la palette sur le dessin, et
  il est gardé d'une séance à l'autre. Loin de tout mur (plus de deux fois la taille du symbole,
  et au moins 30 cm), la pose reste libre.
- **Pose en série** : option **Série** (S) pendant la pose. Choisissez deux points, puis un nombre
  de symboles (extrémités comprises) ou un pas depuis le premier point. Les symboles sont orientés
  le long de la ligne, ou collés au mur en mode Mur. Un seul Ctrl+Z retire toute la série.
- **Nomenclature des symboles** (`BIBLIONOMENCLATURE` ; menu Bibliothèques, ruban, bouton
  « Nomenclature… » de la palette) : quantités des symboles posés, dans tout le dessin ou dans la
  sélection, par symbole et variante, regroupées par onglet de la palette ou par bibliothèque, avec
  le total. Les blocs qui ne viennent d'aucune bibliothèque peuvent être comptés à part. Résultat
  en tableau dans le dessin (modifiable avec `MODIFTABLEAU`), en fichier CSV, ou les deux.
- Aide par questions : fiche « Poser des symboles contre un mur ou en série, et les compter ».

---

## 1.19.0 — 12 décembre 2026

Xylform CAD 1.19.0 : le digraphe, deux prénoms lisibles à ±45° dans un même volume à imprimer, et
des textes 3D à la bonne hauteur.

### Corrections

- **Hauteur des lettres** : avec les polices intégrées, `TEXTE3D` et `TEXTEFLIP` donnaient des
  majuscules environ 39 % plus hautes que la hauteur demandée. Elles mesurent maintenant exactement
  la hauteur saisie (mesurée sur le « H » de chaque police). Les textes déjà posés dans vos dessins
  ne changent pas.

### Nouveautés

- **Digraphe ±45°** : dans `TEXTEFLIP`, nouveau choix « Lecture des deux mots » : *Face et côté (90°)*
  (comme avant) ou *Diagonale ±45° (digraphe)*. Le premier mot se lit depuis l'avant gauche, le second
  depuis l'avant droit. La commande `DIGRAPHE` ouvre directement ce mode.
- **Lettres lissées** : chaque lettre est l'intersection des deux lettres, construite en voxels puis lissée.
  Réglages : hauteur, renfort des traits fins (0 à 3), lissage (équilibré, très arrondi, subtil, brut).
  Police au choix, comme pour le texte flip (polices intégrées, polices installées, fichier .ttf / .otf) ;
  ♥ ★ ∞ ♦ + sont dessinés par le logiciel.
- **Espacement automatique** : l'entraxe est calculé sur la forme réelle des lettres pour laisser 3 mm de jeu.
- **Mots de longueurs différentes** : le mot le plus court est complété par des ♥ (à la fin, au début ou
  des deux côtés). Un espace aux mêmes places dans les deux mots laisse un vide.
- **Socle** : coins arrondis, rectangulaire, barre de liaison fine ou aucun ; épaisseur et marge réglables.
  Les lettres s'enfoncent légèrement dans le socle et sont fondues avec lui en un seul solide.
- **Découpe pour l'impression** : un seul volume, découpé pour le plateau de l'imprimante (coupes placées
  entre les lettres, à travers une lettre seulement si le plateau est trop petit, sections rebouchées
  étanches), ou lettre par lettre (avec ou sans sa portion de socle). Écart réglable entre les pièces
  dans le dessin.
- **Export STL** : case « Enregistrer aussi les STL » : un fichier par pièce, dans une archive .zip,
  chaque pièce centrée et posée à plat.
- Aide (F1) : question « faire un digraphe ».

### Détails

- Les pièces sont des corps maillés étanches : déplacer, pivoter, booléens, coupe, mesure et export
  fonctionnent comme pour un STL importé (`CONVSOLIDE` en fait un solide B-rep).
- Les cases de voxels qui ne se touchent que par une arête ou un sommet sont comblées pour garder une
  surface étanche (le nombre de cases ajoutées est indiqué).

---

## 1.18.0 — 12 décembre 2026

Xylform CAD 1.18.0 : une seule bibliothèque de symboles, et la main sur les symboles déjà posés.

### Nouveautés

- **Une seule bibliothèque** : la palette « Symboles » est fondue dans la palette Bibliothèques.
  À la première ouverture, vos symboles sont repris dans l'onglet **« Mes symboles »**, avec leurs
  groupes (rien n'est effacé de l'ancien stockage). `SYMBOLES` ouvre cet onglet, `AJOUTSYMBOLE` y
  ajoute des objets du dessin, `INSERERSYMBOLE` pose un symbole de n'importe quelle bibliothèque par
  son nom, `MESCOMPOSANTS` travaille sur les mêmes symboles (un composant retiré va à la corbeille).
- **Remplacer des symboles posés** (`BIBLIOREMPLACER`, clic droit sur un symbole de la palette ›
  « Remplacer la sélection par ce symbole », ou bouton « Remplacer des symboles… » des réglages pour
  une variante précise) : position, rotation, calque et échelle choisie gardés ; Ctrl+Z revient.
- **Sélectionner les copies** d'un symbole dans le dessin (clic droit › « Sélectionner les copies du
  dessin », avec leur nombre).
- **Redéfinir un symbole depuis le dessin** (`BIBLIOREDEFINIR`, clic droit ou bouton « Redéfinir… »
  des réglages) : objets choisis et point de base ; le symbole est redessiné dans la bibliothèque
  (ancienne version sauvegardée avec la date) et toutes ses copies du dessin suivent.
- **Mettre à jour les copies du dessin** d'après la bibliothèque, quand le symbole a changé depuis
  la pose ; **reprendre la version modifiée dans le dessin** (après `MODIFBLOC`) dans la
  bibliothèque, ancienne version sauvegardée.
- Menu Bibliothèques : « Mes symboles » et « Remplacer des symboles posés… ».
- Aide par questions : fiche « Remplacer ou mettre à jour des symboles posés ».

---

## 1.17.0 — 12 décembre 2026

Xylform CAD 1.17.0 : la palette Bibliothèques devient un menu à part, avec vos propres onglets.

### Nouveautés

- **Menu à part** : la palette Bibliothèques (`BIBLIO`) n'a plus besoin du module métier. Elle a son
  menu **Bibliothèques** dans la barre de menus, un groupe dans l'onglet Insertion du ruban et son
  bouton dans la barre de titre.
- **Vos onglets** :
  - **+** crée un onglet ; double-clic le renomme ; glisser un onglet sur un autre le déplace ;
  - clic droit : renommer, **calque de pose** (les symboles posés depuis l'onglet vont sur ce
    calque), **métiers suivis** (leurs symboles y apparaissent seuls, même ceux des bibliothèques
    ajoutées plus tard), déplacer, supprimer ;
  - Électricité, CVC et Commun restent les onglets de départ, et peuvent eux aussi être renommés,
    déplacés ou supprimés ; ⚙ › « Onglets de départ » les remet.
- **Remplir un onglet comme vous voulez** :
  - glisser un symbole sur un onglet l'y range (depuis un autre onglet : il est déplacé ; Ctrl : il
    est copié), sur un symbole pour choisir sa place, sur ★ Favoris pour en faire un favori ;
  - `BIBLIOAJOUTER` (ou ＋ dans la palette, ou clic droit sur l'onglet) : symbole créé depuis des
    objets du dessin (point de base, nom, onglet, groupe, mots-clés, hauteur Z) ; les copies de
    blocs choisies sont éclatées dans le symbole ;
  - `BIBLIODOSSIER` : chaque fichier DWG/DXF d'un dossier devient un symbole (nom du fichier),
    les sous-dossiers deviennent des groupes, le tout rangé dans un onglet ;
  - `BIBLIOIMPORT` propose « Ranger dans » : onglets par métier, nouvel onglet ou onglet existant.
    Une bibliothèque rangée dans un onglet ne se répand pas dans les onglets par métier.
- **Clic droit sur un symbole** : poser, réglages, favori, copier ou déplacer vers un onglet,
  retirer de l'onglet, renommer, **mots-clés** et hauteur Z, supprimer de la bibliothèque.
- **Recherche dans tous les onglets** : nom, type, variantes et mots-clés, toutes bibliothèques.
- **Onglet Récent** à part : les derniers symboles posés, avec leurs réglages.
- **Glisser-déposer sur le dessin** : un symbole (ou un favori, un récent) lâché sur le dessin est
  posé à cet endroit, accrochages aux objets compris. Un symbole posé se déplace ensuite en le
  glissant (clic gauche maintenu, comme tout objet depuis la 1.14.2).
- **Corbeille** (palette › ⚙ › Corbeille) : un onglet ou un symbole supprimé y va après
  confirmation ; ↺ le remet à sa place (le symbole revient dans les onglets qui le montraient),
  ✕ l'efface pour de bon, « Vider la corbeille » après confirmation.
- Le fichier `.xlib` emporte aussi les onglets qui montrent ses bibliothèques ; à l'import, un
  onglet du même nom reçoit les symboles au lieu d'être recréé.
- Sans le module métier, les symboles posés ne comptent pas comme appareils électriques, et Tab ne
  tourne que les symboles venus des bibliothèques.
- Aide par questions : fiche « Créer mes onglets de symboles ».

---

## 1.16.0 — 10 décembre 2026

Xylform CAD 1.16.0 : gestionnaire de mise en page pour l'impression.

### Nouveautés

- **Gestionnaire de mise en page** (`GESTMEP`, aussi `PAGESETUP` ; onglet Sortie › Mise en page,
  menu Fichier, clic droit sur un onglet de présentation, bouton **Mise en page** de l'éditeur) :
  - à gauche, les **présentations** du dessin : **Nouvelle** (feuille A3 ajustée à la vue de
    l'écran), **Renommer** (ou double-clic), **Dupliquer**, **Supprimer** (avec confirmation,
    Ctrl+Z pour revenir), ↑ ↓ pour l'ordre des onglets ;
  - à droite, la **mise en page** de la présentation choisie : sortie par défaut (fichier PDF ou
    imprimante du système), format et orientation de la feuille, **format du papier** (identique
    à la feuille ou un autre : une A1 s'imprime sur une A4), orientation du papier, unités
    (millimètres ou pouces), **zone d'impression** (feuille entière ou étendue de son contenu),
    **Ajuster au papier** ou **échelle** en %, **Centrer sur le papier** ou décalage X/Y,
    **épaisseurs de ligne** imprimées ou traits fins, épaisseurs à l'échelle d'impression,
    **style de tracé** ; aperçu de la page sur le papier, dimensions et alerte si la zone dépasse ;
  - **mises en page nommées** : « Enregistrer sous… » garde les réglages sous un nom, à
    **appliquer** à une présentation ou **à toutes**, renommer, supprimer.
- La mise en page est utilisée par l'impression, le PDF (`IMPRIMERPRES`, éditeur, onglets) et
  les autres exports de présentations ; chaque page s'imprime sur son propre format de papier.
- Les présentations, leurs mises en page et les mises en page nommées sont **enregistrées dans le
  fichier .xcad** et reprises à l'ouverture ; les fichiers plus anciens s'ouvrent avec la mise en
  page par défaut (feuille à 100 %). Toute la session du gestionnaire s'annule en un Ctrl+Z.
- Aide par questions : fiche « Gérer les mises en page d'impression ».

---

## 1.15.0 — 9 décembre 2026

Xylform CAD 1.15.0 réunit en une seule mise à jour les nouveautés des versions 1.14.0, 1.14.1 et
1.14.2 détaillées ci-dessous :

- **Présentations depuis la vue de l'écran** (1.14.0) : `MISEENPAGE` met en page la vue actuelle,
  tout le dessin ou une fenêtre, à l'échelle voulue ou ajustée, format automatique, page entière ;
  onglets en bas de l'écran avec renommer, dupliquer, déplacer, imprimer, PDF.
- **Bibliothèques exportées et jamais perdues** (1.14.1) : export en .xlib avec favoris,
  suppression confirmée, sauvegarde datée à chaque suppression, restauration.
- **Glisser-déplacer** (1.14.2) : clic gauche maintenu sur un objet pour le déplacer, Ctrl pour
  poser une copie.

---

## 1.14.2 — 9 décembre 2026

Xylform CAD 1.14.2 : déplacer un objet en le glissant.

### Nouveautés

- **Glisser-déplacer** : clic gauche maintenu sur un objet, glissez la souris, relâchez au point
  d'arrivée. L'objet suit le curseur avec son aperçu ; le point saisi et le point de lâcher
  s'accrochent aux objets (extrémité, milieu, centre…) et suivent le repérage polaire, pour une
  pose précise. Si l'objet fait partie de la sélection, toute la sélection se déplace.
  Ctrl maintenu au lâcher : une copie est posée. Échap pendant le glisser : rien ne bouge.
  Ctrl+Z annule le déplacement.
- La fenêtre de sélection (glisser depuis le vide) et l'étirement par poignées (glisser depuis
  un carré bleu) gardent leur comportement.
- Réglage dans les Options : « Glisser un objet (clic gauche maintenu) le déplace » (activé par
  défaut).

---

## 1.14.1 — 9 décembre 2026

Xylform CAD 1.14.1 : bibliothèques exportées, et jamais perdues.

### Nouveautés

- **Exporter les bibliothèques** (`BIBLIOEXPORT`, palette Bibliothèques › ⚙) : une bibliothèque
  ou **toutes d'un coup** dans un seul fichier .xlib, **avec leurs favoris** (symbole et réglages
  de pose). Le fichier se relit avec `BIBLIOIMPORT` sur ce poste ou un autre ; les anciens .xlib
  restent lisibles.
- **Suppression confirmée** (✕ dans la palette › ⚙, ou `BIBLIORETIRER`) : une confirmation est
  toujours demandée.
- **Sauvegarde datée à chaque suppression** : la bibliothèque et ses favoris sont copiés avec la
  date et l'heure avant d'être retirés, dans la même opération (si la copie échoue, rien n'est
  supprimé). Un réimport qui remplace une bibliothèque du même nom sauvegarde aussi l'ancienne
  version.
- **Restaurer** (`BIBLIORESTAURER`, ou palette › ⚙ › Sauvegardes) : la liste des sauvegardes,
  les plus récentes d'abord ; ↺ remet la bibliothèque et ses favoris en place. Si une version
  est installée, elle est elle-même sauvegardée avant d'être remplacée : rien ne se perd. Chaque
  sauvegarde peut aussi être exportée en .xlib ; elle n'est effacée que sur demande, après
  confirmation.

---

## 1.14.0 — 9 décembre 2026

Xylform CAD 1.14.0 : des présentations à partir de ce que vous voyez à l'écran.

### Nouveautés

- **Présentation depuis la vue de l'écran** : `MISEENPAGE` (ou le bouton feuille à droite des
  onglets en bas de l'écran) met en page exactement ce que montre l'écran, y compris une vue 3D
  tournée librement : même direction de vue, même cadrage. Autres choix : **tout le dessin**, ou
  une **fenêtre** désignée par deux coins à l'écran, ou les jeux de vues 3D existants.
- **Échelle** : ajustée à la page (la plus grande échelle normalisée qui tient) ou imposée
  (1:1 à 1:5000, ou échelle libre comme 1:30).
- **Format automatique** : à échelle imposée, la feuille prend le plus petit format qui contient la
  zone (A4, A3… A0, formats allongés) ; orientation automatique selon la zone. Si la zone ne tient
  pas sur le format choisi, un message prévient qu'elle est rognée.
- **Page entière** : la vue occupe toute la feuille dans le cadre, ou seulement la zone choisie,
  centrée. Dans l'éditeur, deux nouveaux boutons pour la vue sélectionnée : **Vue de l'écran**
  (reprend le cadrage de l'onglet Objet) et **Page entière**. « Ajouter une vue » propose aussi
  « Vue de l'écran ».
- **Onglets des présentations** en bas de l'écran : double-clic pour renommer, clic droit pour
  ouvrir, renommer, dupliquer, déplacer à gauche ou à droite, imprimer, exporter en PDF ou
  supprimer. Les présentations restent enregistrées dans le fichier `.xcad`.
- **Plans 2D dans les vues 3D** : lignes, cercles, arcs, polylignes, ellipses et splines
  apparaissent maintenant aussi dans les vues isométriques, façades et vues de l'écran d'une
  présentation (projetés dans la vue). Les textes et cotes restent réservés aux vues en plan.

---

## 1.13.0 — 8 décembre 2026

Xylform CAD 1.13.0 : l'aide répond à vos questions.

### Nouveautés

- **Aide par questions** : dans l'Aide (F1), tapez une question en français, par exemple
  « comment faire un trou », « exporter en STL » ou « la grille ne s'affiche pas » : la réponse
  s'affiche pendant la frappe, avec les commandes à lancer d'un clic et l'endroit où les trouver
  (menu, onglet du ruban). Les autres réponses proches restent à portée de clic. La recherche
  tolère les accents oubliés, les fautes de frappe et les synonymes (effacer ou supprimer,
  arrondir ou congé…). Elle fonctionne hors ligne, sans compte ni connexion.
- **Commande QUESTION** (`QUESTION`) : posez votre question depuis la ligne de commande, l'aide
  s'ouvre directement sur la réponse. Aussi dans le menu Aide › Poser une question.
- **Commande inconnue** : quand un mot tapé n'est pas une commande, la ligne de commande propose
  les commandes les plus proches (« arrondir » → RACCORDBORD, RACCORD…).

---

## 1.12.2 — 8 décembre 2026

Xylform CAD 1.12.2 : correctif de la vue 3D.

### Correction

- **Page blanche en 3D avec le style Photoréaliste** : la grille était masquée dans ce style, si bien
  qu'un dessin vide n'affichait qu'un fond clair uni. La grille reste maintenant affichée en
  Photoréaliste, avec une teinte lisible sur le fond d'ambiance ; elle n'apparaît toujours pas dans
  les images rendues (RAYONS, export d'image).

---

## 1.12.1 — 8 décembre 2026

Xylform CAD 1.12.1 : correctif de la vue 2D.

### Correction
- **Grille absente en 2D** : quand le style Rendu ou Photoréaliste avait été choisi dans l'espace 3D, il restait appliqué au plan 2D (éclairage, ombres et pas de grille). L'espace 2D dessine maintenant toujours à plat, avec sa grille ; le style choisi revient en passant en 3D.

---

## 1.12.0 — 8 décembre 2026

Xylform CAD 1.12.0 : bibliothèques de symboles métier (électricité, CVC) dans une palette classée par métier puis par type, avec variantes, favoris et pose libre. Visibles seulement avec le module métier actif.

### Bibliothèques
- **Palette Bibliothèques (`BIBLIO`)** : onglets ★ Favoris, Électricité, CVC (chauffage, ventilation, plomberie sanitaire, gaz), Commun ; symboles groupés par type, recherche sur tous les métiers, vignettes dessinées depuis le bloc d'origine (traits, textes, remplissages).
- **Ajouter une bibliothèque (`BIBLIOIMPORT`)** depuis un DWG ou un DXF de blocs : classement d'après le calque de pose puis le nom, copies d'export d'un même bloc fusionnées, débris et éléments d'exemple écartés, métier modifiable avant l'import. Gardée sur l'ordinateur ; réimporter la met à jour sans perdre les favoris.
- **Partager (`BIBLIOEXPORT`)** : fichier `.xlib`, relu par `BIBLIOIMPORT`.
- **Variantes** : les équipements déclinés (puissance, évacuation 3CE ou ventouse, alimentation, diamètre, angle, pose…) forment une seule entrée avec des listes ; la vignette suit la variante choisie.

### Pose
- **Symboles identiques au fichier** : le bloc d'origine est posé sous son nom, sur son calque (ou sur le calque choisi), aux unités du dessin.
- **Pose libre** avec les accrochages aux objets, plusieurs poses à la suite (Entrée pour terminer) ; options Rotation, HauteurZ, Échelle.
- **Hauteur Z** proposée selon l'équipement (prise 300 mm, interrupteur 1 100 mm, applique 2 000 mm, plafonnier 2 500 mm, chaudière 1 500 mm…), modifiable.
- **Tab = +90°** à chaque appui : pendant la pose, et sur les symboles sélectionnés (annulable).
- **Favoris** : symbole et réglages (variante, hauteur, échelle, rotation), renommables et rangés ; **derniers posés** repris en un clic.
- Les prises, points lumineux, interrupteurs et tableaux posés depuis une bibliothèque sont des appareils pour `CIRCUIT`, `CIRCUITS`, `METRES` et la section Métier des Propriétés.

---

## 1.11.1 — 7 décembre 2026

Xylform CAD 1.11.1 : correctif de la grille.

### Correction
- **La grille ne s'affichait plus** sur certains plans importés (DWG/DXF) dont des objets ne sont pas à Z = 0 : après un zoom étendu, la vue était centrée à l'altitude moyenne du dessin et la grille, restée dans le plan XY, était estompée ou coupée. Son fondu et les plans de découpe de la vue se calculent maintenant par rapport au plan de la grille.
- **Grille sur fond noir** : une couleur de grille trop proche du fond (grille noire sur fond noir…) est remplacée par la teinte automatique, et la teinte automatique est plus claire sur un fond noir.

---

## 1.11.0 — 7 décembre 2026

Xylform CAD 1.11.0 : module métier optionnel pour le génie climatique, la plomberie et l'électricité du bâtiment. Il s'active dans les Options ; désactivé, rien n'en est visible.

### Interrupteur du module
- **Options › Module métier** (case à cocher, désactivée par défaut) : cochée, l'onglet **Métier** du ruban, le menu **Métier**, ses commandes et la section **Métier** de la palette Propriétés apparaissent ; décochée, tout disparaît (ruban, menus, ligne de commande, autocomplétion, aide, liste des commandes pour l'IA). Les objets déjà dessinés restent dans le plan.
- Quand le module est actif, `MUR` dessine un mur métier ; la multiligne reste accessible par `MULTILIGNE`.

### Bâtiment
- **Murs (`MUR`)** : tracés par leur axe, épaisseur, hauteur, paroi extérieure / intérieure / sur local non chauffé, composition et coefficient U ; angles coupés en onglet automatiquement, contour fermé ; option Clore et annUler. Un mur déplacé, tourné ou copié reste juste (axe et épaisseur relus sur son contour).
- **Portes, fenêtres, portes-fenêtres (`PORTE`, `FENETRE`, `PORTEFENETRE`)** : clic sur le mur, symbole en plan dans l'épaisseur (vantail et débattement du côté cliqué pour une porte) ; largeur, hauteur, allège, Uw.
- **Compositions de parois (`PAROI`)** : couches de matériaux usuels (λ) et épaisseurs → R et U (résistances superficielles selon le sens du flux) ; compositions enregistrées et appliquées aux murs choisis.
- **Pièces (`LOCAL`, bouton Pièce)** : clic à l'intérieur d'un espace fermé par des murs ; nom, numéro, usage (séjour, chambre, cuisine, salle de bains…), consigne, hauteur, zone, plancher bas et plafond (type et U), renouvellement d'air ou débit ; étiquette avec l'aire et la consigne. Un clic dans une pièce existante la modifie.

### Thermique
- **Climat du projet (`CLIMAT`)** : département et altitude → température extérieure de base (valeurs usuelles par département et correction d'altitude par zone, à vérifier sur la carte officielle), ou température imposée ; ponts thermiques ΔU, relance, récupération de chaleur double flux.
- **Déperditions (`DEPERDITIONS`, NF EN 12831)** pièce par pièce : transmission par les murs, baies, planchers et plafonds (facteurs b vers les locaux non chauffés, flux vers les pièces voisines à une autre consigne), renouvellement d'air, relance ; total et W/m², étiquettes des pièces complétées, tableau dans le dessin, détail paroi par paroi, CSV.

### Plomberie et chauffage
- **Tuyaux (`TUYAU`)** en 3D par réseau (eau froide, ECS, bouclage, chauffage aller et retour, eaux usées, eaux vannes, eaux pluviales, gaz), avec calque et couleur par réseau ; séries de diamètres cuivre, PER, multicouche, PVC, acier ; hauteur d'axe, montées et descentes verticales ; **pente automatique** des évacuations (1 % par défaut) ; partir d'un tuyau existant reprend son réseau, son diamètre et son altitude.
- **Pente (`PENTE`)** : altitudes recalculées depuis le début du tuyau, option Inverser.
- **Raccords (`RACCORDS`)** trouvés automatiquement : coudes (angle normalisé), tés et tés réduits, réductions, manchons, croix ; liste et repérage sur le plan.

### Électricité
- **Appareils (`APPAREIL`)** : prise 16 A, prise spécialisée 20 A, sortie cuisson 32 A, point lumineux, interrupteur, va-et-vient, tableau, radiateur, chauffe-eau, VMC, RJ45, TV ; symbole en plan, circuit, puissance, usage, rotation ; étiquette du circuit.
- **Circuits (`CIRCUIT`)** : affectation des appareils choisis, ou répartition automatique (spécialisés seuls, éclairage par 8 points, prises par 12, cuisine à part, chauffage par 3 500 W).
- **Contrôle NF C 15-100 (`CIRCUITS`)** : section et calibre par type de circuit, nombre de points, mélange interdit, différentiels 30 mA type A (nombre selon la surface, 8 circuits au plus), longueur estimée et chute de tension, équipement minimal des pièces ; tableau ou CSV.
- **Schéma unifilaire (`UNIFILAIRE`)** dessiné d'après les circuits.
- **Chemins de câbles (`CHEMINCABLE`)** par leur axe : largeur, hauteur d'aile, hauteur de pose.

### Maquette et métrés
- **Maquette 3D (`MAQUETTE3D`)** : murs extrudés avec leurs ouvertures soustraites (classe IFC Mur), tuyaux en tubes de la couleur du réseau, chemins de câbles en U, sur le calque Métier-3D ; relancer la commande les régénère.
- **Métré (`METRES`)** : murs (longueurs, surfaces nettes), menuiseries, surfaces des pièces, longueurs de tuyaux par réseau et diamètre, raccords, chemins de câbles, appareils ; tableau ou CSV.
- **Propriétés métier** : section Métier de la palette Propriétés et commande `PROPMETIER` (épaisseur et U d'un mur, consigne d'une pièce, diamètre et pente d'un tuyau, circuit d'un appareil…), géométrie redessinée au besoin.

### Grands plans 2D plus fluides
- **Hachures pleines dessinées par lots** (une couleur = un seul tracé) au lieu d'un objet chacune : sur un plan d'électricité de 314 000 objets dont 22 000 remplissages, 76 tracés par image au lieu de 44 600 ; zoom, panoramique et survol fluides, rendu identique.
- Survol, clic et fenêtre de sélection en vue de dessus : seuls les objets proches sont examinés (index spatial plus rapide, recherche des calques par nom immédiate).
- Ouverture des DXF/DWG : lecture du texte DXF environ 40 % plus rapide ; miniature des fichiers récents prise sans encoder toute la vue.
- Déplacer puis annuler une grosse sélection (74 000 objets) : environ deux fois plus rapide.

---

## 1.10.0 — 7 décembre 2026

Xylform CAD 1.10.0 : plans 2D bien plus fluides et grille toujours visible, rendu par lancer de rayons lancé à la demande, peintures du mat au laqué, apparence personnalisable, palette de symboles personnelle, formats de papier jusqu'au rouleau de 1200 mm, et texte 3D « flip », enregistrement DWG, texte multiligne, attributs de blocs, gabarits et cartouche à champs, SCU nommés, édition des faces de solides, styles de tracé, outils 2D (polylignes, longueurs, murs, contours, nuages), groupes nommés et cycle de sélection, tableaux, tolérances géométriques, échelles d’annotation, coupure et espacement des cotes, contraintes d’assemblage, polyligne 3D, maillages de subdivision, surfaces de raccord et réparation, caméras et animation sur chemin, import IGES et OBJ, export OBJ et glTF, paquet de transmission et comparaison de dessins.

### Plans 2D plus légers et plus rapides
- **Textes dessinés par lots** : les textes et les cotes d'un plan ne créent plus une image et un objet chacun ; un plan de plusieurs milliers de textes s'ouvre et se déplace sans à-coups, avec beaucoup moins de mémoire graphique.
- **Mise à jour partielle** : modifier, déplacer ou effacer un objet ne reconstruit plus tout le dessin, seulement le paquet d'objets concerné (environ 5 fois plus rapide sur un plan de 70 000 objets).
- **Survol et accrochage instantanés** en vue de dessus : les objets proches du curseur sont trouvés par un index spatial au lieu de parcourir tout le plan (environ 20 fois plus rapide sur un gros plan).
- **Plans géoréférencés** (coordonnées de plusieurs millions, Lambert, plans de géomètre) : traits, textes et poignées restent nets et justes à tous les zooms, au lieu de trembler ou de se déformer.

### Grille
- **Grille invisible corrigée** : sur les plans éloignés de l'origine, la grille disparaissait ou n'occupait qu'une partie de la vue (fond noir, GRILLE activée, F7 sans effet). Elle est maintenant calculée près du dessin et reste visible quel que soit le pas (1, 100…).
- Lignes plus contrastées sur les fonds très sombres ; couleur et intensité réglables (voir Apparence).

### Rendu
- **Lancer de rayons (`RAYONS`)** : rien n'est calculé à l'ouverture de la fenêtre ni quand on change un réglage. Le bouton **Lancer le calcul** démarre l'image, **Arrêter** la termine (l'image reste et peut être enregistrée) ; un seul calcul à la fois, le bouton est grisé tant que le précédent tourne. Les réglages modifiés après un calcul sont signalés.
- Plus d'« Échec : Aucun solide visible à rendre » à l'ouverture : le message n'apparaît qu'en lançant un calcul sans solide visible ; les solides affichés dans un style sans matière (Technique, Ombré) sont aussi rendus.
- **Peintures** dans les matériaux (Propriétés › Matériau, `MATERIAU`) : mate, velours, satinée, semi-brillante, brillante, laque (effet miroir), métallisée vernie, thermolaquage et résine époxy de sol. Elles prennent la couleur de l'objet.

### Export IFC
- **Barre d'avancement** pendant `EXPORTIFC` : pourcentage et étape en cours (préparation, facettes des solides 1 à 8 sur 327…, classement, écriture), avec bouton **Annuler**. Un gros bâtiment ne semble plus bloqué sur « Export IFC… ».

### Personnalisation (`PERSONNALISER`)
- Nouvel onglet **Apparence** : couleur de fond en 2D et en 3D (anthracite, noir, bleu nuit, gris, blanc ou au choix), couleur et intensité de la grille, couleur et taille du réticule, taille de la cible de sélection, couleur des objets sélectionnés, couleur d'accent de l'interface, barre de menus, onglets des dessins et thème clair. « Rétablir les couleurs » revient aux réglages d'origine.
- Nouvel onglet **Menu** : un menu sur mesure dans la barre de menus (avant Aide), avec vos commandes, y compris suivies de leurs réponses (« CERCLE 2P », « VUE Dessus »).

### Bibliothèque personnelle de symboles
- **Palette Symboles** (`SYMBOLES`, onglet Insertion, menu Insertion) : vos blocs et symboles rangés en **groupes** repliables, avec vignettes ; un clic pose le symbole autant de fois que voulu (Échelle et Rotation au clavier), Entrée pour terminer.
- **Ajouter ses propres symboles** : « + » dans un groupe (ou `AJOUTSYMBOLE`) prend des objets du dessin avec leur point de base ; un bloc du dessin peut aussi être ajouté. Renommer, déplacer vers un autre groupe, retirer ; créer, renommer, réordonner et retirer des groupes ; recherche par nom.
- **Partage** : Exporter / Importer toute la bibliothèque dans un fichier `.json`. Quelques symboles d'exemple sont fournis (nord, repère de coupe, niveau, prise, interrupteur, point lumineux, lavabo, WC, porte).

### Présentations
- **Formats A5 à A0**, **formats allongés** normalisés (A4×3 à A0×3) et **rouleau de 1200 mm** pour traceur A0 (longueurs 1,5 à 5 m), dans `MISEENPAGE`, l'éditeur de présentation et la mise en plan. Le cartouche indique le format.

### Texte 3D « flip »
- **`TEXTEFLIP`** (onglet Solides, menu Dessin) : un seul volume qui lit un mot **vu de face** et un autre mot **vu de côté**, à 90°, sur un socle, prêt à imprimer. Police au choix : polices intégrées, **n'importe quelle police installée sur l'ordinateur** (version bureau) ou un fichier `.ttf` / `.otf`. Hauteur des lettres, écart et épaisseur du socle réglables.

### Enregistrement DWG et DXF 2000
- **Enregistrer une copie au format DWG** (`ENREGDWG`, menu Fichier, onglet Sortie › Exporter › DWG) : DWG 2000, ouvert par les logiciels de CAO courants. Calques (couleur, type et épaisseur de ligne, gelé, verrouillé, éteint), blocs et leurs insertions, polylignes à arcs, textes sur une ou plusieurs lignes, ellipses, splines exactes, hachures (motifs et pleines), **vraies cotes** (alignées, linéaires, rayon, diamètre, angulaires, ordonnées), solides en maillages. Le dessin reste enregistré en `.xcad` ; seule la sélection est écrite si des objets sont sélectionnés.
- **Export DXF 2000** (`EXPORTDXF`) avec le même contenu (l'ancien DXF R12 reste disponible : `EXPORTDXFR12`).
- À l'ouverture d'un DXF ou DWG, les **accents** des noms de calques et de blocs sont lus correctement, et les splines enregistrées par Xylform CAD redeviennent des splines modifiables.

### Texte multiligne
- **`TEXTEM`** (alias `MT`, onglet Début › Annotation, onglet Annoter, menu Dessin) : on trace le cadre, puis un **éditeur** s'ouvre : plusieurs paragraphes, **retour à la ligne automatique** à la largeur du cadre, **gras**, *italique*, souligné, point d'accroche (9 positions), hauteur, interligne, largeur des caractères, rotation, symboles (Ø, °, ±, ², ³…) et **masque de fond** (le texte cache les traits derrière lui). Ctrl+Entrée valide.
- **Double-clic sur un texte** (ou `MODIFTEXTE`, `ED`) : le même éditeur pour le modifier. La palette Propriétés règle aussi la largeur du cadre, l'interligne, le gras, l'italique, le souligné et le masque.
- Les MTEXT des DWG/DXF gardent leur cadre (le texte se recoupe si on change sa largeur) ainsi que le gras, l'italique et le souligné ; à l'enregistrement DWG/DXF, ils redeviennent des MTEXT.

### Attributs de blocs et extraction
- **`DEFATT`** (onglet Insertion › Attributs, menu Insertion) : un texte variable dans un bloc (référence, puissance, pièce, fabricant…) avec sa question, sa valeur par défaut, invisible ou à valeur fixe. Il entre dans le bloc avec `BLOC` ou `MODIFBLOC`.
- À chaque **insertion** (`INSERER`, palette Symboles), les valeurs sont demandées à la ligne de commande (Entrée garde la valeur proposée) ; chaque copie affiche les siennes.
- **Modifier les valeurs** : double-clic sur la copie, `MODIFATT`, ou directement dans la palette Propriétés.
- **`EXTRATTRIB`** : comptage des blocs (résumé à la ligne de commande) et **tableau CSV** pour le tableur, soit une ligne par jeu de valeurs identiques avec le nombre de copies, soit une ligne par copie avec sa position ; sur la sélection ou tout le dessin.
- Enregistrement DWG/DXF : vrais attributs (ATTDEF dans le bloc, ATTRIB sur chaque copie).

### Gabarits, cartouche à champs et propriétés du dessin
- **`PROPSDESSIN`** (menu Fichier, onglet Sortie › Présentations) : titre, sous-titre, projet, client, adresse, société, dessiné par, vérifié par, n° de plan, indice, phase, commentaires, et vos propres champs. Enregistrées avec le dessin.
- **Champs** : `%<TITRE>%`, `%<INDICE>%`, `%<FICHIER>%`, `%<DATE>%`… dans n’importe quel texte ou valeur d’attribut, remplacés à l’affichage, à l’impression et à l’export DWG/DXF. Commande **`CHAMP`** et liste « Champ… » dans l’éditeur de texte.
- **`CARTOUCHE`** : cartouche à champs prêt à l’emploi pour les présentations (standard 180 × 40 mm ou réduit 120 × 25 mm), qui se remplit seul avec les propriétés du dessin, l’échelle, le format et le n° de feuille. C’est un bloc du dessin : `MODIFBLOC` pour ajouter un logo ou changer les cases. N’importe quel bloc peut servir de cartouche (point de base = coin bas droit du cadre). Chaque feuille peut avoir ses propres valeurs (« Valeurs du cartouche… » dans l’éditeur de présentation). Les vues sont remontées pour ne pas chevaucher le cartouche.
- **Gabarits** : `ENREGGABARIT` enregistre le dessin actif comme gabarit (calques, styles de cote, variables, blocs, cartouche, présentations, propriétés ; les objets en option). `GABARITS` : nouveau dessin depuis un gabarit, gabarit par défaut de `NOUVEAU`, import et export en fichier `.xtpl`. Deux gabarits fournis : « Plan de bâtiment A3 » et « Dessin de pièce A4 ».

### SCU : systèmes de coordonnées utilisateur
- **`SCU`** (onglet Vue › Coordonnées, menu Outils › SCU) : nouveau repère par origine, 3 points, face plane d’un solide, objet (ligne, polyligne, cercle, arc, texte, bloc), vue, rotation autour de X, Y ou Z, axe Z ; Précédent ; Général.
- Dans un SCU, les **coordonnées tapées** (`10,20`, `@30<45`) y sont exprimées ; `*` devant revient au repère du dessin. La **grille**, le curseur, l’**ortho**, le **polaire**, le rectangle et les polylignes suivent le plan du SCU : dessiner sur une façade ou un toit devient direct.
- **SCU nommés** : `SCU › Nommé` ou **`GESTSCU`** (enregistrer, rendre courant, renommer, supprimer), gardés dans le dessin avec le SCU courant.
- **`PLAN`** : vue de face du plan XY du SCU. Barre d’état : coordonnées dans le SCU et témoin « SCU » (clic : SCU général). `ID` donne les deux jeux de coordonnées.
- Cercles, arcs et textes restent pour l’instant parallèles au sol : dans un SCU incliné, utilisez les polylignes.

### Édition des faces de solides
- **`SUPPRFACE`** : supprime un congé, un chanfrein, un trou, une poche ou un bossage ; les faces voisines se prolongent et referment le solide.
- **`DEPLACERFACE`** : un trou, une poche ou un bossage change de place ; une face plane (côté d’une boîte, dessus d’un bossage) avance le long de sa normale. **`ROTATIONFACE`** : les tourne autour d’un axe.
- **`DECALERFACE`** : décale des faces planes (plusieurs à la fois, les coins se remplissent).
- **`DEPOUILLE`** : incline des faces d’un angle par rapport à la direction de démoulage, autour d’un plan neutre.
- **`COPIERFACE`** : copie des faces en surface. **`EDITSOLIDE`** regroupe ces commandes ; onglet Solides › Faces, menu Modifier › Faces de solides.
- Clic sur les faces d’un même solide (re-clic pour retirer), Entrée pour valider. Chaque édition entre dans l’historique du corps (distance et angles modifiables dans le Navigateur).

### Styles de tracé et impression
- **`STYLESTRACE`** : trois styles fournis (noir et blanc, couleurs, niveaux de gris) et vos propres styles, enregistrés avec le dessin : mode de couleur, facteur d’épaisseur, tramage général, et par calque « ne pas imprimer », noir, tramé 50 % ou 30 % (existant, fonds), épais, fin, rouge.
- Chaque présentation choisit son style (éditeur de présentation › Style de tracé) ; l’export PDF le propose aussi.
- Palette Calques : colonne **Impr.** pour un calque visible à l’écran mais jamais imprimé (aussi écrit et relu dans les DXF/DWG).
- Correction : les copies de blocs et les fonds de plan DXF/DWG sont maintenant imprimés dans les présentations et le PDF (estompage compris).

### Outils 2D
- **`EDITPOLY`** : ouvrir ou fermer une polyligne, joindre les lignes et arcs qui la prolongent, lisser en spline, délisser, inverser le sens, ajouter, supprimer ou déplacer un sommet ; une ligne ou un arc désigné devient une polyligne.
- **`MODIFLONG`** : allonge ou raccourcit lignes, arcs et polylignes ouvertes de tant, en pourcentage, à une longueur totale ou à la souris, du côté cliqué.
- **`ALIGNER`** : amène un point sur un autre puis une direction sur une autre, avec mise à l’échelle en option.
- **`MESURER`** : points ou copies d’un bloc (alignés sur la courbe ou non) tous les *n* mm le long d’un objet. La mesure de distance entre deux points reste `DIST` (alias `DI`, `DISTANCE`).
- **`CONTOUR`** : un clic dans une zone fermée crée sa polyligne (îlots compris) : surface d’une pièce, zone à hachurer, profil à extruder. **`REGION`** transforme des contours fermés en surfaces planes (aire, booléens, extrusion).
- **`MULTILIGNE`** (alias `MUR`) : murs, cloisons et gaines en deux traits parallèles, épaisseur, calage haut, centre ou bas, extrémités fermées.
- **`NUAGE`** : nuage de révision par rectangle, polygone ou objet existant, longueur d’arc et style calligraphie réglables.

### Groupes et sélection
- **`GROUPE`** : groupes nommés (avec description) ; un clic sur un membre sélectionne tout le groupe. Ajouter, retirer, renommer, rendre non sélectionnable, liste. **`DEGROUPER`** supprime le groupe. **`SELGROUPE`** ou **Ctrl+Maj+A** désactive provisoirement la sélection par groupe. Enregistrés dans le `.xcad`.
- **Cycle de sélection** : quand des objets se superposent, cliquer à nouveau au même endroit passe à l’objet suivant (le numéro s’affiche, ex. 2/3).

### Tableaux
- **`TABLEAU`** : tableau vide (lignes × colonnes), importé d’un fichier CSV de tableur, ou nomenclature des blocs et de leurs attributs avec total. Titre, en-tête en gras, nombres alignés à droite.
- Formules de colonne : `=SOMME`, `=NB`, `=MOYENNE` calculent les nombres au-dessus.
- **`MODIFTABLEAU`** : cliquez une cellule pour la modifier ; ajout et suppression de lignes et colonnes, largeurs, ajustement au texte, titre, export CSV. Le tableau reste un groupe : il se déplace d’un clic et s’imprime comme le reste.

### Dessin technique
- **`TOLGEO`** : cadre de tolérance géométrique (14 caractéristiques : planéité, perpendicularité, localisation, coaxialité, battement…), zone Ø, maximum ou minimum de matière, références A, B, C. Symboles dessinés en traits : identiques à l’écran, en PDF et en DXF/DWG.
- **`MARQUECENTRE`** : croix de centre et axes dépassants sur les cercles et arcs choisis ; **`AXE`** : axe de symétrie entre deux lignes. Les deux vont sur le calque « Axes », maintenant en trait mixte dans les nouveaux dessins.

### Échelles d’annotation
- **`ECHELLEANNOT`** (1:50, 1:100, 2:1…) : les textes et cotes **annotatifs** gardent la même taille sur le papier ; changer d’échelle les met à la bonne taille en une fois (annulable).
- Dans les présentations, chaque fenêtre affiche les annotations à sa propre échelle : un même plan imprimé au 1:50 et au 1:100 garde des textes lisibles.
- **`ANNOTATIF`** : rend des textes et cotes annotatifs ou non ; option Nouveaux pour que tous les textes et cotes créés le soient (la hauteur saisie est alors la hauteur sur le papier).

### Cotes
- **`COUPURECOTE`** : interrompt les lignes de cote et d’attache là où elles croisent d’autres objets (automatique, point par point, ou retrait des coupures).
- **`ESPACECOTE`** : espace régulièrement des cotes parallèles depuis une cote de base, ou les aligne (espacement 0).

### Assemblages
- **`CONTRAINTE3D`** : place une pièce contre une autre en désignant leurs faces : **Plaquer** (faces l’une contre l’autre, jeu réglable), **Aligner** (même plan), **Axe** (deux cylindres coaxiaux), **Insérer** (vis dans un trou : axe + appui sous tête). La première pièce désignée bouge, avec son groupe. Après une insertion, une liaison pivot peut être créée sur l’axe.
- Les axes et rayons des trous, alésages et tiges sont reconnus directement sur les faces cylindriques ; un avertissement signale une tige plus grosse que son logement.

### Modélisation 3D
- **`POLY3D`** : polyligne 3D, segments entre des points quelconques de l’espace (tuyauteries, chemins de balayage, trajectoires de caméra).
- **`LISSERMAILLAGE`** : maillage de subdivision ; arrondit un solide ou un corps maillé en 1 à 4 niveaux (formes organiques, poignées), résultat en corps maillé léger ou en solide.
- **`SURFRACCORD`** : surface lisse entre deux arêtes de solides ou deux courbes.
- **`SURFREPARER`** : coud des surfaces voisines (tolérance réglable), corrige les défauts et ferme en solide quand plus aucun bord n’est ouvert ; sinon indique le nombre d’arêtes libres.

### Caméras et vidéo
- **`CAMERA`** : position de l’œil (hauteur réglable) et point visé, enregistrés comme scène en perspective (rappel par `VUESNOMMEES`, enchaînement par `PRESENTATION`).
- **`ANIMCHEMIN`** : la caméra suit un chemin (ligne, polyligne, polyligne 3D, spline, arc, cercle) en regardant devant elle ou vers un point fixe ; aperçu, vidéo WebM ou GIF animé.

### Fichiers
- **IGES** (`.igs`, `.iges`) : ouverture et import ; les faces séparées sont recousues et refermées en solide quand c’est possible.
- **OBJ** : ouverture et import (un corps par objet ou groupe, unités demandées comme pour le STL) ; **`EXPORTOBJ`** écrit les volumes avec leurs couleurs.
- **`EXPORTGLTF`** : volumes en glTF binaire (`.glb`) avec couleurs, en mètres : visionneuses web, réalité augmentée, moteurs 3D.
- **`PAQUET`** : paquet de transmission ZIP avec le dessin `.xcad`, une copie DXF, le PDF des présentations, les images d’origine des fonds de plan et un rapport `LISEZMOI.txt` (objets, calques, fonds, propriétés).
- **`COMPARER`** : compare le dessin à une autre version (`.xcad`, `.dxf`, `.dwg`) ; les objets ajoutés ou modifiés sont sélectionnés, les objets retirés recopiés en rouge sur le calque « COMPARER-Retirés » (Ctrl+Z les enlève).

## 1.9.1 — 30 novembre 2026

Xylform CAD 1.9.1 : présentations à imprimer (feuille, cartouche, plusieurs vues à l'échelle, PDF), mise en plan rapide et fiable des gros modèles 3D, ordre de tracé complet, aperçu des calques au survol, dessins récents avec miniatures, geler et verrouiller depuis les Propriétés.

### Présentations (mises en page d'impression)
- **Nouvelle présentation** (`MISEENPAGE`, onglet Sortie, menu Fichier, ou bouton à droite des onglets « Objet » dans la barre d'état) : une feuille **A4 à A0**, paysage ou portrait, avec **cadre et cartouche** (titre, projet ou client, dessiné par, date, échelles, format, numéro de feuille).
- **Plusieurs vues sur la même feuille**, chacune à **sa propre échelle** (1:1 à 1:5000, ou libre) : **plan** (vue de dessus du dessin 2D, avec ou sans les solides vus de dessus), **façades et côtés** (face, arrière, gauche, droite, dessus, dessous) avec lignes cachées en tirets, et **vue isométrique**. Modèles prêts à l'emploi : plan seul, plan + isométrique, trois vues + isométrique, quatre façades ; les façades d'une même feuille partagent la même échelle.
- **Éditeur de mise en page** : la feuille s'affiche en grand, chaque vue se déplace et se redimensionne à la souris ; mode **Cadrer** (ou double-clic sur une vue) pour faire glisser le dessin dans la vue et changer d'échelle à la molette ; **Ajouter une vue** en traçant un rectangle sur la feuille ; **Cadrer tout le dessin** ; titre et échelle sous chaque vue ; cadre de vue imprimé ou non ; **calques gelés dans une seule vue** (meubles masqués sur un plan, cotes masquées sur une façade…). Changer de format ou d'orientation garde la disposition.
- **Impression** (boîte d'impression du système, à l'échelle 100 %) et **PDF vectoriel** d'une présentation ou de **toutes en un seul PDF** (une page chacune), en noir et blanc ou aux couleurs des calques. Aussi par `IMPRIMERPRES` et dans `EXPORTPDF`.
- Les présentations s'enregistrent dans le fichier `.xcad` et apparaissent en onglets dans la barre d'état ; Ctrl+Z annule leurs modifications.

### Mise en plan des gros modèles 3D
- **Plus d'« Erreur interne du noyau (24) »** sur un plan de maison ou un gros assemblage : au-delà d'environ 40 solides ou 60 000 triangles, la projection se fait sur les maillages d'affichage (**projection rapide**), et si la projection exacte échoue sur un modèle plus petit, la projection rapide prend le relais automatiquement.
- **Beaucoup plus rapide** : maison de 126 volumes (100 000 triangles), quatre vues avec lignes cachées en 3 secondes. Les axes ne sont plus recalculés en refaisant toute la projection quand l'échelle change.
- **Barre d'avancement** au centre de l'écran et **dans la barre d'état**, à côté de « Noyau 3D », avec un bouton **Annuler** (Échap aussi) ; la vue en cours est indiquée (« vue de face 1/4… »).
- Choix de la méthode dans la fenêtre de mise en plan : **Automatique**, **Exacte** (arcs vrais, axes des perçages) ou **Rapide**. Les corps maillés (STL, 3MF, volumes lus dans les DWG) peuvent maintenant être mis en plan.
- Échelles **1:200, 1:500 et 1:1000** ajoutées pour les bâtiments.

### Ordre de tracé
- Clic droit sur la sélection › **Ordre de tracé** : **Premier plan**, **Avancer**, **Reculer**, **Arrière-plan** (aussi menu Format, palette Propriétés et commande `ORDRETRACE`). Avancer et Reculer font passer l'objet juste devant ou derrière l'objet qu'il chevauche.
- Un remplissage mis au premier plan **couvre** les traits qui sont dessous ; à ordre égal, les remplissages restent derrière les traits et les textes devant.
- L'ordre est **enregistré dans le fichier** et respecté à l'écran, à l'**impression**, dans les **PDF** et les présentations.

### Calques
- **Bulle d'aperçu au survol d'un calque** (Gestionnaire des calques et liste des calques du ruban) : nom, couleur, échantillon du type de ligne, épaisseur, nombre d'objets et état (gelé, verrouillé, désactivé). Pendant le survol, **les objets du calque sont mis en évidence** dans la vue.

### Propriétés : geler et verrouiller
- Dans la palette **Propriétés**, pour la sélection : **Geler** ou **Verrouiller le calque** des objets, ou seulement **les objets eux-mêmes** (un objet verrouillé reste visible et accrochable mais ne peut plus être sélectionné ni modifié). Boutons d'**ordre de tracé** juste en dessous.
- Sans sélection, la palette indique les objets gelés ou verrouillés et les calques gelés ou verrouillés, avec **Libérer tout**, **Déverrouiller tout** et **Tout libérer** pour revenir en un clic.

### Page de garde
- **Récents à gauche** des boutons Ouvrir et Nouveau : les **10 derniers plans** ouverts ou enregistrés avec **miniature**, nom, dossier et date.
- Un plan **déplacé ou supprimé** est signalé « Introuvable » (version bureau) ; chaque ligne se retire d'un clic et **Vider la liste** efface tout l'historique (les fichiers ne sont pas touchés).

## 1.9.0 — 29 novembre 2026

Xylform CAD 1.9.0 : les plans DWG et DXF venus d'autres logiciels s'ouvrent en entier (volumes 3D compris), un clic sur un objet montre ses propriétés, échelle des cotes, esquisse sur les faces inclinées, et toutes les fonctions d'impression 3D et de mécanique qui étaient en attente.

### Ouverture des plans DWG et DXF
- **Volumes 3D des DWG 2013 et plus récents** : les solides, régions et surfaces de ces fichiers étaient jusqu'ici ignorés (une grande partie d'une maquette pouvait manquer). Leur géométrie est maintenant lue directement dans le fichier : murs, dalles, toitures, menuiseries arrivent comme corps 3D, avec leur calque et leur couleur, aussi quand ils sont dans des blocs. Faces planes avec leurs ouvertures, cylindres et arcs sont restitués ; un volume fermé reste un volume (export STL, mesure, booléens).
- **Objets dessinés « vus de dessous »** (cercles, arcs, polylignes, textes en miroir) : remis à leur vraie place au lieu d'apparaître symétriques.
- **Réseaux de blocs** (insertion multiple en lignes et colonnes) et **blocs à échelle différente en X et en Y** : tous les exemplaires sont dessinés, les arcs et cercles déformés deviennent des courbes justes.
- **Cotes sans dessin associé** : refaites à partir de leurs points (linéaires, alignées, rayons, diamètres) ; cotes d'arc et de grand rayon reconnues.
- **Multilignes**, **lignes de repère**, **droites et demi-droites de construction** lues ; objets invisibles et définitions d'attributs ignorés comme il se doit.
- Dessin placé seulement dans une **présentation** (espace papier) : il est repris au lieu d'ouvrir un dessin vide.

### Sélection, propriétés et matériaux
- **Un clic sur un objet affiche ses Propriétés** (palette ou fenêtre libre), sans double-clic. Réglable dans **Options**.
- **Échelle de la cote** dans les Propriétés et dans les styles de cote : 1:1, 1:2, 1:5, 1:10, 1:20, 1:50, 1:100, 1:200, 1:500, 2:1, 5:1 ou valeur libre. Une cote tracée sur un plan à l'échelle affiche la mesure réelle (tolérances comprises) ; facteur de mesure réglable à part.
- **Matériaux** : liste classée par familles (métaux, plastiques, autres) dans les Propriétés d'un solide, et ligne **Matière réaliste** pour choisir dans la bibliothèque (`MATIERES`) ou retirer l'image plaquée en un clic.

### Modélisation et navigation
- **Esquisse sur une face inclinée ou verticale** (`ESQUISSE`) : la vue se met face à la face choisie (pente de toit, côté d'une pièce…), on y dessine un rectangle, un cercle, un polygone ou un contour libre, puis on le tire (bossage) ou on le creuse (poche) à la distance voulue ; Entrée garde le contour dessiné.
- **Orbite autour de l'objet visé** : en orbite (Maj + molette enfoncée, ou mode Orbite), la rotation se fait autour de l'objet sous le curseur plutôt qu'autour d'un point lointain.

### Impression 3D et mécanique
- **Écrou captif** dans l'assistant de perçage (`PERCAGE` › Écrou) : trou de passage et logement hexagonal avec jeu d'impression, de M2 à M20.
- **Estimation d'impression** (`ESTIMATION`) : temps, masse, longueur et coût du filament (PLA, PETG, ABS, ASA, TPU, nylon, résine) selon remplissage, parois et débit.
- **Découpe pour le plateau** (`DECOUPEPLATEAU`) : une pièce plus grande que le plateau est coupée en morceaux qui tiennent, avec trous et goupilles d'assemblage.
- **Ajustements normalisés** (`AJUSTEMENT`, et `PERCAGE` › Ajustement) : H7/g6, H7/h6, H7/k6, H7/p6, H8/f7… de 1 à 500 mm, avec les cotes limites, le jeu ou le serrage.
- **Nouvelles pièces** dans la bibliothèque : **engrenage droit** (avec sa roue menée à l'entraxe), **crémaillère**, **ressort de compression** à extrémités meulées, **boîtier encliquetable** avec couvercle, **tiges filetées gaz et pouces** (G, UNC, UNF), et en plomberie PVC **manchon**, **réduction**, **bouchon** et **collier**.

### Scripts de commandes
- **Variables, calculs et boucles** : `SOIT x = 20`, `{x*2}` dans une ligne, `POUR i DE 1 A 5 … FIN`, `REPETER 4 … FIN`, `SI … SINON … FIN`, fonctions mathématiques (sin, cos, racine, arrondi…). Une plaque percée de 12 trous s'écrit en 8 lignes (exemple dans la consigne pour l'IA).

### Rendu
- **Textures nettes de loin** : filtrage maximal des images plaquées et du relief, les briques et carrelages vus en biais ne forment plus de moirage.
- **Éclairage du style Réaliste** moins plat : lumière principale plus marquée, volumes mieux lisibles ; ombres plus fines en Photoréaliste.

## 1.8.0 — 29 novembre 2026

Xylform CAD 1.8.0 : barre de menus classique, calque courant toujours visible, propriétés des cotes au clic droit, rendu photoréaliste plus propre et plus réaliste, ouverture rapide des grands dessins avec barre d'avancement, contrôle complet du code.

- **Barre de menus** au-dessus du ruban : **Fichier, Édition, Vue, Insertion, Format, Outils, Dessin, Cotation, Modifier, Fenêtre, Aide**. Toutes les commandes s'y retrouvent par thème, avec leurs raccourcis clavier ; le menu Fenêtre liste les dessins ouverts. Elle se masque ou s'affiche dans **Vue › Interface › Barre de menus**.
- **Calque courant toujours visible** à droite des onglets du ruban, quel que soit l'onglet ouvert : avec des objets sélectionnés, la même liste affiche **le calque des objets sélectionnés** (« \*VARIE\* » s'ils sont sur plusieurs calques) et choisir un autre calque les y déplace. Le calque courant est coché dans la liste ; **Rendre « … » courant** reprend le calque de la sélection comme calque courant. Activer, geler ou verrouiller un calque directement depuis la liste.
- **Clic droit sur une cote** : la cote est sélectionnée et le menu propose **Propriétés de la cote…** (style, tolérance et écarts, texte remplacé, hauteur du texte, axe des cotes ordonnées), le choix direct du **style de cote** et de la **tolérance**, **Modifier le texte…** et **Valeur mesurée seule**. Aussi par la commande **`PROPCOTE`** et le menu Cotation.
- **Taille d'affichage des cotes** : un facteur (×) agrandit ou réduit ensemble le texte et les flèches d'une cote, réglable dans **Propriétés de la cote…** (clic droit), dans la palette Propriétés, et pour toutes les cotes d'un style dans **Gérer les styles…** (une cote garde son propre réglage s'il en a un). Repris par l'impression, le PDF, le SVG et la décomposition.

- **Rendu lancer de rayons (`RAYONS`) nettement plus propre et plus réaliste** :
  - **Débruitage intelligent** : le grain est lissé à l'aide d'une image de guidage (normales, profondeur et couleur propre des matières) tracée sans bruit à la caméra du rendu. Arêtes, coins, ombres nettes et dessin des textures (bois, briques, carrelage, pelouse) restent nets ; les points trop brillants isolés (« lucioles ») disparaissent. Une image propre s'obtient en quelques dizaines de passes au lieu de plusieurs centaines ; le lissage s'efface de lui-même quand l'image converge.
  - **Ciel physique accordé au soleil** : en extérieur (ambiance Extérieur de `LUMIERES`, ou fond **Ciel physique** dans la fenêtre du rendu), le ciel est calculé pour la position réelle du soleil de la scène (bleu en hauteur, clair vers l'horizon, plus chaud côté soleil) ; il éclaire la maquette et se voit à travers les vitrages.
  - **Tonalité** au choix : **Photo** (contrastée, par défaut), **Douce** (garde le détail des ciels et des contre-jours), **Neutre** (couleurs exactes des matières). Tonalité et exposition s'appliquent tout de suite, sans relancer le calcul.
  - **Profondeur de champ** (f/1,4 à f/11) : flou d'objectif à l'échelle réelle du dessin, mise au point sur le centre de la vue.
  - **Verre d'épaisseur réelle** : l'épaisseur de chaque vitrage est mesurée sur la pièce, quelle que soit son orientation ; une vitre reste claire, un bloc de verre épais se teinte.
  - Matières : reflet physique des peintures, plastiques, bois et pierres ; métaux polis sans reflets parasites.
- **Ouverture des grands dessins jusqu'à 4 fois plus rapide** (maison 3D, assemblage) : le `.xcad` garde une copie du maillage d'affichage de chaque solide, les solides sont relus par paquets et ne sont plus recontrôlés à l'ouverture (ils l'ont été à leur création). Mesuré jusqu'à l'affichage : maison de 300 solides 7,9 s → 3,2 s, de 1000 solides 24 s → 9 s. Les dessins des versions précédentes s'ouvrent aussi plus vite (≈ 2 fois) ; ils gagnent le reste une fois réenregistrés.
- **Barre d'avancement à l'ouverture** : nombre de solides chargés et pourcentage, démarrage du noyau 3D ; aussi pendant l'import d'un fichier IFC.
- Reprise après un arrêt du calcul 3D (Échap, bouton Arrêter) plus rapide sur les grands dessins.
- Un solide illisible dans un fichier n'empêche plus d'ouvrir le reste du dessin (il est signalé et ignoré).
- Contrôle du code : DXF/DWG contenant un bloc de plusieurs centaines de milliers d'objets et sélection d'arêtes par côté sur un très gros corps maillé (scripts) ne peuvent plus faire planter la commande.

## 1.7.1 — 28 novembre 2026

Xylform CAD 1.7.1 : la version installée et la recherche des mises à jour dans l'Aide.

- **À propos** en tête de l'**Aide** (bouton **?** ou **F1**) : numéro de la version installée et type d'installation (installée, portable ou navigateur). Le numéro figure aussi dans le titre de l'Aide et dans l'infobulle du bouton **?**.
- **Rechercher les mises à jour** depuis l'Aide : vérification immédiate sur GitHub, le résultat s'affiche (à jour, nouvelle version disponible ou erreur). Case **Vérifier à chaque démarrage** pour régler la vérification automatique.
- Boutons **Quoi de neuf** et **Toutes les versions** dans le même encadré.

## 1.7.0 — 28 novembre 2026

Xylform CAD 1.7.0 : échange avec les logiciels BIM par le format ouvert IFC, en import et en export.

- **Export IFC** (**`EXPORTIFC`**, bouton **IFC** de l'onglet Sortie › BIM) : la maquette est écrite en **IFC4** (ou **IFC2X3** pour les logiciels plus anciens), lisible par les logiciels de BIM et les visionneuses IFC.
  - Structure du bâtiment : projet › terrain › bâtiment › niveau (noms réglables).
  - Un **élément** par solide : mur, dalle / plancher, poteau, poutre, toiture, porte, fenêtre, escalier, garde-corps, revêtement, fondation, ossature, plaque, mobilier ou élément générique.
  - **Classement automatique** : d'après le nom du solide ou de son calque (« Murs », « Poteaux », « Dalle RDC »…), sinon d'après sa forme (mince et haut = mur, mince à plat = dalle, élancé debout = poteau, élancé couché = poutre).
  - Pour chaque élément : calque (dans le fichier et en propriété), **matériau** (matière de la bibliothèque, image plaquée ou matériau de rendu), couleur, **dimensions** (longueur, largeur, hauteur) et **quantités** (volume en m³, surface en m²).
  - Les **boîtes et cylindres** restent des **extrusions modifiables** dans le logiciel BIM (épaisseur d'un mur, hauteur d'un poteau) ; les autres solides sont écrits en facettes, avec une précision réglable. Coordonnées en millimètres.
  - Fichiers vérifiés selon les règles des schémas IFC4 et IFC2X3.
- **Classe IFC** (**`CLASSEIFC`**, ou liste **Classe IFC (BIM)** de la palette Propriétés) : choisit la classe d'un ou de plusieurs solides ; « Automatique » revient au classement automatique.
- **Import IFC** : `IMPORTER`, `OUVRIR` ou glisser-déposer d'un fichier `.ifc` (IFC2X3, IFC4, IFC4X3), lu par la bibliothèque libre web-ifc. Chaque élément devient un corps maillé (déplacer, couper, booléens, export ; `CONVSOLIDE` pour un solide exact), avec son nom, sa couleur et un matériau de rendu proche (béton, bois, acier, verre…), rangé dans un calque par classe (« IFC Mur », « IFC Dalle / plancher »…). Les pièces et réservations sont ignorées ; la classe et l'identifiant de chaque élément sont gardés pour un nouvel export.
- Scripts et connexion IA : `CLASSEIFC` et `EXPORTIFC` sont dans la consigne, et l'outil d'export accepte le format `ifc`.

---

## 1.6.0 — 28 novembre 2026

Xylform CAD 1.6.0 : une bibliothèque de matériaux d'aspect réel, de la pelouse à la pierre bleue.

- **Bibliothèque de matériaux** (**`MATIERES`**, bouton **Matières** de l'onglet Vue › Rendu, ou `TEXTURE` › Bibliothèque de matériaux réalistes) : 53 matières rangées en 9 catégories, avec vignettes et recherche (sans accents : « beton », « asphalte », « toit »…).
  - **Sols extérieurs** : pelouse, herbe haute, terre, gravier, sable, macadam, pavés béton en chevrons, pavés anciens, dalles de jardin.
  - **Béton et ciment** : ciment lissé, béton brut, béton banché, parpaing, chape.
  - **Plâtre et enduits** : plâtre lisse, carreaux de plâtre 66 × 50 cm, plaque de plâtre avec joints, crépi, enduit à la chaux.
  - **Pierre** : pierre bleue adoucie, pierre bleue bouchardée, pierre de taille, moellons, marbre blanc, granit, ardoise.
  - **Briques** (rouge, claire, peinte en blanc), **carrelage** (blanc 20 × 20, grand format 60 × 60, faïence métro, carreaux de ciment, mosaïque, tomettes), **bois** (chêne, pin, noyer, parquet à lames, bâtons rompus, lames de terrasse, contreplaqué, OSB), **toiture et bardage** (tuiles, ardoises, zinc à joint debout, bardage bois, tôle ondulée), **métaux et divers** (acier rouillé, tôle larmée, acier galvanisé, moquette, cuir).
- **Taille réelle** : chaque matière est posée à sa vraie échelle (un carreau de 20 cm mesure 20 cm sur la pièce) ; taille du motif, rotation (+90° en un clic) et **relief** (0 à 400 %) réglables.
- **Relief et rugosité** : les joints se creusent, l'herbe, les fibres du bois et les aspérités de la pierre accrochent la lumière ; le carrelage brille, le plâtre reste mat. Visible dans les styles Réaliste, Rendu, Photoréaliste et dans le lancer de rayons (`RAYONS`).
- **Photos en relief** : `TEXTURE` a un nouveau réglage **Relief (%)** ; pour une image importée, Xylform CAD tire le relief des clairs et des sombres de la photo (essayez 100 %). Les dessins existants restent lisses tant que le relief est à 0.
- Les matières sont enregistrées dans le fichier `.xcad` : le dessin s'ouvre à l'identique sur un autre poste.
- Les textures sont entièrement calculées par le programme `scripts/textures/generer.py` (aucune photo tierce, libres comme le reste du logiciel).

---

## 1.5.1 — 28 novembre 2026

Xylform CAD 1.5.1 : on voit maintenant que le dessin s'enregistre.

- **Enregistrement visible** : pendant l'enregistrement du dessin (Ctrl+S, `ENREG`, `ENREGSOUS`, `ENREGTOUT`), un petit cercle tournant s'affiche au centre de l'écran (au moins 1 seconde), puis une coche verte confirme l'enregistrement. Rien ne s'affiche si l'enregistrement est annulé.

---

## 1.5.0 — 28 novembre 2026

Xylform CAD 1.5.0 : un vrai moteur de rendu par lancer de rayons, pour des images de qualité photo.

- **Rendu lancer de rayons** (**`RAYONS`**, onglet Vue › Rendu › Lancer de rayons, ou `RENDU` › Lancer de rayons) : l'image est calculée par tracé de chemins de lumière sur la carte graphique.
  - **Lumière globale** : la lumière rebondit d'un objet à l'autre (coins éclairés par le sol, teinte d'une pièce colorée sur sa voisine), 2 à 12 rebonds.
  - **Reflets et réfractions physiques** : métaux et chrome qui reflètent vraiment la scène, **verre** et **PETG** qui dévient la lumière et se teintent dans les parties épaisses.
  - **Ombres douces exactes** : chaque lampe et le soleil ont une taille réelle (réglage « Douceur des ombres », des ombres nettes aux ombres très douces).
  - **Image progressive** : bruitée au départ, elle s'affine à chaque passe ; compteur de passes, temps écoulé et durée restante, **Pause / Reprendre**, lissage du bruit restant (filtre qui garde les arêtes nettes).
  - **Enregistrer l'image…** en PNG à tout moment : vue actuelle, 1280 × 720, Full HD, 2560 × 1440, **4K**, carré 2048 ou A4 paysage ; qualité Aperçu (32 passes) à Très haute (2048 passes) ou sans fin.
  - Reprend vos **matériaux**, **textures**, **lumières** et **ambiance** (studio, extérieur, atelier, nuit ; exposition, soleil par défaut). Fond environnement flou, dégradé studio, blanc, couleur de l'écran ou **transparent**. Sol gris studio, blanc, sombre, **noir brillant** (reflets) ou bois, ou sans sol.
  - Les grandes images sont calculées par tuiles : l'interface reste fluide pendant le rendu.
- **Nouveaux matériaux** (`MATERIAU`) : **Verre dépoli** et **Matière lumineuse** (LED, néon : la pièce éclaire la scène dans le lancer de rayons).

---

## 1.4.0 — 27 novembre 2026

Xylform CAD 1.4.0 : un mode de rendu photoréaliste, vos propres lumières, des textures sur les pièces, un pinceau de propriétés, et plus de travail perdu à la fermeture.

- **Style visuel Photoréaliste** (onglet Vue › Rendu, ou menu du style en haut à gauche de la vue) : matériaux physiques (métaux, plastiques, verre, bois), ombres douces de toutes les lumières, **occlusion ambiante** (coins et creux assombris), éclairage d'environnement et reflets, fond d'environnement flou, sol qui reçoit les ombres, sans grille.
  - Quatre **ambiances** : studio photo, extérieur (ciel et soleil), atelier (lumière chaude), nuit (seules vos lumières éclairent).
  - **`RENDU`** propose maintenant Photoréaliste, Rendu ou Réaliste, et le fond d'environnement pour l'image PNG (jusqu'en 4K).
- **Lumières** : **`LUMIERE`** pose une **ampoule** (ponctuelle), un **projecteur** (cône dirigé vers un point) ou un **soleil** (azimut et hauteur), avec sa **couleur** (teintes de 1900 K à 10 000 K proposées, ou couleur libre) et son **intensité** en % (100 % = éclairage de référence au centre du modèle, la lumière d'une ampoule diminue naturellement avec la distance). Les lampes sont repérées dans la vue 3D par un petit losange de leur couleur.
- **Fenêtre Lumières et ambiance** (**`LUMIERES`**) : liste des lumières (allumer, éteindre, ajouter, supprimer), couleur, intensité, ouverture et flou du cône, position, point visé, ombres ; environnement, lumière ambiante, exposition, fond, occlusion ambiante, soleil par défaut, sol. **Chaque réglage s'affiche aussitôt** dans la vue, qui reste utilisable pendant les réglages (on peut tourner autour du modèle). OK enregistre le tout en une étape d'annulation ; Annuler revient à l'état d'avant.
- **Textures** (**`TEXTURE`**) : plaquez une image PNG, JPEG, WebP, BMP ou GIF (bois, métal brossé, carbone, logo…) sur les faces des solides choisis. **Taille du motif en mm** (la hauteur suit les proportions de l'image), rotation et décalage ; l'image est projetée selon l'orientation de chaque face et répétée en mosaïque. Une même image sert à plusieurs solides ; elle est enregistrée dans le fichier `.xcad`. Visible dans les styles Réaliste, Rendu et Photoréaliste ; se combine avec un matériau (brillance, métal).
- **Pinceau de propriétés** (**`PINCEAU`**, onglet Début › Propriétés, ancien `CORRESPROP` toujours accepté) : choisissez un objet source puis, en clics ou en fenêtres, les objets qui prennent ses propriétés : calque, couleur, **matériau**, **texture**, style de texte (hauteur, largeur, interligne, rotation), de cote (style, hauteur du texte, tolérance) ou de hachures (motif, échelle, angle). Option **Paramètres** pour choisir les propriétés copiées (choix mémorisé). Un objet présélectionné sert de source.
- **Fermeture sans perte** : en quittant la version bureau, une fenêtre propose pour les dessins modifiés **Enregistrer tout**, **Choisir pour chaque dessin**, **Quitter sans enregistrer** ou **Annuler** (un seul dessin : Enregistrer / Ne pas enregistrer / Annuler). Fermer un onglet modifié le demandait déjà. Les dessins abandonnés volontairement ne sont plus proposés en récupération au démarrage suivant.

---

## 1.3.0 — 22 novembre 2026

Xylform CAD 1.3.0 : faites dessiner vos pièces par une IA, avec des scripts de commandes ou directement par la connexion IA (serveur MCP).

- **Scripts de commandes** (`SCRIPT`, onglet Insertion › Scripts et IA) : collez un script ou ouvrez un fichier `.xscr` / `.scr` / `.txt` (glisser-déposer et double-clic dans l'Explorateur aussi). Une commande par ligne, avec ses réponses séparées par des espaces, comme dans la ligne de commande : `plaque = BOITE 0,0,0 100,60,8`, `SOUSTRACTION $plaque $trou`.
  - **Noms d'objets** : `nom = COMMANDE …` nomme les objets créés, `$nom` les désigne ensuite ; les noms suivent les objets (union, extrusion, soustraction). `DERNIER` et `PRECEDENT` aussi.
  - **Arêtes et faces sans cliquer** : `$plaque:verticales`, `$plaque:haut`, `$boite:bas`, `$piece:10,0,5` (la plus proche du point) pour les congés, chanfreins, coques, perçages, appuyer/tirer et textes gravés.
  - **Compte rendu ligne par ligne** : erreur, question en attente et ses options, valeur par défaut prise faute de réponse ; la fenêtre se rouvre sur la ligne fautive, et « Copier les erreurs pour l’IA » prépare le message de correction. Un nouvel essai remplace le résultat partiel du précédent.
  - Tout le script s'annule en une fois (Ctrl+Z) ; Échap l'interrompt. Dans un script, les coordonnées sont toujours absolues (`@` pour relatif).
- **Consigne pour l'IA** : bouton « Copier la consigne pour l’IA » dans la fenêtre des scripts. Fiche de référence du format et de l'ordre des réponses de chaque commande, avec exemples, suivie de la liste de toutes les commandes. Chaque exemple de la fiche est exécuté par les tests.
- **Connexion IA** (`MCP`, onglet Insertion › Scripts et IA, version bureau) : serveur MCP local (protocole ouvert Model Context Protocol). Un assistant IA compatible MCP exécute des scripts dans le dessin ouvert, lit les dimensions et volumes des pièces, regarde une capture de la vue, exporte en STL, 3MF, STEP, DXF, SVG ou .xcad, et annule. Le bouton « Ajouter à un fichier de configuration… » déclare le serveur chez l'assistant ; Xylform CAD est lancé automatiquement s'il est fermé. Écoute sur 127.0.0.1 seulement, avec un jeton secret.
- **`COULEUR`** : couleur propre des objets (rouge, bleu… `#RRGGBB`, `r,g,b` ou DuCalque), reprise dans l'export 3MF. **`NOMOBJET`** : nom d'un solide (Navigateur, nomenclature, objets du 3MF).
- `BOITE` : un coin opposé tapé en `x,y,z` à une autre hauteur donne directement la hauteur de la boîte.

---

## 1.2.0 — 14 novembre 2026

Xylform CAD 1.2.0 : cotation et mise en plan complètes, construction plus rapide, blocs, plans de coupe et mode Présentation.

- **Styles de cote** (`STYLECOTE`, liste déroulante dans l'onglet Annoter) : type et taille des flèches (pleine, ouverte, oblique, point, aucune), décimales, séparateur décimal, préfixe et suffixe, tolérances (symétrique ±, écarts +/− ou limites). Chaque cote garde son style ; la palette Propriétés le change, avec la tolérance. Les flèches par défaut sont maintenant **pleines**.
- **Repères et étiquettes** (onglet Annoter) : **`REPERE`** ligne de repère avec texte libre ; **`ETIQUETTE`** pose une étiquette qui lit l'objet visé (longueur, rayon, aire, volume, coordonnées, nom, numéro de pièce) et se met à jour quand l'objet change.
- **Cote 3D** (`COT3D`) : cote alignée entre deux points de hauteurs différentes, texte toujours face à l'écran. `COTALI` le fait aussi tout seul quand les points ne sont pas à la même hauteur.
- **Guides de construction** (`GUIDE`, `RAPPORTEUR`, `EFFGUIDES`) : droites infinies horizontales, verticales, inclinées, décalées ou bissectrices, sur un calque à part, ignorées par le zoom étendu et l'impression ; on s'y accroche comme à une ligne.
- **Nouveaux accrochages** : **Extension** (dans le prolongement d'une ligne ou d'un arc survolé), **Parallèle** (parallèle à une ligne survolée), **`DE`** (point de base puis décalage, par exemple `DE` → coin → `@20,10`) et **`M2P`** (milieu entre deux points cliqués).
- **Cotes associatives** : une cote posée sur des objets les suit quand ils sont déplacés, étirés ou modifiés (ligne, polyligne, cercle, arc). Les copies de cotes restent liées aux copies des objets. `COTASSOC` pour les figer.
- **Mise en plan** (onglet Sortie › Vues et nomenclature) :
  - **`VUECOUPE`** vue en coupe hachurée (trait de coupe, flèches et lettres « A-A » sur la vue d'origine) ;
  - **`VUEDETAIL`** vue de détail agrandie dans un cercle (« DÉTAIL B (2:1) ») ;
  - **`BULLE`** numéros de pièce et **`NOMENCLATURE`** tableau repère / désignation / quantité / matière, mis à jour avec les vues ;
  - **`RAPPELTROU`** rappel de perçage lu dans le modèle (« 2× M6 prof. 8 », lamage, fraisure) ;
  - `MAJVUES` régénère aussi les coupes, les détails et la nomenclature, et les cotes posées sur les vues les suivent.
- **Blocs et composants** (onglet Insérer › Blocs) : **`BLOC`** regroupe des objets en un bloc réutilisable, **`INSERER`** en place des copies (échelle, rotation), **`MODIFBLOC`** / **`FERMERBLOC`** modifient le bloc et toutes ses copies, `DECOMPOS` redonne des objets séparés. **`MESCOMPOSANTS`** : votre bibliothèque personnelle de blocs, disponible dans tous vos dessins.
- **Plans de coupe enregistrés** (Outils 3D › menu ▾ de Coupe de section) : **`PLANCOUPE`** crée un plan nommé (X, Y, Z ou parallèle à une face) enregistré dans le dessin et réappliqué à l'ouverture ; **`PLANSCOUPE`** l'active, l'inverse, le renomme ou le supprime ; **`COUPE2D`** pose à plat dans le dessin la section des solides (contours fermés et hachures), pour la coter ou l'exporter en DXF.
- **Scènes et mode Présentation** (onglet Vue › Scènes) : une vue nommée garde désormais aussi les **calques visibles** et le **plan de coupe actif**. **`PRESENTATION`** enchaîne les scènes en plein écran avec des transitions animées de la caméra (← → ou clic pour avancer, P pour la lecture automatique, Échap pour quitter). **`EXPORTPRESENTATION`** enregistre la visite en **vidéo WebM** ou en **GIF animé**.
- **Thème clair ou sombre des barres de menu** : bouton soleil / lune dans la barre de titre, ou commande `THEME`.

---

## 1.1.0 — 14 novembre 2026

Xylform CAD 1.1.0 : saisie plus rapide, nouvelles cotes et un style « dessin technique ».

- **Saisie dynamique à deux cases** : près du curseur, tapez la **longueur**, **Tab**, l'**angle** (ou la **largeur**, **Tab**, la **hauteur** pour un rectangle). La case remplie est verrouillée : l'aperçu suit la valeur tapée et un clic l'utilise.
  - **RECTANGLE** : après le 1er coin, `120 Tab 80` (ou `120,80`) dessine un rectangle de 120 × 80 ; une valeur négative le dessine de l'autre côté. Même chose pour le 2e coin de `BOITE` et de `SURFPLANE`.
  - Les coordonnées tapées après un premier point sont maintenant **relatives** à ce point (le `@` est implicite) ; `#` force l'absolu. Commande **`COORDSDYN`** ou menu ▾ de **DYN** dans la barre d'état pour revenir aux coordonnées absolues.
- **Pas de la grille et de la résolution réglables** : `GRILLE 10` ou `RESOL 5` (ou le menu ▾ de **GRILLE** dans la barre d'état). Jusqu'ici le pas d'accrochage F9 changeait avec le zoom ; il reste fixe une fois réglé. « Adaptatif » revient à l'ancien comportement.
- **Vues nommées** (`VUESNOMMEES`, ruban Vue, ou menu de la vue en haut à gauche) : enregistrez un cadrage avec sa projection et son style visuel, rappelez-le en un clic (scènes). Les vues sont enregistrées dans le dessin.
- **Nouvelles cotes** (onglet Annoter) :
  - **`COTANG`** cote angulaire : entre deux lignes ou deux côtés de polyligne (l'emplacement choisit le secteur), d'un arc, d'un cercle, ou par sommet et deux points ;
  - **`COTARC`** longueur d'arc, avec le symbole ⌒ ;
  - **`COTORD`** cote ordonnée : abscisse ou ordonnée d'un point depuis une origine (option **Origine**, par exemple le coin de la pièce) ;
  - **`COTCONTINUE`** cotes en série et **`COTLIGNEBASE`** cotes empilées depuis la même origine, à la suite de la dernière cote : il suffit de cliquer les points suivants.
  - Elles fonctionnent aussi sur les mises en plan, à l'export PDF, SVG et DXF.
- **Style visuel « Technique »** (Vue › Styles visuels) : dessin au trait sur fond blanc, arêtes noires, **arêtes cachées en tirets** et **contours apparents** des cylindres, sphères et congés. Les objets 2D blancs passent en noir.

---

## 1.0.0 — 10 novembre 2026

Première version distribuée, sous le nom **Xylform CAD** (anciennement SebCad). Elle reprend tout
SebCad 2.0.0 (voir l'historique plus bas) et ajoute :

- **Nouveau nom et nouvelle identité** : logo Xylform CAD sur l'écran de chargement et la page Démarrage, nouvelle icône (fenêtre, barre des tâches, raccourcis, installateur).
- **Nouveau format de dessin `.xcad`** : `ENREG` écrit désormais des `.xcad`. Les dessins `.sebcad` (et `.ncad`) s'ouvrent toujours ; les enregistrer les convertit en `.xcad`. À la première ouverture, les réglages de SebCad (ruban personnalisé, dessins récents, options) sont repris.
- **Mise à jour automatique** (version installée) : au démarrage, Xylform CAD vérifie s'il existe une version plus récente sur GitHub ; vous choisissez de la télécharger, puis de l'installer tout de suite ou à la fermeture. Commande **`MISEAJOUR`** pour vérifier à la main ou couper la vérification automatique. La version portable signale la nouvelle version et ouvre la page de téléchargement.
- **Écran « Quoi de neuf »** affiché une fois après chaque mise à jour, et à tout moment par **`QUOIDENEUF`** ou le lien de la page Démarrage.
- **Chanfrein au bout des vis et des tiges filetées** : vis H, vis CHC, vis du boulon complet (au bout de la tige) et tige filetée (aux deux bouts) ont un chanfrein d'entrée à 45° jusqu'au fond de filet (≈ 0,5 × pas), en filetage Réel comme Aucun. Les vis entrent plus facilement et le premier filet imprimé ne s'écrase plus. L'empreinte à soustraire garde un bout droit.
- **Logiciel libre (licence MIT)**, code source sur GitHub.

---

## Historique avant distribution (SebCad)

### SebCad 2.0.0 — 10 novembre 2026

Nouvelle version majeure : plusieurs dessins ouverts en même temps et une interface réorganisable.

- **Onglets des dessins**, sous le ruban :
  - onglet **Démarrage**, puis un onglet par dessin avec son nom, un **astérisque** s'il est modifié et une **croix** pour le fermer, bouton **+** pour un nouveau dessin, menu **☰** listant les dessins ouverts ;
  - `NOUVEAU` (Ctrl+N) et `OUVRIR` (Ctrl+O) ouvrent un **nouvel onglet** au lieu de remplacer le dessin (le dessin vierge du démarrage est réutilisé) ; un fichier déjà ouvert est simplement affiché ; un dessin déposé sur la fenêtre ou ouvert par double-clic dans l'Explorateur arrive aussi dans son onglet ;
  - fermer : croix, clic milieu, **Ctrl+F4** ou `FERMER` ; un dessin modifié propose **Enregistrer / Ne pas enregistrer / Annuler** ; `FERMERTOUT`, `ENREGTOUT` (aussi dans le clic droit d'un onglet, avec « Fermer tous les autres » et « Copier le chemin complet ») ;
  - **Ctrl+Tab / Ctrl+Maj+Tab** : dessin suivant / précédent ; glisser un onglet pour changer l'ordre ;
  - chaque dessin garde **sa vue, sa sélection, son plan de travail (ELEV) et son historique d'annulation** ; copier / coller passe d'un dessin à l'autre ; la mémoire 3D d'un dessin fermé est libérée.
- **Page Démarrage** (`DEMARRAGE`) : nouveau dessin, ouvrir, dessins ouverts, **dessins récents** (rouverts directement par leur chemin dans la version Windows ; la croix les retire de la liste) et copies de secours à récupérer.
- **Fenêtres de vue multiples** (`FENETRES`, Vue › Interface, ou icône de la barre d'état) : 1, 2 (côte à côte ou l'une sur l'autre), 3 (grande vue à gauche) ou 4 vues du même dessin, par défaut Dessus, Face et Droite. On dessine dans la vue encadrée en bleu ; **un clic dans une autre vue la rend active** (les deux vues s'échangent). Molette : zoom, glisser : orbite, double-clic : zoom étendu, menu **[+]** : choisir la vue.
- **Barre d'état** :
  - onglets **Objet** et un onglet par **mise en plan** : un clic cadre la feuille en vue de dessus, « Objet » revient à la vue de modélisation, **+** lance `MISEENPLAN` ;
  - menu **☰ de personnalisation** : cocher les boutons à afficher (coordonnées, aides au dessin, noyau 3D…), afficher ou masquer les onglets des dessins (`ONGLETSDESSIN`) ;
  - **écran épuré** (Ctrl+0, bouton ⛶ ou `ECRANEPURE`) : ruban et onglets masqués, toute la place au dessin.
- **Visserie : « Usage » mieux expliqué.** L'empreinte n'a pas la même taille que la vis : c'est un outil de perçage, plus gros du jeu (0,2 mm de chaque côté), qu'on soustrait de la plaque et qu'on n'imprime jamais ; la « Pièce » est la vraie vis, aux cotes exactes, celle qu'on imprime. Il faut donc insérer les deux. Le menu le dit maintenant (« Pièce à imprimer » / « Empreinte (perçage) »), l'aide « ? » détaille la méthode, et un rappel s'affiche en permanence sous le menu (en orange pour l'empreinte).
- **Sauvegarde automatique par dessin** : chaque onglet modifié a sa propre copie de secours ; après un plantage, SebCad propose de récupérer tous les dessins, chacun dans son onglet (`RECUPDESSIN` aussi). Quitter avec des dessins non enregistrés demande confirmation.

### SebCad 1.11.0 — 10 novembre 2026

- **Visserie plus claire** (vis H, vis CHC, écrou, boulon, tige filetée, plaquette de calibration) :
  - Filetage : seulement **Aucun** (tige lisse) ou **Réel** (hélice). L'option « Cosmétique » disparaît ; les pièces à filetage réel restent affichées en aperçu rapide pendant le dessin, avec le filet exact calculé à l'export.
  - Un **point d'interrogation** à côté de Filetage, Usage et Jeu d'impression explique chaque réglage (survol ou clic). Pour le jeu : il ne sert qu'à l'empreinte à soustraire et s'ajoute de chaque côté du trou (0,2 mm, soit 0,4 mm de plus sur le diamètre).
  - Le champ **Jeu** est masqué quand Usage est sur « Pièce ».
  - Même principe sur les autres pièces à jeu : charnières (jeu radial, jeu entre charnons), paumelle, raccords PVC (jeu d'emboîture).
- **Contrôle d'imprimabilité avant export** STL / 3MF (case cochée par défaut, réglable), et commande **`IMPRIMABILITE`** (Sortie › Impression 3D) :
  - **solides qui se chevauchent** : signalés avec leur volume commun ; SebCad propose de les fusionner pour l'export (le dessin n'est pas modifié) ;
  - **parois trop fines** (moins de 0,8 mm par défaut) colorées en orange, **porte-à-faux** de plus de 45° colorés en rouge, avec les surfaces concernées ; l'export demande confirmation ;
  - l'**unité proposée** est celle du dessin (mm, cm, m, pouces, pieds) au lieu de toujours mm ; le fichier reste écrit en millimètres.

### SebCad 1.10.0 — 10 novembre 2026

Optimisation pour l'impression 3D et le confort de modélisation :

- **Jeu des filetages enfin efficace.** Le jeu d'impression est maintenant donné **par côté** et appliqué **perpendiculairement aux flancs du filet** (0,2 mm par défaut). Jusqu'à la 1.9.5, le jeu agrandissait seulement le diamètre : sur un filet à 60°, il ne restait que le quart du jeu sur les flancs (0,1 mm pour 0,4 demandé), d'où les vis imprimées qui ne rentraient pas. Concerne l'empreinte de vis H / CHC / tige, l'écrou et `PERCAGE` taraudé. Le jeu est plafonné à 0,2 × pas pour qu'il reste un filet (≈ 0,1 mm en M3, 0,25 mm en M8). Les anciens dessins se reconstruisent à l'identique.
- **Plaquette de calibration** (Pièces › Visserie) : une rangée de trous taraudés à jeux croissants (1 à 8 points gravés, par exemple 0,10 / 0,15 / 0,20 / 0,25 / 0,30 mm) et des trous lisses Ø4 à Ø12. On l'imprime avec une vis « Pièce » : le premier trou où la vis tourne sans forcer donne le bon jeu pour votre imprimante.
- **Compensation des trous imprimés** (`COMPTROU` ou `OPTIONS`) : en FDM les trous sortent trop petits. La valeur réglée (mm sur le Ø, mesurée sur la plaquette) agrandit les nouveaux trous de passage, lamés et fraisés de `PERCAGE` et les trous des pièces (plaque, rondelle, entretoise, charnières). Elle reste modifiable dans Propriétés › Historique.
- **Filetage réel calculé à l'export.** Par défaut, une pièce ou un trou à filetage réel s'affiche en aperçu cosmétique (1 à 2 s au lieu de 10 à 30 s) ; le filet exact est calculé automatiquement à l'export STL, 3MF ou STEP, y compris dans les solides où la vis a été soustraite. `FILETAGEREEL` le calcule tout de suite, `MODEFILETAGE` (ou `OPTIONS`) revient au filet exact permanent.
- **Échap arrête vraiment un calcul 3D** (ou le nouveau bouton **Arrêter** de la barre d'état) : le noyau OpenCascade est relancé en quelques secondes et tous les solides sont rechargés depuis une copie de secours tenue à jour en tâche de fond. Seul l'historique d'annulation (Ctrl+Z) est vidé. Effet secondaire : l'enregistrement est plus rapide, la copie étant déjà prête.

### SebCad 1.9.5 — 9 novembre 2026

- **Trous taraudés imprimables : jeu d'impression.** Une vis soustraite d'un solide laissait l'empreinte exacte de la vis : à l'impression, la vis ne rentrait pas.
  - Vis H, vis CHC et tige filetée ont un nouveau réglage **Usage** : « Pièce » (cotes nominales, à imprimer) ou « **Empreinte à soustraire** », c'est-à-dire la même vis grossie du **Jeu d'impression** (0,4 mm sur le diamètre par défaut, filet compris). Méthode : insérer l'empreinte, la soustraire du solide, puis insérer et imprimer la vis en usage « Pièce ».
  - **PERCAGE** taraudé avec filetage réel : nouvelle option **Jeu** (0,4 mm par défaut), aussi modifiable ensuite dans Propriétés › Historique.
  - Si la vis force encore, augmenter le jeu (0,5 à 0,6 mm) ; pour M3 à M5, le filetage imprimé reste délicat en FDM.

### SebCad 1.9.4 — 9 novembre 2026

- **Correction : un 3MF ou STL importé ne se laissait ni sélectionner, ni déplacer, ni modifier.** Sur un maillage détaillé (des dizaines de milliers d'arêtes, comme un bouton moleté), la surbrillance de sélection faisait déborder la pile (« Maximum call stack size exceeded ») : DEPLACER échouait et la palette Propriétés restait vide. Ces corps se sélectionnent, se déplacent, pivotent, se copient et se mettent en miroir normalement.
- La palette **Propriétés** indique maintenant « Corps maillé fermé (N triangles) » pour un objet importé. Pour les raccords, la coque ou appuyer/tirer, le convertir d'abord avec **CONVSOLIDE**.

### SebCad 1.9.3 — 9 novembre 2026

- **Correction : soustraire une vis à filetage réel d'un solide ne finissait jamais.** Le noyau 3D appliquait une tolérance floue qui, sur les filets hélicoïdaux, tournait plus de 25 minutes. Les solides à surfaces gauches (filetages, balayages, lissages) passent maintenant d'abord en calcul exact : la même soustraction (vis M6 dans une plaque) prend environ 1,5 seconde et laisse un trou taraudé.
- **Échap pendant un calcul 3D** : la commande s'arrête et son résultat est abandonné à l'arrivée, au lieu de modifier le dessin. Le noyau ne peut pas couper un calcul en cours : la ligne de commande le signale.

### SebCad 1.9.2 — 9 novembre 2026

- **Filetage sur le boulon complet** : la pièce « Boulon complet » a maintenant l'option **Filetage**, appliquée à la vis et à l'écrou. Le filet de l'écrou est calé sur celui de la vis, les deux s'emboîtent sans se chevaucher.
- **Nouveau mode « Cosmétique »** pour toute la visserie (vis H, vis CHC, écrou, tige filetée, boulon) : stries au profil ISO, sans hélice. Aspect fileté en 1 à 2 secondes, au lieu de 10 à 30 secondes pour le filetage réel. Les trois choix : Aucun (cylindre lisse), Cosmétique, Réel (hélice, pour l'impression 3D).

### SebCad 1.9.1 — 9 novembre 2026

- **Correction : « Profil non plan ou auto-sécant » à l'extrusion d'une spline.** En vue 3D, un clic proche de la verticale du point précédent accrochait l'axe Z : le point (et tous les suivants) partait en hauteur, et la spline n'était plus plane. Pendant SPLINE et POLYLIGNE, les points restent maintenant à la hauteur du point précédent.
- **Messages clairs** : un profil à peine gauche est aplani automatiquement à l'extrusion ; sinon le message indique le point hors plan (coordonnées et écart) ou l'endroit où la courbe se croise.
- **Nouvelle commande APLANIR** (`APL`) : ramène lignes, polylignes, splines, cercles, arcs et ellipses à plat (Z = élévation courante).

### SebCad 1.9.0 — 9 novembre 2026

- **Ruban sans barre de défilement** : le ruban s'adapte à la largeur de la fenêtre. Quand la place manque, les petits boutons perdent leurs libellés (en commençant par les groupes de droite ; les deux premiers groupes gardent les leurs le plus longtemps), puis les commandes les moins utilisées passent dans un menu ouvert par le petit triangle ▾ sous le groupe, et en dernier recours un groupe se replie en un bouton qui l'ouvre en entier.
- **Groupe Modification** : Déplacer, Copier, Étirer, Rotation, Miroir, Échelle toujours visibles ; boutons à variantes Ajuster ▾ (Prolonger), Raccord ▾ (Chanfrein), Réseau ▾ (rectangulaire, polaire) ; Effacer, Décaler, Décomposer ; Coupure, Joindre et Diviser sous « Modification ▾ ».
- **Groupes réorganisables** dans chaque onglet (Début, Insertion…) : glissez le titre d'un groupe (Modification, Annotation…) à la place voulue. Clic droit sur le titre : déplacer à gauche ou à droite, placer en premier ou en dernier, rétablir l'ordre d'origine. L'ordre est mémorisé.
- **Distance de déplacement au clavier** : pendant DEPLACER (et COPIER, LIGNE…), orientez le curseur puis tapez la distance et Entrée. Correction : sur l'axe bleu (Z) ou vers un point à une autre hauteur, la distance tapée était refusée ou appliquée à plat ; elle suit maintenant la direction réelle en 3D.

### SebCad 1.8.0 — 8 novembre 2026

Contenu (choisi par Sébastien) :

- **Mise en plan depuis la 3D** : vues de face, de dessus, de côté et isométrique générées depuis les solides, cotables, exportables en DXF ou en PDF.
- **Tôlerie** : pièces en tôle avec pliages et mise à plat.
- **Réseaux 3D** : copies d'une pièce en ligne, en cercle ou le long d'un chemin.
- **Rendu réaliste** : matériaux, ombres et capture d'image.
- **Personnalisation** : raccourcis clavier et onglet de ruban sur mesure.

Idées proposées mais pas retenues pour l'instant : aperçu du plateau d'impression, blocs et groupes, nomenclature.

---

### SebCad 1.7.0 — 8 novembre 2026

- **Historique paramétrique** (une chronologie des opérations) : chaque corps garde ses étapes (primitive, extrusion, révolution, congé, chanfrein, coque, appuyer/tirer, perçage, booléens, texte gravé, déplacements). Dans Propriétés › Historique, modifier une cote rejoue tout ; une étape peut être désactivée (●/○) ou retirée (✕). Une cote peut être une expression liée aux paramètres utilisateur (`ep*2`). Le Navigateur affiche les étapes sous chaque corps.
- **Assistant de perçage** (`PERCAGE`) : trous de passage, lamés (ISO 4762), fraisés à 90° (ISO 10642), taraudés (filetage réel en option) ou logements d'inserts à chaud, M3 à M20, borgnes ou débouchants, plusieurs trous à la fois.
- **Sauvegarde automatique** (`TEMPSSAUV`, toutes les 5 minutes par défaut) et **récupération après plantage** : au démarrage, SebCad propose « Récupérer / Ignorer » ; `RECUPDESSIN` rouvre la copie à la main.
- **Écran de démarrage** : nom, version et progression du chargement du noyau 3D.
- Contrôle global : les 154 commandes lancées puis annulées sans erreur ; 141 tests automatiques au vert.

### SebCad 1.6.0 — 8 novembre 2026

Nouveautés 3D :

- **Import STL / 3MF** : ouverture ou glisser-déposer ; le corps maillé se déplace, se coupe et accepte union, soustraction et intersection. `CONVSOLIDE` le convertit en solide B-rep (pour raccords, coque…).
- **Manipulateur 3D** (`GIZMO`) : flèches et anneaux sur la sélection pour déplacer ou tourner à la souris, avec saisie d'une valeur exacte au clic.
- **Repérage 3D** (`REPOBJ`, F11) : axes X/Y/Z colorés, alignements, accrochage « Sur la face » et au centre des arêtes circulaires.
- **Mètre 3D** (`MESUREGEOM`) : distance, angle entre faces, épaisseur de paroi, surface.
- **Texte 3D** (`TEXTE3D`) : posé, gravé ou embossé sur une face, polices avec accents.
- **Assemblages** : liaisons pivot ou glissière (`LIAISON`), pilotage par valeur ou animation (`PILOTER`), curseurs dans le Navigateur, détection d'interférences (`INTERFERENCE`).
- Correction : les tiges filetées longues à filetage réel ne font plus échouer la construction.

### SebCad 1.5.0 — 8 novembre 2026

- **Raccords d'évacuation PVC** dans la bibliothèque de pièces (nouvelle catégorie « Plomberie ») : coudes 22°30, 45°, 67°30 et 90° (femelle/femelle ou mâle/femelle), té 87°30/90° et té 45° (culotte), piquage réduit possible, Ø32 à Ø125, cotes préremplies et modifiables. Vérifié : raccords étanches, tube emboîté jusqu'à la butée sans collision.

### SebCad 1.4.0 — 8 novembre 2026

- **Primitives 3D modifiables** : boîte, cylindre, cône, sphère, pyramide et tore gardent leurs cotes ; rayon, diamètre, hauteur… se changent dans Propriétés et le solide est reconstruit à sa place, même après un déplacement ou une rotation.
- **Fenêtre Propriétés libre** : détachable (bouton ⧉) et déplaçable sur le dessin ; Ctrl+1 l'ouvre ou la ferme.
- **Splines fermées** : clic sur le premier point (accrochage) ou option `C` pour boucler la spline ; une spline fermée s'extrude en solide plein.

### SebCad 1.3.0 — 1er novembre 2026

- **Création 3D plus rapide** : étapes intermédiaires non maillées puis libérées de la mémoire, déplacements sans recopie de la géométrie, contrôles calculés une seule fois. Exemple : vis M8 à filetage réel en ≈ 13 s au lieu de ≈ 20 s.
- **Charnières** dans la bibliothèque : à lames, à piano, imprimable assemblée (print-in-place, jeu réglable), paumelle dégondable, à film (living hinge), flexible à fentes (kerf) ; trous de vis droits ou fraisés, ouverture réglable.
- Correction : une polyligne refermée à la main (clic sur le point de départ) s'extrude désormais en **solide plein**, et non plus en simples parois.

### SebCad 1.2.0 — 26 octobre 2026

- **Textes des plans DWG/DXF** fidèles : MTEXT à leur justification exacte, retour à la ligne, interligne, facteur de largeur, attributs de blocs, multilignes de repère, tableaux.
- **Menu du clic droit long** complet, à sous-menus (répéter, commandes récentes, ordre de tracé, presse-papiers, isoler, zoom, vues…).
- Nouvelles commandes : `ORDRETRACE`, `SELECTSIMILAIRE`, `SELECTRAPIDE`, `RECHERCHER`, `OPTIONS`, `COPIERBASE`, `COLLERORIG`.
- **Palettes détachables** et déplaçables dans la vue.
- **Bibliothèque de pièces** (`PIECES`) : visserie ISO M3 à M20 (vis, écrous, rondelles, boulons, tige filetée), tubes et profilés, coudes, boîtes creuses, plaques percées, entretoises.

### SebCad 1.1.0 — 26 octobre 2026

- **Clic droit** : court = Entrée, maintenu ½ seconde = menu contextuel (`CLICDROIT` pour régler la durée).
- **Espaces de travail 2D et 3D** (sélecteur dans la barre de titre, `ESPACETRAVAIL`) : la 2D est plus légère, le noyau 3D n'est chargé qu'au besoin.
- **Outils 3D** : appuyer/tirer (`APPUYERTIRER`), esquisse sur une face (`ESQUISSE`, `ELEV`), analyse de coupe (`ANALYSECOUPE`), masquer / isoler / tout afficher.
- **Cube de vue**, barre de navigation et palette **Navigateur** (corps, surfaces, esquisses, fonds de plan).

### SebCad 1.0.0 — 26 octobre 2026

- Le logiciel devient **« SebCad, by Seb. »** (format natif `.sebcad` ; les anciens `.ncad` s'ouvrent toujours).
- **Version Windows (.exe)** : installateur et version portable, association des fichiers `.sebcad`, enregistrement direct avec Ctrl+S, boîtes « Enregistrer sous » de Windows. Script `creer-exe.bat` pour la régénérer.
- **Fonds de plan** (références externes) : `ATTACHER` un DWG, DXF, PDF ou une image, affichage estompé, accrochage aux objets du fond, palette « Fonds de plan » (`REFEXT` : charger, recharger, estomper, calques, lier, détacher), `ESTOMPAGE`.

### NovaCAD (version de départ) — 25 octobre 2026

- Dossier d'architecture (stack, arborescence, interface, feuille de route) et socle de code : ligne de commande avec sous-options, scène 3D avec gizmo SCU, soustraction booléenne, export STL binaire et 3MF avec vérification d'étanchéité.
- Première version utilisable dans le navigateur (`lancer-novacad.bat`) :
  - interface sombre : ruban à 9 onglets, ligne de commande (autocomplétion, alias, historique), saisie dynamique, palettes Calques / Propriétés / Paramètres, barre d'état, raccourcis F1–F12 ;
  - dessin 2D complet (lignes, polylignes à arcs, cercles, arcs, ellipses, splines, hachures et dégradés, textes, cotes) et outils de modification (déplacer, copier, étirer, décaler, raccord, chanfrein, ajuster, prolonger, réseaux…) ;
  - contraintes paramétriques et cotes pilotées avec expressions ;
  - noyau 3D OpenCascade : primitives, extrusion avec dépouille, révolution, balayage, lissage, hélice, booléens, congés à rayon variable, chanfreins, coque, surfaces ;
  - fichiers : DWG (lecture), DXF, STEP, STL, 3MF, SVG, PNG ; plus de 140 commandes.
