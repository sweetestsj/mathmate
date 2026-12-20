#!/usr/bin/env bash
set -euo pipefail
unset CDPATH

# Preserve caller-provided launchctl binary when already on PATH (e.g., mocked PATH in tests),
# then ensure Homebrew/system paths are exported for minimal environments (e.g., env -i).
LAUNCHCTL_BIN="$(command -v launchctl 2>/dev/null || true)"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
if [[ -z "${LAUNCHCTL_BIN}" ]]; then
  LAUNCHCTL_BIN="$(command -v launchctl 2>/dev/null || true)"
fi

LABEL="com.mathmate.autodeploy"
LAUNCH_AGENTS_DIR="${LAUNCH_AGENTS_DIR:-${HOME}/Library/LaunchAgents}"
LOGS_DIR="${LOGS_DIR:-${HOME}/Library/Logs}"
PLIST_PATH="${LAUNCH_AGENTS_DIR}/${LABEL}.plist"
LOG_PATH="${LOGS_DIR}/mathmate-autodeploy.log"

UNINSTALL=0
DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      cat <<EOF
Usage: bash scripts/install-mac-autodeploy.sh [--dry-run] [--uninstall]

Options:
  --dry-run    Print planned actions and generated plist XML without modifying launchd or disk.
  --uninstall  Unload ${LABEL} from launchd and delete ${PLIST_PATH}.
  -h, --help   Show this help message.

Environment overrides:
  MATHMATE_DIR       Path to the Mathmate repository checkout (default: parent repo or ~/projects/mathmate).
  LAUNCH_AGENTS_DIR  Directory for LaunchAgent plist (default: ~/Library/LaunchAgents).
  LOGS_DIR           Directory for stdout/stderr log file (default: ~/Library/Logs).
EOF
      exit 0
      ;;
    *)
      echo "Error: unknown option '$1'." >&2
      exit 1
      ;;
  esac
done

xml_escape() {
  local input="$1"
  local output=""
  local i ch
  for ((i = 0; i < ${#input}; i++)); do
    ch="${input:i:1}"
    case "${ch}" in
      '&') output+='&amp;' ;;
      '<') output+='&lt;' ;;
      '>') output+='&gt;' ;;
      '"') output+='&quot;' ;;
      "'") output+='&apos;' ;;
      *) output+="${ch}" ;;
    esac
  done
  printf '%s' "${output}"
}

USER_UID="$(id -u)"
DOMAIN="gui/${USER_UID}"

if [[ "${UNINSTALL}" -eq 1 ]]; then
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    echo "[dry-run] launchctl bootout ${DOMAIN}/${LABEL}"
    echo "[dry-run] rm -f ${PLIST_PATH}"
    exit 0
  fi

  "${LAUNCHCTL_BIN:-launchctl}" bootout "${DOMAIN}/${LABEL}" 2>/dev/null || true
  rm -f "${PLIST_PATH}"
  echo "Uninstalled ${LABEL} and removed ${PLIST_PATH}."
  exit 0
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PARENT_REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ -n "${MATHMATE_DIR:-}" ]]; then
  REPO_DIR="${MATHMATE_DIR}"
elif [[ -f "${PARENT_REPO_DIR}/scripts/mac-auto-deploy.sh" && -f "${PARENT_REPO_DIR}/docker-compose.yml" ]]; then
  REPO_DIR="${PARENT_REPO_DIR}"
else
  REPO_DIR="${HOME}/projects/mathmate"
fi

if [[ ! -d "${REPO_DIR}" ]]; then
  echo "Error: repository directory not found: ${REPO_DIR}" >&2
  exit 1
fi
REPO_DIR="$(cd "${REPO_DIR}" && pwd)"

DEPLOY_SCRIPT="${REPO_DIR}/scripts/mac-auto-deploy.sh"
if [[ ! -f "${DEPLOY_SCRIPT}" ]]; then
  echo "Error: auto-deploy script not found: ${DEPLOY_SCRIPT}" >&2
  exit 1
fi

ESCAPED_LABEL="$(xml_escape "${LABEL}")"
ESCAPED_REPO_DIR="$(xml_escape "${REPO_DIR}")"
ESCAPED_DEPLOY_SCRIPT="$(xml_escape "${DEPLOY_SCRIPT}")"
ESCAPED_LOG_PATH="$(xml_escape "${LOG_PATH}")"

PLIST_CONTENT="<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<plist version=\"1.0\">
<dict>
  <key>Label</key>
  <string>${ESCAPED_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${ESCAPED_DEPLOY_SCRIPT}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${ESCAPED_REPO_DIR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>MATHMATE_DIR</key>
    <string>${ESCAPED_REPO_DIR}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>60</integer>
  <key>StandardOutPath</key>
  <string>${ESCAPED_LOG_PATH}</string>
  <key>StandardErrorPath</key>
  <string>${ESCAPED_LOG_PATH}</string>
</dict>
</plist>
"

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "[dry-run] chmod +x ${DEPLOY_SCRIPT}"
  echo "[dry-run] mkdir -p ${LAUNCH_AGENTS_DIR} ${LOGS_DIR}"
  echo "[dry-run] write ${PLIST_PATH}:"
  printf '%s' "${PLIST_CONTENT}"
  echo "[dry-run] launchctl bootout ${DOMAIN} ${PLIST_PATH} (fallback: ${DOMAIN}/${LABEL})"
  echo "[dry-run] launchctl bootstrap ${DOMAIN} ${PLIST_PATH}"
  exit 0
fi

chmod +x "${DEPLOY_SCRIPT}"
mkdir -p "${LAUNCH_AGENTS_DIR}" "${LOGS_DIR}"

TMP_PLIST="${PLIST_PATH}.tmp.$$"
trap 'rm -f "${TMP_PLIST}"' EXIT
printf '%s' "${PLIST_CONTENT}" > "${TMP_PLIST}"

if command -v plutil >/dev/null 2>&1; then
  plutil -lint "${TMP_PLIST}" >/dev/null
fi

mv -f "${TMP_PLIST}" "${PLIST_PATH}"

"${LAUNCHCTL_BIN:-launchctl}" bootout "${DOMAIN}" "${PLIST_PATH}" 2>/dev/null \
  || "${LAUNCHCTL_BIN:-launchctl}" bootout "${DOMAIN}/${LABEL}" 2>/dev/null \
  || true
"${LAUNCHCTL_BIN:-launchctl}" bootstrap "${DOMAIN}" "${PLIST_PATH}"

echo "Installed ${LABEL}:"
echo "  Plist:  ${PLIST_PATH}"
echo "  Script: ${DEPLOY_SCRIPT}"
echo "  Logs:   ${LOG_PATH}"
echo "To uninstall: bash scripts/install-mac-autodeploy.sh --uninstall"
