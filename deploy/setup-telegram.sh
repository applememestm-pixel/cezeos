#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")/.."
if [[ ! -t 0 || ! -f .env ]]; then
  printf '%s\n' 'Run this script in an interactive SSH session from an installed CeZeOs checkout.' >&2
  exit 2
fi

umask 077
IFS= read -r -p 'Telegram Login Client ID: ' client_id
IFS= read -rs -p 'Telegram Login Client Secret (hidden): ' client_secret
printf '\n'
if [[ ! "$client_id" =~ ^[0-9]+$ || ! "$client_secret" =~ ^[A-Za-z0-9._~+/=:-]+$ ]]; then
  printf '%s\n' 'Enter the Client ID and Client Secret from BotFather → Login Widget.' >&2
  exit 2
fi

exec 9>.env.telegram.lock
flock -n 9 || { printf '%s\n' 'Another Telegram setup is already running.' >&2; exit 1; }
candidate=$(mktemp .env.telegram.next.XXXXXX)
backup=$(mktemp .env.telegram.previous.XXXXXX)
trap 'rm -f -- "$candidate" "$backup"' EXIT
cp -- .env "$backup"

awk '!/^[[:space:]]*(export[[:space:]]+)?CEZEOS_TELEGRAM_CLIENT_(ID|SECRET)[[:space:]]*=/' .env > "$candidate"
printf '\nCEZEOS_TELEGRAM_CLIENT_ID=%s\nCEZEOS_TELEGRAM_CLIENT_SECRET=%s\n' "$client_id" "$client_secret" >> "$candidate"
unset client_secret client_id
unset CEZEOS_TELEGRAM_CLIENT_ID CEZEOS_TELEGRAM_CLIENT_SECRET

docker compose -p cezeos --env-file "$candidate" config --quiet
mv -- "$candidate" .env
if docker compose -p cezeos up -d --wait --wait-timeout 80 region &&
   docker compose -p cezeos exec -T region node -e '
     const { get } = require("node:http");
     const { CEZEOS_PORT: port, CEZEOS_PUBLIC_ORIGIN: origin,
       CEZEOS_TELEGRAM_CLIENT_ID: id, CEZEOS_TELEGRAM_CLIENT_SECRET: secret } = process.env;

     function request(path) {
       return new Promise((resolve, reject) => {
         const req = get({
           hostname: "127.0.0.1",
           port,
           path,
           headers: { Host: new URL(origin).host },
         }, (res) => {
           let body = "";
           res.setEncoding("utf8");
           res.on("data", (chunk) => { body += chunk; });
           res.on("error", reject);
           res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
         });
         req.on("error", reject);
         req.setTimeout(5000, () => req.destroy(new Error("CeZeOs health check timed out")));
       });
     }

     (async () => {
       if (!id || !secret || !origin) throw Error("Telegram settings did not reach the CeZeOs container");

       const session = await request("/api/session");
       if (session.status !== 200 || !JSON.parse(session.body).providers?.telegram) {
         throw Error("Telegram sign-in is disabled for " + new URL(origin).host);
       }

       const start = await request("/api/auth/telegram/start");
       if (start.status !== 303 || !start.headers.location?.startsWith("https://oauth.telegram.org/auth?")) {
         throw Error("Telegram sign-in could not start (HTTP " + start.status + ")");
       }
     })().catch(error => { console.error(error.message); process.exitCode = 1; });
   '
then
  printf '%s\n' 'Telegram button enabled. Finish one real sign-in in the browser to verify the BotFather settings.'
else
  mv -- "$backup" .env
  docker compose -p cezeos up -d --wait --wait-timeout 80 region
  printf '%s\n' 'Telegram setup failed. Previous service configuration restored.' >&2
  exit 1
fi
