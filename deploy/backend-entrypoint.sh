#!/bin/sh
set -eu
umask 077

if [ "$(id -u)" = 0 ]; then
  install -d -o node -g node -m 0700 /var/data/backups
  install -d -o node -g node -m 0755 /var/data/uploads
  # A fresh installation has its own empty disk. Never populate it with the
  # original shop's tracked uploads. Existing deployments keep their behavior.
  case "${STORE_INSTANCE_MODE:-legacy}" in
    legacy) cp -an /opt/store-legacy-uploads/. /var/data/uploads/ ;;
    fresh) ;;
    *) echo 'STORE_INSTANCE_MODE debe ser legacy o fresh.' >&2; exit 1 ;;
  esac
  chown -R node:node /var/data/uploads
  exec gosu node "$@"
fi

exec "$@"
