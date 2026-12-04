#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")/.."
compose=(docker compose -p cezeos)
image=$("${compose[@]}" config --images region)
if [[ "$image" != cezeos-region:dev ]]; then
  printf '%s\n' 'Этот скрипт рассчитан на текущую установку CeZeOs с образом cezeos-region:dev.' >&2
  exit 1
fi

container=$("${compose[@]}" ps -q region)
if [[ -z "$container" ]]; then
  printf '%s\n' 'Контейнер CeZeOs не запущен.' >&2
  exit 1
fi

stamp=$(date -u +%Y%m%d%H%M%S)
rollback="cezeos-region:before-$stamp"
docker image tag "$(docker inspect --format '{{.Image}}' "$container")" "$rollback"
"${compose[@]}" exec -T region node operator.mjs backup "/data/backups/before-hotfix-$stamp.sqlite"
"${compose[@]}" build region

up() {
  "${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 80 region
}

smoke() {
  "${compose[@]}" exec -T region node -e '
(async () => {
  const base = "http://127.0.0.1:" + process.env.CEZEOS_PORT;
  for (const [path, expected] of [["/", "geo.aquamarinemessenger.pw"], ["/santa", "Тайный Санта"]]) {
    const response = await fetch(base + path);
    if (!response.ok || !(await response.text()).includes(expected)) throw new Error("Не прошла проверка " + path);
    console.log("OK " + path);
  }
  const response = await fetch(base + "/api/session", {headers: {host: "cezeos.pw"}});
  if (!response.ok) throw new Error("Не прошла проверка /api/session");
  const {providers} = await response.json();
  console.log("Telegram:", providers.telegram ? "включён" : "не настроен");
})().catch(error => { console.error(error.message); process.exitCode = 1; });
'
}

if ! up || ! smoke; then
  printf '%s\n' 'Новый контейнер не прошёл проверку. Возвращаю предыдущий образ.' >&2
  docker image tag "$rollback" "$image"
  up
  exit 1
fi

