#!/usr/bin/env bash
set -euo pipefail
unset CDPATH

# Preserve caller-provided docker binary when already on PATH (e.g., mocked PATH in tests),
# then ensure Homebrew/system paths are exported for minimal launchd environments.
DOCKER_BIN="$(command -v docker 2>/dev/null || true)"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
if [[ -z "${DOCKER_BIN}" ]]; then
  DOCKER_BIN="$(command -v docker 2>/dev/null || true)"
fi

REPO_DIR="${MATHMATE_DIR:-${HOME}/projects/mathmate}"
LOCK_DIR="${MATHMATE_LOCK_DIR:-/tmp/mathmate-autodeploy.lock}"
RECLAIM_DIR="${LOCK_DIR}.reclaim"
HOLDING_LOCK=0
HOLDING_RECLAIM=0

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

read_lock_pid() {
  if [[ -f "${LOCK_DIR}/pid" ]]; then
    cat "${LOCK_DIR}/pid" 2>/dev/null || true
  fi
}

is_valid_pid() {
  local pid="$1"
  [[ "${pid}" =~ ^[1-9][0-9]*$ ]]
}

is_live_pid() {
  local pid="$1"
  is_valid_pid "${pid}" && kill -0 "${pid}" 2>/dev/null
}

write_state_sha() {
  local state_file="$1"
  local sha="$2"
  local tmp_file="${state_file}.tmp.$$"
  printf '%s\n' "${sha}" > "${tmp_file}"
  mv -f "${tmp_file}" "${state_file}"
}

release_lock() {
  if [[ "${HOLDING_RECLAIM}" -eq 1 && -d "${RECLAIM_DIR}" ]]; then
    rm -rf "${RECLAIM_DIR}"
    HOLDING_RECLAIM=0
  fi
  if [[ "${HOLDING_LOCK}" -eq 1 && -d "${LOCK_DIR}" ]]; then
    local owner_pid=""
    owner_pid="$(read_lock_pid)"
    if [[ "${owner_pid}" == "$$" ]]; then
      rm -rf "${LOCK_DIR}"
    fi
    HOLDING_LOCK=0
  fi
}

finish_lock_acquire() {
  if ! printf '%s\n' "$$" > "${LOCK_DIR}/pid"; then
    rm -rf "${LOCK_DIR}"
    return 1
  fi
  HOLDING_LOCK=1
  return 0
}

acquire_lock() {
  trap 'release_lock' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  if mkdir "${LOCK_DIR}" 2>/dev/null; then
    finish_lock_acquire
    return $?
  fi

  local existing_pid=""
  existing_pid="$(read_lock_pid)"

  if is_live_pid "${existing_pid}"; then
    log "Another auto-deploy run is already active (lock: ${LOCK_DIR}, pid: ${existing_pid}); skipping."
    return 1
  fi

  # Serialize stale-lock reclamation so racing processes can never move or delete
  # a freshly acquired live lockdir (prevents TOCTOU / ABA lock takeover races).
  if ! mkdir "${RECLAIM_DIR}" 2>/dev/null; then
    log "Stale lock reclamation already in progress (lock: ${LOCK_DIR}); skipping."
    return 1
  fi
  HOLDING_RECLAIM=1

  # Re-check lock state while holding RECLAIM_DIR.
  if [[ ! -d "${LOCK_DIR}" ]]; then
    if mkdir "${LOCK_DIR}" 2>/dev/null && finish_lock_acquire; then
      rm -rf "${RECLAIM_DIR}"
      HOLDING_RECLAIM=0
      return 0
    fi
    rm -rf "${RECLAIM_DIR}"
    HOLDING_RECLAIM=0
    return 1
  fi

  existing_pid="$(read_lock_pid)"
  if [[ -z "${existing_pid}" ]]; then
    # Allow a concurrent winner of mkdir a brief window to finish writing its pid file.
    sleep 0.2
    existing_pid="$(read_lock_pid)"
  fi

  if is_live_pid "${existing_pid}"; then
    log "Another auto-deploy run is already active (lock: ${LOCK_DIR}, pid: ${existing_pid}); skipping."
    rm -rf "${RECLAIM_DIR}"
    HOLDING_RECLAIM=0
    return 1
  fi

  if is_valid_pid "${existing_pid}"; then
    log "Removing stale lock held by dead PID ${existing_pid}."
  else
    log "Removing stale lock with missing/invalid PID (${existing_pid:-empty})."
  fi

  local stale_dir="${LOCK_DIR}.stale.$$"
  if mv "${LOCK_DIR}" "${stale_dir}" 2>/dev/null; then
    rm -rf "${stale_dir}"
    if mkdir "${LOCK_DIR}" 2>/dev/null && finish_lock_acquire; then
      rm -rf "${RECLAIM_DIR}"
      HOLDING_RECLAIM=0
      return 0
    fi
  fi

  rm -rf "${RECLAIM_DIR}"
  HOLDING_RECLAIM=0
  log "Another auto-deploy run reclaimed the lock (lock: ${LOCK_DIR}); skipping."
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

GIT_DIR="$(git rev-parse --git-dir)"
STATE_FILE="${GIT_DIR}/mathmate-last-deployed-sha"

git fetch origin main --quiet

LOCAL_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse origin/main)"

if [[ -f "${STATE_FILE}" ]]; then
  DEPLOYED_SHA="$(cat "${STATE_FILE}" 2>/dev/null || true)"
else
  DEPLOYED_SHA="${LOCAL_SHA}"
  write_state_sha "${STATE_FILE}" "${DEPLOYED_SHA}"
fi

if [[ "${LOCAL_SHA}" == "${REMOTE_SHA}" && "${DEPLOYED_SHA}" == "${REMOTE_SHA}" ]]; then
  exit 0
fi

if [[ "${LOCAL_SHA}" != "${REMOTE_SHA}" ]]; then
  log "Update detected: ${LOCAL_SHA} -> ${REMOTE_SHA}. Pulling and redeploying..."
  # Persist pre-pull SHA so a transient docker compose failure leaves DEPLOYED_SHA != REMOTE_SHA
  # and the next 60s tick automatically retries deployment instead of staying silent.
  write_state_sha "${STATE_FILE}" "${LOCAL_SHA}"
  git pull --ff-only origin main
else
  log "Pending deploy detected (HEAD=${LOCAL_SHA}, last deployed=${DEPLOYED_SHA:-empty}). Retrying deploy..."
fi

"${DOCKER_BIN}" compose up -d --build --force-recreate
NEW_SHA="$(git rev-parse HEAD)"
write_state_sha "${STATE_FILE}" "${NEW_SHA}"
log "Deploy complete: now at ${NEW_SHA}."
