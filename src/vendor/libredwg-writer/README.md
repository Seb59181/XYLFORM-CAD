# Écriture DWG (LibreDWG)

`xydwg.wasm` / `xydwg.mjs` convertissent un DXF 2000 (produit par `src/io/dxf2000.ts`) en DWG 2000
(AC1015). Ils sont compilés en WebAssembly depuis **LibreDWG**, distribué sous licence
**GPL-3.0-or-later** (https://www.gnu.org/software/libredwg/) ; `xydwg.c` (point d'entrée) et
`config.h` sont sous la même licence. Reconstruction : `build.sh` (voir l'en-tête du script).

Le module n'est chargé qu'au premier enregistrement DWG.
