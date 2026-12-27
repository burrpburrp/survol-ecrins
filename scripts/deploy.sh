#!/bin/bash
# Mise en ligne sur un serveur, lancée en SSH (ou par une tâche planifiée) :
#   SURVOL_DEST=~/chemin/ecrins SURVOL_DEST_FRANCE=~/chemin/france ~/survol-ecrins-src/scripts/deploy.sh
# Voir docs/DEPLOIEMENT.md.
# GitHub teste et construit le site à chaque envoi, puis le publie sur la branche « site ».
# Ce script ne fait que récupérer cette branche et la copier dans le dossier du site :
# aucun npm ni Node sur le serveur, très peu de mémoire. Aucune clé : le dépôt est public.
#
# Tout le travail est dans une fonction : bash la lit en entier avant de l'exécuter,
# donc le script peut se mettre à jour lui-même pendant qu'il tourne.
set -euo pipefail

main() {
  local here
  here="$(cd "$(dirname "$0")/.." && pwd)"
  # Par défaut, la branche « site » vient du même dépôt que ce script.
  local repo="${SURVOL_REPO:-$(git -C "$here" remote get-url origin)}"
  local site="${SURVOL_SITE:-$HOME/survol-ecrins-site}"
  local dest="${SURVOL_DEST:-$HOME/www/survol-ecrins}"
  local dest_france="${SURVOL_DEST_FRANCE:-$HOME/www/survol-france}"

  # Le script lui-même (branche main), pour la prochaine fois.
  git -C "$here" fetch --quiet origin main && git -C "$here" reset --quiet --hard origin/main || true

  # Le site construit (branche site).
  if [ ! -d "$site/.git" ]; then
    git clone --quiet --depth 1 --branch site "$repo" "$site"
  else
    git -C "$site" fetch --quiet --depth 1 origin site
    git -C "$site" reset --quiet --hard FETCH_HEAD
  fi
  echo "Version : $(git -C "$site" log -1 --format='%s (%cd)' --date=format:'%d/%m/%Y %H:%M')"

  if [ -d "$site/ecrins" ]; then
    # Deux sites construits : ecrins/ et france/. Les deux dossiers ne doivent pas s'emboîter,
    # sinon la copie (qui efface ce qui n'est pas au site) viderait l'autre site.
    case "${dest%/}/" in "${dest_france%/}/"*) echo "SURVOL_DEST est dans SURVOL_DEST_FRANCE : arrêt." >&2; exit 1 ;; esac
    case "${dest_france%/}/" in "${dest%/}/"*) echo "SURVOL_DEST_FRANCE est dans SURVOL_DEST : arrêt." >&2; exit 1 ;; esac
    copy_site "$site/ecrins" "$dest"
    copy_site "$site/france" "$dest_france"
    echo "Sites à jour dans $dest et $dest_france."
  else
    # Ancienne disposition : un seul site à la racine de la branche.
    copy_site "$site" "$dest"
    echo "Site à jour dans $dest."
  fi
}

# Copie un site construit dans son dossier public.
# P data/ : les données déjà présentes dans data/ sur le serveur ne sont jamais effacées.
copy_site() {
  local from="$1" to="$2"
  mkdir -p "$to"
  if command -v rsync >/dev/null; then
    rsync -a --delete --exclude .git --filter='P data/' "$from/" "$to/"
  else
    find "$to" -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf {} +
    tar -C "$from" --exclude=.git -cf - . | tar -C "$to" -xf -
  fi
}

main "$@"
exit
