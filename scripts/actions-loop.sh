#!/usr/bin/env bash
# Monitor continuo dentro de GitHub Actions.
#
# El `schedule` de GitHub no es confiable (con */5 llegó a no dispararse nunca), así que una
# corrida del workflow hace el chequeo cada INTERVAL_MIN minutos durante ~LOOP_MINUTES y al
# terminar el workflow se vuelve a disparar solo (ver check.yml).
#
# Cada vuelta: trae el estado de main → npm run check → commitea data/ si cambió → publica la UI.
set -uo pipefail

INTERVAL_MIN="${INTERVAL_MIN:-5}"
LOOP_MINUTES="${LOOP_MINUTES:-340}"   # el job corta a los 355 min: margen para la última vuelta
CHECK_ARGS="${CHECK_ARGS:-}"
ONCE="${ONCE:-false}"
# Vercel Free corta en 100 deploys/día y el estado se commitea en cada vuelta (lastSeen), así que
# la UI se republica sólo si cambió la cartelera (lastChangeAt) o pasaron DEPLOY_EVERY_MIN minutos.
DEPLOY_EVERY_MIN="${DEPLOY_EVERY_MIN:-30}"
last_deploy=0
last_change=""

start=$(date +%s)
deadline=$(( start + LOOP_MINUTES * 60 ))

git config user.name "imax-buyer-bot"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

commit_state() {
  if git diff --quiet -- data/; then
    echo "Sin cambios en data/"
    return 1
  fi
  git add data/
  git commit -q -m "chore(estado): actualizar cartelera IMAX [skip ci]"
  for i in 1 2 3; do
    if git pull -q --rebase --autostash && git push -q; then return 0; fi
    sleep 5
  done
  echo "::warning::No pude pushear el estado (se reintenta en la próxima vuelta)"
  return 1
}

round=0
while :; do
  round=$((round + 1))
  t0=$(date +%s)
  echo "::group::Vuelta $round ($(date -u +%H:%M) UTC)"
  git pull -q --rebase --autostash || echo "::warning::git pull falló"
  # shellcheck disable=SC2086
  timeout 7m npm run --silent check -- $CHECK_ARGS || echo "::warning::npm run check terminó con error (vuelta $round)"
  if [[ "$CHECK_ARGS" != *--dry-run* && "$CHECK_ARGS" != *--test-notify* ]] && commit_state; then
    change=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("data/state.json","utf8")).lastChangeAt ?? "")' 2>/dev/null)
    if [[ "$change" != "$last_change" ]] || (( $(date +%s) - last_deploy >= DEPLOY_EVERY_MIN * 60 )); then
      gh workflow run deploy-ui.yml --ref "${GITHUB_REF_NAME:-main}" && last_deploy=$(date +%s) || echo "deploy-ui no disponible"
      last_change="$change"
    else
      echo "UI sin cambios de cartelera: no se republica (próximo deploy en <= ${DEPLOY_EVERY_MIN} min)"
    fi
  fi
  echo "::endgroup::"

  [[ "$ONCE" == "true" ]] && break
  # Próxima vuelta alineada a INTERVAL_MIN desde el inicio de ésta.
  next=$(( t0 + INTERVAL_MIN * 60 ))
  (( next + 60 > deadline )) && break
  now=$(date +%s)
  (( next > now )) && sleep $(( next - now ))
done
echo "Fin del loop: $round vuelta(s) en $(( ($(date +%s) - start) / 60 )) min"
