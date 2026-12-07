#!/bin/sh
# Vydel — garde-fou de version (1.99.41).
#
# La boucle de mise à jour de la 1.99.38 venait d'un oubli : APP_VER était
# resté à "1.99.36-app" dans js/app.js alors que la méta et le CACHE étaient
# à 1.99.38. Ce script vérifie que le numéro de version est le même
# partout avant une mise en ligne, et refuse de passer sinon.
#
# Usage : sh scripts/check-version.sh [version-attendue]
#   sans argument, il lit la version trouvée dans le code et vérifie
#   seulement qu'elle est unique et présente aux 4 endroits ;
#   avec un argument (ex. sh scripts/check-version.sh 1.99.41-app),
#   il vérifie aussi que c'est bien celle-là.
# Sortie 0 si tout concorde, 1 sinon. Ne touche à aucun fichier.
set -eu
cd "$(dirname "$0")/.."

fail=0
vers=$(grep -hoE '1\.99\.[0-9]+-app' js/app.js index.html sw.js README.md | sort -u || true)
count=$(printf '%s\n' "$vers" | grep -c . || true)
if [ "$count" -ne 1 ]; then
  echo "ERREUR : plusieurs versions trouvées dans js/app.js, index.html, sw.js, README.md :"
  printf '%s\n' "$vers"
  fail=1
fi
ver=$(printf '%s\n' "$vers" | head -n 1)
if [ $# -ge 1 ] && [ "$ver" != "$1" ]; then
  echo "ERREUR : version trouvée ($ver) différente de la version attendue ($1)."
  fail=1
fi

check() { # $1 = description, $2 = fichier, $3 = motif exact attendu
  if ! grep -qF "$3" "$2"; then
    echo "ERREUR : $1 introuvable dans $2 (attendu : $3)"
    fail=1
  fi
}
check "APP_VER" js/app.js "var APP_VER = \"$ver\";"
check "enregistrement du service worker" js/app.js "./sw.js?v=$ver"
check "méta tournee-version" index.html "tournee-version\" content=\"$ver\""
check "CACHE du service worker" sw.js "tournee-shell-$ver"

if [ "$fail" -ne 0 ]; then
  echo "ÉCHEC : version incohérente — corriger avant toute mise en ligne."
  exit 1
fi
echo "OK : version $ver partout (APP_VER, méta, CACHE, sw.js?v=, ?v=, README)."
