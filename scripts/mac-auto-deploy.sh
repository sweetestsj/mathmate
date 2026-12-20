#!/usr/bin/env bash
set -euo pipefail

# Preserve caller-provided docker binary when already on PATH (e.g., mocked PATH in tests),
# then ensure Homebrew/system paths are exported for minimal launchd environments.
DOCKER_BIN="$(command -v docker 2>/dev/null || true)"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
if [[ -z "${DOCKER_BIN}" ]]; then
  DOCKER_BIN="$(command -v docker 2>/dev/null || true)"
fi

REPO_DIR="${MATHMATE_DIR:-${HOME}/projects/mathmate}"
LOCK_DIR="${MATHMATE_LOCK_DIR:-/tmp/mathmate-autodeploy.lock}"

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

release_lock() {
  if [[ -d "${LOCK_DIR}" ]]; then
    local owner_pid=""
    owner_pid="$(cat "${LOCK_DIR}/pid" 2>/dev/null || true)"
    if [[ "${owner_pid}" == "$$" ]]; then
      rm -rf "${LOCK_DIR}"
    fi
  fi
}

acquire_lock() {
  if mkdir "${LOCK_DIR}" 2>/dev/null; then
    echo "$$" > "${LOCK_DIR}/pid" || {
      rm -rf "${LOCK_DIR}"
      return 1
    }
    trap 'release_lock' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    return 0
  fi

  local existing_pid=""
  if [[ -f "${LOCK_DIR}/pid" ]]; then
    existing_pid="$(cat "${LOCK_DIR}/pid" 2>/dev/null || true)"
  fi

  if [[ "${existing_pid}" =~ ^[0-9]+$ ]] && ! kill -0 "${existing_pid}" 2>/dev/null; then
    log "Removing stale lock held by dead PID ${existing_pid}."
    rm -rf "${LOCK_DIR}"
    if mkdir "${LOCK_DIR}" 2>/dev/null; then
      echo "$$" > "${LOCK_DIR}/pid" || {
        rm -rf "${LOCK_DIR}"
        return 1
      }
      trap 'release_lock' EXIT
      trap 'exit 130' INT
      trap 'exit 143' TERM
      return 0
    fi
  fi

  log "Another auto-deploy run is already active (lock: ${LOCK_DIR}${existing_pid:+, pid: ${existing_pid}}); skipping."
  return 1
}

if ! acquire_lock; then
  exit 0
fi

if [[ ! -d "${REPO_DIR}" || ! -e "${REPO_DIR}/.git" ]]; then
  log "Repository not found at ${REPO_DIR}; skipping."
  exit 0
fi

if [[ -z "${DOCKER_BIN}" ]] || ! "${DOCKER_BIN}" info >/dev/null 2>&1; then
  log "Docker daemon is not ready yet; skipping."
  exit 0
fi

cd "${REPO_DIR}"

git fetch origin main --quiet

LOCAL_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse origin/main)"

if [[ "${LOCAL_SHA}" == "${REMOTE_SHA}" ]]; then
  exit 0
fi

log "Update detected: ${LOCAL_SHA} -> ${REMOTE_SHA}. Pulling and redeploying..."
git pull --ff-only origin main
"${DOCKER_BIN}" compose up -d --build --force-recreate
NEW_SHA="$(git rev-parse HEAD)"
log "Deploy complete: now at ${NEW_SHA}."
