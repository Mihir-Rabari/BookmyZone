#!/bin/sh
# Runs a command inside a private mount namespace where podman works in the restricted authoring sandbox
# (read-only /run, /etc and /var, no conmon on the default path, no cgroup writes, loopback only).
# Not needed on a normal Docker host or CI runner. Usage:
#   infra/sandbox-podman.sh podman build -f backend/Dockerfile -t bmz-backend:test .
# The state directory defaults to /projects/sandbox/.bmz-tools/podman (outside the repo).
set -eu
T="${PODMAN_STATE:-/projects/sandbox/.bmz-tools/podman}"
HELPERS="${PODMAN_HELPERS:-/inner_container/usr/local/lib/podman}"
mkdir -p "$T/tmp"
cat > "$T/containers.conf" <<CONF
[engine]
helper_binaries_dir=["$HELPERS"]
conmon_path=["$HELPERS/conmon"]
cgroup_manager="cgroupfs"
events_logger="file"
runtime="crun"
[containers]
cgroups="disabled"
netns="host"
ipcns="host"
utsns="host"
userns="host"
CONF
inner() {
  mount -t tmpfs tmpfs /run
  mkdir -p /run/lock /run/containers /run/netns /run/etc
  mount -t tmpfs tmpfs /var/lib && mkdir -p /var/lib/containers
  mount -t tmpfs tmpfs /var/tmp
  mount -t tmpfs tmpfs /var/cache && mkdir -p /var/cache/containers
  cp -aL /etc/. /run/etc/ 2>/dev/null || true
  mount --bind /run/etc /etc
  mkdir -p /etc/containers
  echo '{"default":[{"type":"insecureAcceptAnything"}]}' > /etc/containers/policy.json
  echo 'unqualified-search-registries=["docker.io"]' > /etc/containers/registries.conf
  export TMPDIR="$T/tmp" CONTAINERS_CONF="$T/containers.conf"
  export PODMAN_CMD="podman --storage-driver vfs --root $T/root --runroot $T/run --tmpdir $T/tmp"
  cmd="$1"; shift
  if [ "$cmd" = podman ]; then
    exec podman --storage-driver vfs --root "$T/root" --runroot "$T/run" --tmpdir "$T/tmp" "$@"
  fi
  exec "$cmd" "$@"
}
if [ "${1:-}" = "--inner" ]; then shift; inner "$@"; fi
exec unshare -m "$0" --inner "$@"
