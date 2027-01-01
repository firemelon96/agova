#!/usr/bin/env bash
# Sets up a business's own domain on the server (ADR-0017 decision 8), next to the other sites:
#   sudo ./domain.sh list              every domain businesses added, and its status
#   sudo ./domain.sh add <domain>      certificate, nginx, then live; safe to run again
#   sudo ./domain.sh remove <domain>   takes nginx's file and the certificate away again
# Run from the folder holding compose.yml and .env.production (/opt/kumpas).
#
# "add" goes on only for a domain a business has verified. It writes one nginx file of its own and
# touches no other. nginx reloads only when `nginx -t` passes; if not, the file is put back as it
# was, so the other sites keep running.
set -euo pipefail

cd "$(dirname "$0")"
ENV_FILE=.env.production
LOG_FILE=domains.log
NGINX_ETC="${NGINX_ETC:-/etc/nginx}"
WEBROOT="${WEBROOT:-/var/www/certbot}"
LETSENCRYPT="${LETSENCRYPT:-/etc/letsencrypt}"

usage() {
  echo "Usage: sudo ./domain.sh list | add <domain> | remove <domain>" >&2
  exit 2
}

say() { echo "domain: $*"; }
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >>"$LOG_FILE"; }
fail() {
  say "$1" >&2
  log "$ACTION $DOMAIN failed: $1"
  exit 1
}
setting() { grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true; }
# Kumpas's own command, in the running API container.
kumpas() { docker compose --env-file "$ENV_FILE" exec -T api node dist/domain.js "$@" </dev/null; }

ACTION="${1:-}"
DOMAIN="${2:-}"
[ -f "$ENV_FILE" ] && [ -f compose.yml ] || { say "run it from /opt/kumpas" >&2; exit 1; }
[ "$(id -u)" = 0 ] || { say "run it with sudo" >&2; exit 1; }

if [ "$ACTION" = list ] && [ $# -eq 1 ]; then
  kumpas list
  exit
fi
[ $# -eq 2 ] || usage
[ "$ACTION" = add ] || [ "$ACTION" = remove ] || usage
# It goes into file names and nginx's settings: letters, digits, dots and hyphens only.
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || {
  say "write the domain as example.com, in small letters" >&2
  exit 2
}
[[ "$DOMAIN" != www.* ]] || { say "leave out www: it is added by itself" >&2; exit 2; }

# One at a time.
exec 9>.domain.lock
flock -n 9 || { say "another domain is being set up" >&2; exit 1; }

# Next to Kumpas's own file, whose log format it uses; "zz" so that nginx reads it after that one,
# and so that it is never the site for unknown names.
MAIN="$(grep -lE '^[[:space:]]*log_format kumpas ' "$NGINX_ETC"/conf.d/*.conf "$NGINX_ETC"/sites-enabled/* 2>/dev/null | head -n 1 || true)"
[ -n "$MAIN" ] || fail "Kumpas's own nginx file was not found in $NGINX_ETC"
SITE="$(dirname "$MAIN")/zz-kumpas-$DOMAIN.conf"
# Marks the certificates made here: no other is ever changed or deleted.
MARK="$LETSENCRYPT/kumpas-domains/$DOMAIN"
BEFORE="$(mktemp)"
CURL_SAID="$(mktemp)"
trap 'rm -f "$BEFORE" "$CURL_SAID"' EXIT
HAD_SITE=false
if [ -f "$SITE" ]; then
  HAD_SITE=true
  cat "$SITE" >"$BEFORE"
fi

# Reloads nginx if its settings are right; if not, puts this domain's file back and stops.
reload() {
  if nginx -t && systemctl reload nginx; then return 0; fi
  if [ "$HAD_SITE" = true ]; then cat "$BEFORE" >"$SITE"; else rm -f "$SITE"; fi
  if nginx -t 2>/dev/null; then
    systemctl reload nginx || true
    fail "nginx refused the change: it was undone, and nginx runs as before"
  fi
  fail "nginx's settings were already wrong before this change: run 'nginx -t' and fix that first"
}

# The names other files of nginx already answer for, among those given ("*.example.com" and
# ".example.com" included). Reads nginx's own list of its settings, which names each file.
taken() {
  nginx -T 2>/dev/null | awk -v site="$SITE" -v wanted="$*" '
    BEGIN { n = split(wanted, want, " ") }
    /^# configuration file / { file = $4; sub(/:$/, "", file); inside = 0; next }
    file == site { next }
    {
      sub(/#.*/, "")
      gsub(/[;{}]/, " & ")
      m = split(tolower($0), word, " ")
      for (i = 1; i <= m; i++) {
        w = word[i]
        gsub(/["\047]/, "", w)
        if (w == "server_name") { inside = 1; continue }
        if (w == ";") inside = 0
        if (!inside) continue
        for (j = 1; j <= n; j++) {
          end = w
          sub(/^\*/, "", end)
          covers = substr(end, 1, 1) == "." && length(want[j]) > length(end) &&
            substr(want[j], length(want[j]) - length(end) + 1) == end
          if (w == want[j] || w == "." want[j] || covers) print want[j] " (in " file ")"
        }
      }
    }' | sort -u
}

if [ "$ACTION" = remove ]; then
  if [ "$HAD_SITE" = false ] && [ ! -f "$MARK" ]; then
    fail "this script never set $DOMAIN up here: nothing was removed"
  fi
  kumpas unused "$DOMAIN" || fail "nothing was removed"
  if [ "$HAD_SITE" = true ]; then
    rm -f "$SITE"
    reload
  fi
  if [ -f "$MARK" ]; then
    if nginx -T 2>/dev/null | grep -F "$LETSENCRYPT/live/$DOMAIN/" >/dev/null; then
      fail "another site uses this certificate, so it was kept"
    fi
    if [ -d "$LETSENCRYPT/live/$DOMAIN" ]; then
      certbot delete --non-interactive --cert-name "$DOMAIN" || fail "the certificate was not deleted"
    fi
    rm -f "$MARK"
  fi
  log "remove $DOMAIN done"
  say "done: $DOMAIN is no longer set up here"
  exit 0
fi

nginx -t 2>/dev/null || fail "nginx's settings are already wrong: run 'nginx -t' and fix that first"

say "1/4 checking its records"
NAMES="$(kumpas check "$DOMAIN")" || fail "it can't be set up yet"
CERT_NAMES=()
SERVER_NAMES=""
while IFS= read -r name; do
  [ "$name" = "$DOMAIN" ] || [ "$name" = "www.$DOMAIN" ] || fail "Kumpas answered with an unexpected name"
  CERT_NAMES+=(-d "$name")
  SERVER_NAMES="$SERVER_NAMES $name"
done <<<"$NAMES"

# shellcheck disable=SC2086 # one word per name
TAKEN="$(taken $SERVER_NAMES)"
[ -z "$TAKEN" ] || fail "another site on this server already uses it: $(tr '\n' ' ' <<<"$TAKEN")"
if [ ! -f "$MARK" ] && { [ -e "$LETSENCRYPT/live/$DOMAIN" ] || [ -e "$LETSENCRYPT/renewal/$DOMAIN.conf" ]; }; then
  fail "a certificate for it is already here, not made by this script: check what uses it (certbot certificates)"
fi

PORT="$(setting KUMPAS_WEB_PORT)"
PORT="${PORT:-3100}"
[[ "$PORT" =~ ^[0-9]+$ ]] || fail "KUMPAS_WEB_PORT is not a number"

http_site() {
  cat <<EOF
# A business's own domain (ADR-0017 decision 8). Written by domain.sh: change it there.
server {
    listen 80;
    listen [::]:80;
    server_name$SERVER_NAMES;
    access_log /var/log/nginx/kumpas.access.log kumpas;
    error_log /var/log/nginx/kumpas.error.log crit;

    location /.well-known/acme-challenge/ {
        root $WEBROOT;
    }
    location / {
        return 301 https://\$host\$request_uri;
    }
}
EOF
}

# As nginx/kumpas.conf, whose comments say why. Here \$host is one of the names above: the web app
# needs to know which.
https_site() {
  cat <<EOF

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name$SERVER_NAMES;

    ssl_certificate     $LETSENCRYPT/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key $LETSENCRYPT/live/$DOMAIN/privkey.pem;

    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_tickets off;
    server_tokens off;

    access_log /var/log/nginx/kumpas.access.log kumpas;
    error_log /var/log/nginx/kumpas.error.log crit;

    # Guests send forms, never files.
    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Forwarded-Port 443;
        proxy_set_header Forwarded "";
        proxy_read_timeout 60s;
        # Browsers keep "HTTPS only" for a day, not Kumpas's year: the business may take its
        # domain elsewhere. Here, so that it holds for images, scripts and redirects too.
        proxy_hide_header Strict-Transport-Security;
        add_header Strict-Transport-Security "max-age=86400" always;
    }
}
EOF
}

say "2/4 getting the certificate"
if [ ! -f "$LETSENCRYPT/live/$DOMAIN/fullchain.pem" ]; then
  # Port 80 first: Let's Encrypt asks for a file there.
  http_site >"$SITE"
  reload
fi
mkdir -p "$WEBROOT" "$(dirname "$MARK")"
touch "$MARK"
# Kept until near its end when run again; certbot renews it by itself and then reloads nginx.
if ! certbot certonly --non-interactive --webroot -w "$WEBROOT" --cert-name "$DOMAIN" \
  --keep-until-expiring --expand --deploy-hook 'nginx -t && systemctl reload nginx' \
  "${CERT_NAMES[@]}"; then
  if [ "$HAD_SITE" = false ]; then
    rm -f "$SITE"
    nginx -t 2>/dev/null && systemctl reload nginx
  fi
  [ -e "$LETSENCRYPT/live/$DOMAIN" ] || rm -f "$MARK"
  fail "no certificate: read certbot's message above, then run this again"
fi

say "3/4 turning the address on in nginx"
{ http_site; https_site; } >"$SITE"
reload
# nginx goes on answering with its old settings for a moment after a reload, so a wrong certificate
# at first is normal: asked again for about 20 seconds before giving up.
answers() {
  local try
  for try in {1..10}; do
    if curl -sS --max-time 15 -o /dev/null --resolve "$1:443:127.0.0.1" "https://$1/" 2>"$CURL_SAID"; then
      return 0
    fi
    [ "$try" = 10 ] || sleep 2
  done
  cat "$CURL_SAID" >&2
  return 1
}
for name in $SERVER_NAMES; do
  # Any answer over a valid certificate will do: Kumpas shows the website only once it is live.
  answers "$name" || fail "https://$name does not answer: the domain was not made live"
done

say "4/4 making it live"
kumpas live "$DOMAIN" || fail "Kumpas did not make it live"
log "add $DOMAIN done"
say "done: open https://$DOMAIN in a minute to check it"
