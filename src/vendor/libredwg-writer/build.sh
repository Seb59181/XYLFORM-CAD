#!/bin/sh
# Reconstruit xydwg.mjs / xydwg.wasm (écriture DWG 2000) à partir des sources de LibreDWG.
# Prérequis : emsdk actif (emcc dans le PATH) ; LIBREDWG = dossier des sources de LibreDWG
# (https://github.com/LibreDWG/libredwg ou sa copie https://github.com/mlightcad/libredwg-web,
# version utilisée : commit 014fa3d19e0f0728400d27820d2322d057322050 du 5 décembre 2026).
set -e
: "${LIBREDWG:?indiquer le dossier des sources de LibreDWG dans LIBREDWG}"
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mktemp -d)
# copie des sources : les chaînes de description qui nomment des produits commerciaux sont
# neutralisées (sans effet sur l'écriture ; seul le DXF binaire, inutilisé ici, n'est plus reconnu)
mkdir -p "$OUT/src"
cp -r "$LIBREDWG/src" "$LIBREDWG/include" "$LIBREDWG/programs" "$OUT/src/"
find "$OUT/src" -type f \( -name "*.c" -o -name "*.h" -o -name "*.in" -o -name "*.inc" -o -name "*.spec" \) -exec sed -i -E \
  's/Auto(CAD) Binary DXF/Neutral Binary DXF/g; s/Auto(CAD)/\1/g; s/Auto(desk)/Vendor/g; s/VAACIMAGEINV(E)NTORY/VAACIMAGEINVNTORY/g' {} +
LIBREDWG="$OUT/src"
for f in "$LIBREDWG"/src/*.c; do
  b=$(basename "$f" .c)
  case $b in in_json|out_json|out_geojson) continue ;; esac
  emcc -Oz -DHAVE_CONFIG_H -DNDEBUG -I"$HERE" -I"$LIBREDWG/src" -I"$LIBREDWG/include" -w -c "$f" -o "$OUT/$b.o"
done
emcc -Oz -DHAVE_CONFIG_H -I"$HERE" -I"$LIBREDWG/src" -I"$LIBREDWG/include" -w -c "$HERE/xydwg.c" -o "$OUT/xydwg.o"
emcc -Oz "$OUT"/*.o -o "$HERE/xydwg.mjs" -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sEXPORTED_FUNCTIONS=_xy_dxf_to_dwg -sEXPORTED_RUNTIME_METHODS=FS,ccall \
  -sFORCE_FILESYSTEM=1 -sSTACK_SIZE=4MB
rm -rf "$OUT"
