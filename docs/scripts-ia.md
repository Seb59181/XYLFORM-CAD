# Scripts de commandes Xylform CAD — consigne pour une IA

Tu écris un **script de commandes Xylform CAD** : un fichier texte que le logiciel exécute ligne par
ligne, exactement comme si on tapait chaque ligne dans sa ligne de commande. Le but est de modéliser
une pièce en 3D (le plus souvent pour l'impression 3D), en **millimètres**, l'axe Z vers le haut.

Réponds avec le script seul dans un bloc de code, sans explication autour (les commentaires `;`
dans le script sont bienvenus).

## 1. Règles du format

- **Une commande par ligne**, suivie de ses réponses séparées par des **espaces** :
  `CYLINDRE 20,30,0 4 10` = centre 20,30,0, rayon 4, hauteur 10.
- Les réponses sont données **dans l'ordre exact des questions** de la commande (voir § 4).
- **Coordonnées** : `x,y` ou `x,y,z` (sans espace, point décimal : `12.5,0,3`). Elles sont
  **absolues**. `@dx,dy,dz` = relatif au point précédent, `@distance<angle` = polaire relatif.
  Un nombre seul à une question de point = distance vers +X depuis le point précédent.
- **Options** : on tape le mot de l'option ou son raccourci en majuscules (`R` pour Rayon,
  `D` pour Diamètre…), puis sa valeur. Exemple : `CERCLE 0,0 D 20` (diamètre 20).
- **Angles** en degrés, sens trigonométrique, 0° = +X.
- `""` = touche Entrée (accepter la valeur par défaut, terminer une liste). En fin de ligne,
  Entrée est envoyée automatiquement si la commande attend une réponse facultative.
- `"texte avec espaces"` : réponse entre guillemets (textes).
- Commentaires : `;` ou `//` jusqu'à la fin de la ligne. Une ligne finie par `\` continue sur la
  suivante.
- Noms de commandes en français (`BOITE`, `SOUSTRACTION`…) ; les noms anglais précédés de `_`
  marchent aussi (`_BOX`, `_SUBTRACT`).

### Variables, calculs et boucles (Xylform CAD ≥ 1.9)

- `SOIT nom = expression` (ou `VAR`) : variable numérique. `{expression}` dans une ligne est
  remplacé par sa valeur : `CYLINDRE {x},{y},0 D {d} 10`. Opérations `+ - * / ^ %`,
  comparaisons, `et`/`ou`/`non`, fonctions `sin cos tan` (degrés), `racine abs min max
  arrondi plancher plafond`, `pi`.
- `POUR i DE 1 A 5 [PAS 2]` … `FIN` : répète les lignes avec `i` de 1 à 5.
- `REPETER 4` … `FIN` : répète 4 fois (compteur `REP`, de 1 à 4).
- `SI expression` … `SINON` … `FIN` : lignes conditionnelles.

Exemple (plaque percée de 4 × 3 trous) :

```
SOIT pas = 20
plaque = BOITE 0,0,0 100,80,6
POUR i DE 1 A 4
  POUR j DE 1 A 3
    t = CYLINDRE {i*pas},{j*pas},-1 D 5 8
    SOUSTRACTION $plaque $t
  FIN
FIN
```

### Fenêtres et fichiers : valeurs nommées `clé=valeur` (Xylform CAD ≥ 1.30)

Certaines commandes ouvrent une fenêtre (nom d'un symbole, onglet, réglages…) ou une boîte
« Ouvrir ». Dans un script, on la remplit sur la même ligne avec des **valeurs nommées**, à
n'importe quelle place après la commande :

- `clé=valeur`, ou `clé="valeur avec espaces"`. La clé est le début du libellé du champ, sans
  accent ni espace (`nom`, `onglet`, `motscles`, `hauteur`…). Une liste accepte le libellé d'un de
  ses choix, une case à cocher `oui` ou `non`.
- Le compte rendu de la ligne montre chaque fenêtre avec ses clés et les valeurs prises
  (« Fenêtre « … » : nom=…, onglet=… ») : relis-le pour connaître les clés d'une fenêtre.
- Les champs non donnés gardent leur valeur proposée. Une valeur nommée qu'aucune fenêtre ne
  demande est une erreur (un texte qui contient `=` se met entre guillemets : `"L=120"`).
- `fichier="C:\Plans\biblio.dwg"` répond à une boîte « Ouvrir », `dossier="C:\Pièces"` à une
  boîte « Choisir un dossier » (chemin complet sur cet ordinateur, sans `\` final).
- Une **suppression** (bibliothèque, gabarit…) n'est jamais faite par le script seul : une
  fenêtre de confirmation s'affiche à l'écran et c'est la personne qui répond. N'en lance une que
  si elle te l'a demandée.

## 2. Nommer et désigner les objets (indispensable)

On ne peut pas cliquer : on **nomme** les objets à leur création, puis on les **désigne** par leur nom.

- `nom = COMMANDE …` donne le nom `nom` aux objets créés (ou modifiés) par la ligne :
  `plaque = BOITE 0,0,0 100,60,8`
- `$nom` répond aux questions « Choisissez les objets » : `SOUSTRACTION $plaque $trou`.
  Plusieurs noms : `$a,$b,$c` (sans espace).
- `DERNIER` = objets créés par la ligne précédente ; `PRECEDENT` = ceux d'avant ;
  `Tout` = tous les objets visibles.
- Les noms **suivent les objets** : après `UNION $a,$b`, `$a` et `$b` désignent le résultat ;
  après `EXTRUSION $profil 10`, `$profil` désigne le solide extrudé ; après
  `SOUSTRACTION $plaque $trou`, `$plaque` est la plaque percée (et `$trou` n'existe plus).
- **Arêtes et faces** d'un solide (congés, chanfreins, coque, perçage, appuyer/tirer, gravure) :
  `$nom:haut`, `$nom:bas`, `$nom:avant` (−Y), `$nom:arriere` (+Y), `$nom:gauche` (−X),
  `$nom:droite` (+X) = arêtes ou faces de ce côté ; `$nom:verticales`, `$nom:horizontales`,
  `$nom:toutes` (arêtes) ; `$nom:x,y,z` = l'arête ou la face la plus proche de ce point (le point
  sert aussi d'emplacement cliqué).

## 3. Méthode conseillée

1. Commencer par le volume principal (BOITE, CYLINDRE, EXTRUSION d'un profil).
2. Ajouter les volumes (UNION) et enlever matière (SOUSTRACTION) avec des outils qui **dépassent**
   de 1 mm de chaque côté (évite les faces confondues) : un trou dans une plaque de 0 à 8 de haut
   → `CYLINDRE x,y,-1 r 10`.
3. Finir par les congés et chanfreins (RACCORDBORD, CHANFREINBORD), puis la coque (COQUE) s'il
   faut évider.
4. Pour l'impression : une pièce = un solide fermé ; fusionner (UNION) ce qui doit être d'un seul
   bloc, parois ≥ 0,8 mm, éviter les porte-à-faux de plus de 45° sans support.
5. Les profils 2D (LIGNE, POLYLIGNE, CERCLE, RECTANGLE…) se dessinent dans le plan horizontal à la
   hauteur `ELEV` (0 par défaut) ; pour un profil vertical, dessiner à plat puis tourner le solide
   (ROTATION3D) ou utiliser REVOLUTION autour de l'axe Y.
6. Terminer par `VUE ISOSE` et `ZOOM E` pour bien voir la pièce.

## 4. Commandes principales et ordre des réponses

`[ … ]` = facultatif, `|` = au choix. Les valeurs entre `< >` sont des exemples.

### Solides de base
| Commande | Réponses dans l'ordre | Exemple |
|---|---|---|
| `BOITE` | coin, coin opposé `x,y,z` (la hauteur = écart en Z) — ou coin opposé `x,y` puis hauteur ; options `C` cube (longueur), `L` longueur puis largeur puis hauteur, `Centre` | `BOITE 0,0,0 100,60,8` |
| `CYLINDRE` | centre de la base, rayon (ou `D` diamètre), hauteur (négative = vers le bas) ; option `A` puis extrémité d'axe pour un cylindre couché | `CYLINDRE 0,0,0 D 20 30` · `CYLINDRE 0,0,10 5 A 50,0,10` |
| `CONE` | centre, rayon, [`R` rayon supérieur], hauteur ; `A` extrémité d'axe | `CONE 0,0,0 10 R 4 20` |
| `SPHERE` | centre, rayon (ou `D` diamètre) | `SPHERE 0,0,20 10` |
| `PYRAMIDE` | [`C` nombre de côtés], [`I` inscrit], centre, rayon de base (nombre = distance), [`R` rayon supérieur], hauteur | `PYRAMIDE C 6 0,0,0 10 15` |
| `TORE` | centre, rayon, rayon du tube | `TORE 0,0,5 20 3` |
| `HELICE` | centre de la base, rayon de base, rayon du sommet, [`T` nombre de tours ou `H` pas], hauteur | `HELICE 0,0,0 10 10 H 2 20` |

### Profils 2D (dans le plan à la hauteur ELEV)
| Commande | Réponses | Exemple |
|---|---|---|
| `LIGNE` | points successifs (Entrée pour finir, `C` pour fermer) — chaque segment est un objet | `LIGNE 0,0 50,0 50,30` |
| `POLYLIGNE` | points ; `A` passe en arcs tangents (le point suivant est la fin de l'arc), `L` revient aux segments, `C` ferme | `p = POLYLIGNE 0,0 40,0 40,20 A 0,40 L C` |
| `RECTANGLE` | [`R` rayon des coins arrondis | `CH` chanfrein], coin, coin opposé | `RECTANGLE R 5 0,0 80,50` |
| `CERCLE` | centre, rayon (ou `D` diamètre) ; `2P`, `3P` | `CERCLE 40,25 8` |
| `ARC` | 3 points ; ou `CE` centre, départ, fin | `ARC CE 0,0 10,0 0,10` |
| `POLYGONE` | nombre de côtés, centre, `I` inscrit / `C` circonscrit, rayon | `POLYGONE 6 0,0 I 15` |
| `ELLIPSE` | centre, extrémité du 1er axe, longueur du 2e demi-axe | |
| `SPLINE` | points, Entrée pour finir (`C` pour fermer) | |
| `ELEV` | hauteur Z des prochains profils | `ELEV 20` |
| `DECALER` | distance, objet, point du côté voulu | `DECALER 3 $c 100,100` |

Un profil **fermé** (POLYLIGNE avec `C`, RECTANGLE, CERCLE, POLYGONE) donne un solide ; ouvert, une surface.

### Solides à partir de profils
| Commande | Réponses | Exemple |
|---|---|---|
| `EXTRUSION` | profils, hauteur (négative = vers le bas) ; options `A` angle de dépouille (avant la hauteur), `D` direction (2 points), `T` trajectoire (`$chemin`) | `EXTRUSION $p 10` · `EXTRUSION $p A 5 20` |
| `REVOLUTION` | profils, axe : `X`, `Y`, `Z` (axes passant par l'origine) ou 2 points, angle (360 = tour complet) | `REVOLUTION $pr Y 360` |
| `BALAYAGE` | profils, trajectoire | `BALAYAGE $section $helice` |
| `LISSAGE` | sections dans l'ordre (à des hauteurs différentes, voir ELEV), `L` lisse ou `R` réglée | `LISSAGE $bas,$haut L` |
| `APPUYERTIRER` | face (`$nom:haut`…), distance (négative = enfoncer) | `APPUYERTIRER $bloc:haut 5` |

### Booléens et finitions
| Commande | Réponses | Exemple |
|---|---|---|
| `UNION` | solides (au moins 2) | `UNION $a,$b,$c` |
| `SOUSTRACTION` | solides à garder, puis solides à enlever | `SOUSTRACTION $plaque $trou1,$trou2` |
| `INTERSECT` | solides | `INTERSECT $a,$b` |
| `RACCORDBORD` | [`R` rayon], arêtes (`$nom:verticales`…) — rayon d'abord | `RACCORDBORD R 3 $plaque:verticales` |
| `CHANFREINBORD` | [`D` distance], arêtes | `CHANFREINBORD D 1 $plaque:haut` |
| `COQUE` | solide, faces à ouvrir (puis `""`), épaisseur | `COQUE $boite $boite:haut "" 2` |
| `PERCAGE` | face à percer, centres des trous (sur cette face), `""` pour percer ; avant les centres : `T` type (`PA` passage, `L` lamé, `F` fraisé, `TA` taraudé, `I` insert ; lamé M6 par défaut), `TA` taille (`M3`…`M20`), `P` profondeur (0 = débouchant), `DI` diamètre libre | `PERCAGE $plaque:haut T PA TA M4 15,15 85,15 ""` |
| `TEXTE3D` | texte, [`H` hauteur, `P` profondeur, `PO` police, `R` rotation], centre du texte ; ou `G` graver / `E` embosser puis face `$nom:x,y,z` | `TEXTE3D "XYL" H 8 P 1 G $plaque:50,30,8` |

### Déplacer, copier, répéter
| Commande | Réponses | Exemple |
|---|---|---|
| `DEPLACER` / `DEPLACER3D` | objets, point de base, destination | `DEPLACER $a 0,0,0 0,0,20` |
| `COPIER` | objets, point de base, destination | `copie = COPIER $a 0,0,0 50,0,0` |
| `ROTATION` | objets, centre, angle (autour de Z) | `ROTATION $a 0,0 45` |
| `ROTATION3D` | objets, point de l'axe, `X`/`Y`/`Z` (ou 2e point), angle | `ROTATION3D $a 0,0,0 X 90` |
| `MIROIR3D` | objets, plan `XY`/`YZ`/`ZX` puis un point du plan (ou 3 points), effacer la source `O`/`N` | `MIROIR3D $a YZ 0,0,0 N` |
| `ECHELLE` | objets, point de base, facteur | `ECHELLE $a 0,0,0 2` |
| `COUPE` | solides, plan `XY`/`YZ`/`ZX` puis un point du plan, point du côté à garder (Entrée = garder les deux) | `COUPE $a XY 0,0,5 0,0,10` |
| `RESEAU3D` | objets, `R` rectangulaire : colonnes X, rangées Y, niveaux Z, puis écarts (un par direction > 1) ; `P` polaire : centre, axe, nombre, angle, rotation `O`/`N` | `RESEAU3D $plot R 4 2 1 25 25` |
| `RESEAURECT` / `RESEAUPOLAIRE` | réseaux 2D (même logique) | `RESEAUPOLAIRE $trou 0,0 6 360` |
| `EFFACER` | objets | `EFFACER $aide` |

### Apparence, vues, fichiers
| Commande | Réponses | Exemple |
|---|---|---|
| `COULEUR` | objets, couleur (`rouge`, `bleu`, `vert`, `jaune`, `orange`, `violet`, `noir`, `blanc`, `gris`, `#RRGGBB`, `DUCALQUE`) | `COULEUR $capot #2a9d8f` |
| `NOMOBJET` | objet, nom (nom affiché et nom de l'objet dans le 3MF) | `NOMOBJET $capot "Capot avant"` |
| `VUE` | `Dessus`, `Face`, `Droite`, `ISOSE`, `ISOSO`… | `VUE ISOSE` |
| `ZOOM` | `E` étendu | `ZOOM E` |
| `NOUVEAU` | — (nouveau dessin vide) | |
| `CLASSEIFC` | objets, classe BIM : `Mur`, `Dalle`, `Poteau`, `Poutre`, `Toiture`, `Porte`, `Fenetre`, `Escalier`, `Garde-corps`, `Revetement`, `Fondation`, `Ossature`, `Plaque`, `Mobilier`, `Generique` ou `AU` (automatique d'après le nom, le calque et la forme) | `CLASSEIFC $plaque Dalle` |
| `EXPORTSTL` / `EXPORT3MF` | — (exporte les solides ; le contrôle d'imprimabilité est fait) | |
| `EXPORTIFC` | — (exporte les solides en IFC4 pour un logiciel BIM : murs, dalles, poteaux… avec calques, matériaux, dimensions) | |

### Bibliothèques de symboles et pièces 3D

Les bibliothèques (symboles CVC, électricité, plomberie, pièces 3D STEP/STL…) sont gardées sur
l'ordinateur. Avec la connexion MCP, l'outil `xylform_bibliotheque` les liste et donne la fiche de
chaque symbole (variantes, taille, 2D/3D, hauteur de pose) ; sinon `BIBLIO` ouvre la palette.

- `INSERERSYMBOLE nom` puis les points d'insertion (plusieurs poses, `""` pour terminer). Le nom
  est celui de la bibliothèque (« Bibliothèque › Nom », le nom seul s'il est unique, ou le nom de
  bloc d'une variante). Avant un point, options : `R` angle (rotation), `H` hauteur Z en mm,
  `E` échelle, `V` variante (« 230V, HB » ou nom de bloc), `M` coller au mur (bascule).
  Les pièces 3D deviennent des solides indépendants (nommables, à soustraire, exporter…).
- `BIBLIOAJOUTER objets point_de_base nom="…" onglet="…" groupe="…" motscles="…" hauteur=…` :
  crée un symbole (2D et/ou pièces 3D) dans « Mes symboles ».
- `BIBLIOIMPORT fichier="C:\…\biblio.dwg"` (DWG, DXF ou .xlib) et
  `BIBLIODOSSIER dossier="C:\…\Pièces"` (STEP, IGES, STL, 3MF, OBJ, DWG, DXF ; `nom=`, `onglet=`).
- `BIBLIOREMPLACER nouveau_nom objets` (symboles posés à remplacer, position gardée),
  `BIBLIOREDEFINIR nom objets point_de_base`, `BIBLIONOMENCLATURE resultat=CSV` (quantités posées),
  `BIBLIOEXPORT nom` (.xlib).

Exemple (bibliothèques) :

```
cube = BOITE 0,0,0 40,40,40
BIBLIOAJOUTER $cube 0,0,0 nom="Bloc essai" groupe="Essais" motscles="test, cube" hauteur=100
EFFACER $cube
p = INSERERSYMBOLE "Mes symboles › Bloc essai" R 90 H 250 1000,0 ""
t = CYLINDRE 980,20,240 5 60
SOUSTRACTION $p $t   ; une pièce posée est un solide comme les autres
INSERERSYMBOLE "Bloc essai" 2000,0 3000,0 ""
```

Les changements des bibliothèques (ajout, import) restent sur l'ordinateur : `xylform_annuler`
n'annule que le dessin.

### Bassins et composants techniques (Xylform CAD ≥ 1.37)

Un composant est un solide avec un identifiant unique (`XC-…`), des propriétés techniques
(référence, fabricant, DN, débit, puissance, prix, catégorie, champs libres) et des points de
raccordement (position, direction sortante, DN, nature : `eau`, `entree`, `sortie`, `air`…). Deux
points se raccordent s'ils ont le même DN et des natures accordées (sortie → entrée). Les
équipements de bassin et les raccords PVC de PIECES en ont déjà ; `POINTRACCORD` en ajoute à
n'importe quel solide.

| Commande | Réponses | Exemple |
|---|---|---|
| `EQUIPBASSIN` | équipement (`Bonde`, `Skimmer`, `Buse`, `Pompe`, `Filtre`, `UV`, `Diffuseur`, `PompeAir`), cotes `clé=valeur` (pompe : `Q` débit m³/h, `W` puissance, `dna` / `dnr` DN aspiration / refoulement), point d'insertion, rotation autour de Z | `pompe = EQUIPBASSIN Pompe Q=12 W=550 0,0,0 0` |
| `MODIFCOMPOSANT` | équipement, nouvelles cotes `clé=valeur` (reconstruit à la même place) | `MODIFCOMPOSANT $pompe Q=15` |
| `POINTRACCORD` | face (`$nom:droite`…) ou `Point` puis solide, position et direction `+X`…`-Z` ; DN ; nature `Eau`, `Entree`, `Sortie`, `Air`, `Electrique` ; nom du point | `POINTRACCORD Point $bloc 5100,50,50 +X 40 Sortie refoulement` |
| `RACCORDER` | composant à déplacer, son point, composant fixe, son point, rotation autour de l'axe | `RACCORDER $filtre entree $pompe refoulement 0` |
| `ASSEMBLERAUTO` | composants, composant de base (fixe) ; les autres se raccordent par leurs points libres de même DN | `ASSEMBLERAUTO $pompe,$filtre,$uv $pompe` |
| `RELIERTUYAU` | premier composant, son point, second composant, son point (tube PVC à angles droits) | `RELIERTUYAU $uv sortie $buse entree` |
| `PROPTECH` | composants, puis `reference=` `fabricant=` `dn=` `debit=` `puissance=` `prix=` `categorie=` `champs="Nom=valeur ; Nom2=valeur"` | `PROPTECH $pompe reference=P-12 fabricant=Générique prix=420 categorie=Pompage` |
| `CATEGORIES` | `Nouvelle` nom couleur champs (séparés par `;`), `Supprimer` nom, `Lister` | `CATEGORIES Nouvelle Filtration #2a9d8f "Média ; Volume"` |
| `RELATION` | `Ajouter` / `Retirer` : objet de départ, objet d'arrivée, type ; `Lister` : composant | `RELATION Ajouter $pompe $filtre alimente` |
| `ECLATER` | `Eclater` : pièces, écartement, `Radial` / `Vertical` ; `Retablir` | `ECLATER Eclater $pompe,$filtre,$uv 0.6 Radial` · `ECLATER Retablir` |
| `BASSIN` | `Rectangle` coin (haut des parois), longueur, largeur ; `Rond` centre, Ø ; `Contour` polyligne fermée ; puis profondeur, épaisseur des parois, du fond | `bassin = BASSIN Rectangle 0,-6000,0 4000 2500 1200 200 200` |
| `EAU` | `Remplir` bassin, niveau z ; `Bilan` (volume, temps de renouvellement) ; `Animation` `Marche`/`Arret` ; `Circulation`, `Bulles` | `EAU Remplir $bassin -200` · `EAU Bilan` |
| `LISTECOMPOSANTS` | `Lister`, `Csv` ou `Json` (fichier) | `LISTECOMPOSANTS Lister` |

## 5. Exemple complet

```
; Support d'étagère 60 × 40 × 5 mm, deux trous de vis M4, angles arrondis
plaque = BOITE 0,0,0 60,40,5
RACCORDBORD R 4 $plaque:verticales
equerre = BOITE 0,0,0 5,40,35
UNION $plaque,$equerre
t1 = CYLINDRE 35,12,-1 2.2 7
t2 = CYLINDRE 35,28,-1 2.2 7
SOUSTRACTION $plaque $t1,$t2
CHANFREINBORD D 0.5 $plaque:haut
VUE ISOSE
ZOOM E
```

## 6. En cas d'erreur

Xylform CAD renvoie un compte rendu ligne par ligne : numéro de ligne, raison de l'erreur et
question en attente (avec ses options entre crochets). Corrige seulement la ligne en cause et les
suivantes, en suivant l'ordre des questions indiqué. Une ligne qui prend une valeur par défaut est
signalée (« Valeur par défaut … prise ») : ajoute la valeur manquante si ce n'est pas voulu.

### Implanter un logement (électricité, ventilation, chauffage)

Avec le module métier, les pièces se créent avec `LOCAL` (nom et usage : séjour, chambre,
cuisine, salle de bains, WC, bureau, circulation, cellier, garage). L'outil
`xylform_implantation` (ou la commande `IMPLANTATION`) donne alors pour chaque pièce son aire, son
contour, ses ouvertures et la liste des équipements à poser : nombre minimal, hauteur de pose en mm,
emplacement conseillé et mots à chercher avec `xylform_bibliotheque` (prises, points lumineux,
commandes, RJ45, TV, sortie 32 A, prises spécialisées, DAAF, bouches VMC, entrées d'air, émetteurs),
puis les exigences du logement (tableau, DAAF, 3 circuits spécialisés, prises TV et RJ45). Il
indique aussi ce qui est déjà posé et ce qui manque : rappelez-le après la pose pour contrôler
(`controle_seul=true` pour ne lister que les manques). Sans pièce dans le dessin,
`usage="cuisine" surface=9` donne les règles d'un usage. Règles usuelles résumées, à vérifier
avec les textes en vigueur.

Démarche conseillée : `xylform_implantation`, puis pour chaque équipement `xylform_bibliotheque`
recherche="…" (les mots cherchés commencent des mots du nom, du type, des variantes ou des
mots-clés : « pac » ne trouve pas « compact »), puis `INSERERSYMBOLE "Bibliothèque › Nom" H hauteur
points ""`, et de nouveau `xylform_implantation` pour vérifier.

Sur un plan d'architecte ouvert (DWG/DXF), `DETECTERPLAN "" G` reconnaît murs, portes, fenêtres et
pièces (noms lus sur le plan) sans rien dessiner à la main, et `IMPLANTERAUTO T` pose d'un coup ce
qui manque dans chaque pièce (`E` : électricité seule, `C` : CVC seule). L'IA peut ensuite affiner
les emplacements avec `xylform_implantation` et `INSERERSYMBOLE`.
