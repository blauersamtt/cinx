#!/bin/sh
# Starts the Heimkino server as PUID:PGID (Unraid default 99:100) and gives it access to the GPU.
set -e

PUID="${PUID:-99}"
PGID="${PGID:-100}"

if [ "$(id -u)" = "0" ]; then
  # Group and user with the requested IDs
  if ! getent group "$PGID" >/dev/null 2>&1; then addgroup -g "$PGID" heimkino; fi
  GROUP="$(getent group "$PGID" | cut -d: -f1)"
  if ! getent passwd "$PUID" >/dev/null 2>&1; then
    adduser -D -H -u "$PUID" -G "$GROUP" -s /sbin/nologin heimkino
  fi
  RUNUSER="$(getent passwd "$PUID" | cut -d: -f1)"

  # GPU access: join whatever group owns /dev/dri/* inside this container
  for dev in /dev/dri/renderD* /dev/dri/card*; do
    [ -e "$dev" ] || continue
    gid="$(stat -c %g "$dev")"
    if ! getent group "$gid" >/dev/null 2>&1; then addgroup -g "$gid" "gpu$gid"; fi
    addgroup "$RUNUSER" "$(getent group "$gid" | cut -d: -f1)" 2>/dev/null || true
  done

  mkdir -p "${CONFIG_DIR:-/config}" "${WORK_DIR:-/tmp/heimkino}"
  chown "$PUID:$PGID" "${CONFIG_DIR:-/config}" "${WORK_DIR:-/tmp/heimkino}"
  [ -f "${CONFIG_DIR:-/config}/settings.json" ] && chown "$PUID:$PGID" "${CONFIG_DIR:-/config}/settings.json"
  [ -d "${CONFIG_DIR:-/config}/cache" ] && chown -R "$PUID:$PGID" "${CONFIG_DIR:-/config}/cache"

  exec su-exec "$RUNUSER" "$@"
fi

exec "$@"
