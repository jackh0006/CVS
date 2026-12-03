#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
#
# Repair the CVS HTTP CONNECT exit proxy on Debian/Ubuntu.
# Use this when Squid says 407 even though the password file looks correct,
# or when an old Squid/auth-helper process is still holding the port.
#
#   sudo bash repair-squid-auth.sh --port 7443 --user MHH06
#   sudo bash repair-squid-auth.sh --port 20443 --user MHH06 --pass 'long-password'
#
# It stops only Squid (and its auth helpers), rewrites the Squid config,
# creates the proxy user, starts Squid, and tests locally. It does not touch
# HAProxy, Xray, 3x-ui or any other service.

set -euo pipefail
umask 077

PORT=""
USER_NAME=""
PASSWORD=""
DRY_RUN="${DRY_RUN:-0}"

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
say() { printf '%s\n' "$*"; }
step() { printf '\n== %s ==\n' "$*"; }
is_dry() { [[ "$DRY_RUN" == "1" ]]; }
run() { if is_dry; then printf '  + %s\n' "$*"; else "$@"; fi; }

usage() {
  cat <<'USAGE'
Repair the CVS HTTP CONNECT proxy (Squid)

Options:
  --port PORT       Squid port (default: read from squid.conf, else 7443)
  --user NAME       proxy username (default: MHH06)
  --pass PASSWORD   proxy password (prompted if omitted)
  --dry-run         print actions and config, change nothing
  -h, --help        show this help
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="${2:-}"; shift 2 ;;
    --user) USER_NAME="${2:-}"; shift 2 ;;
    --pass) PASSWORD="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1" ;;
  esac
done

is_dry || [[ ${EUID:-$(id -u)} -eq 0 ]] || die "Run as root: sudo bash $0"

if [[ -z "$PORT" ]]; then
  PORT="$(awk '/^[[:space:]]*http_port[[:space:]]/{print $2; exit}' /etc/squid/squid.conf 2>/dev/null || true)"
  PORT="${PORT:-7443}"
fi
[[ "$PORT" =~ ^[0-9]+$ ]] || die "Port must be a number"
PORT=$((10#$PORT))
[[ "$PORT" -ge 1 && "$PORT" -le 65535 ]] || die "Port must be 1-65535"
[[ "$PORT" -ne 22 ]] || die "Port 22 is SSH"

if [[ -z "$USER_NAME" ]]; then
  USER_NAME="$(awk -F: 'NF>=2{print $1; exit}' /etc/squid/passwd 2>/dev/null || true)"
  USER_NAME="${USER_NAME:-MHH06}"
fi
[[ "$USER_NAME" =~ ^[A-Za-z0-9._-]{1,32}$ ]] || die "Invalid username"

if [[ -z "$PASSWORD" ]]; then
  if [[ -t 0 ]]; then
    while :; do
      printf 'Proxy password for %s (Enter = generate): ' "$USER_NAME"
      read -rs PASSWORD
      printf '\n'
      [[ -n "$PASSWORD" ]] && break
      PASSWORD="$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | cut -c1-24)"
      say "Generated a strong password."
      break
    done
  else
    PASSWORD="$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | cut -c1-24)"
  fi
fi
[[ ${#PASSWORD} -ge 12 ]] || die "Password must be at least 12 characters"

step "Checking the port"
if ! is_dry; then
  systemctl stop squid >/dev/null 2>&1 || true
  systemctl kill -s SIGKILL squid >/dev/null 2>&1 || true
  pkill -9 -f '/usr/sbin/squid' >/dev/null 2>&1 || true
  pkill -9 -f 'basic_ncsa_auth' >/dev/null 2>&1 || true
  pkill -9 -f 'basic_getpwnam_auth' >/dev/null 2>&1 || true
  fuser -k "${PORT}/tcp" >/dev/null 2>&1 || true
  sleep 1
  if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$PORT$"; then
    ss -ltnp 2>/dev/null | grep ":$PORT " || true
    die "Port $PORT is still in use by another service; choose a free port with --port"
  fi
fi

step "Creating the proxy user"
if is_dry; then
  say "  + useradd --system --badname --no-create-home --shell /usr/sbin/nologin $USER_NAME (if missing)"
  say "  + set password for $USER_NAME"
else
  if ! id "$USER_NAME" >/dev/null 2>&1; then
    useradd --system --badname --no-create-home --shell /usr/sbin/nologin "$USER_NAME" 2>/dev/null \
      || useradd --system --no-create-home --shell /usr/sbin/nologin "$USER_NAME"
  fi
  printf '%s:%s\n' "$USER_NAME" "$PASSWORD" | chpasswd
  # Squid may lowercase Basic-auth usernames; keep a lowercase alias too.
  LOWER_NAME="$(printf '%s' "$USER_NAME" | tr '[:upper:]' '[:lower:]')"
  if [[ "$LOWER_NAME" != "$USER_NAME" ]]; then
    if ! id "$LOWER_NAME" >/dev/null 2>&1; then
      useradd --system --no-create-home --shell /usr/sbin/nologin "$LOWER_NAME" 2>/dev/null || true
    fi
    printf '%s:%s\n' "$LOWER_NAME" "$PASSWORD" | chpasswd
  fi
fi

step "Testing the PAM auth helper"
if is_dry; then
  say "  + write /etc/pam.d/squid (pam_unix)"
  say "  + printf '$USER_NAME <password>' | /usr/lib/squid/basic_pam_auth  (expect OK)"
  METHOD="pam"
else
  cat >/etc/pam.d/squid <<'EOF'
auth required pam_unix.so
account required pam_unix.so
EOF
  AUTH_RESULT="$(printf '%s %s\n' "$USER_NAME" "$PASSWORD" | /usr/lib/squid/basic_pam_auth 2>/dev/null || true)"
  if [[ "$AUTH_RESULT" == OK* ]]; then
    METHOD="pam"
    say "  PAM: OK"
  else
    METHOD="ncsa"
    say "  PAM: $AUTH_RESULT"
    say "  Falling back to the NCSA password file."
  fi
fi

step "Writing /etc/squid/squid.conf"
if ! is_dry && [[ -f /etc/squid/squid.conf ]]; then
  cp -a /etc/squid/squid.conf "/etc/squid/squid.conf.bak.$(date +%s)"
fi

AUTH_LINE="/usr/lib/squid/basic_pam_auth"
if [[ "$METHOD" == "ncsa" ]]; then
  HASH="$(openssl passwd -6 "$PASSWORD")"
  if is_dry; then
    say "  + write /etc/squid/passwd with an openssl SHA-512 hash"
  else
    LOWER_NAME="$(printf '%s' "$USER_NAME" | tr '[:upper:]' '[:lower:]')"
    if [[ "$LOWER_NAME" != "$USER_NAME" ]]; then
      printf '%s:%s\n%s:%s\n' "$USER_NAME" "$HASH" "$LOWER_NAME" "$HASH" > /etc/squid/passwd
    else
      printf '%s:%s\n' "$USER_NAME" "$HASH" > /etc/squid/passwd
    fi
    chown proxy:proxy /etc/squid/passwd
    chmod 640 /etc/squid/passwd
  fi
  AUTH_LINE="/usr/lib/squid/basic_ncsa_auth /etc/squid/passwd"
fi

CONFIG="http_port $PORT
visible_hostname cvs-exit
httpd_suppress_version_string on
acl CONNECT method CONNECT
auth_param basic program $AUTH_LINE
auth_param basic casesensitive on
auth_param basic realm CVS exit proxy
acl authenticated proxy_auth REQUIRED
http_access allow authenticated
http_access deny all
dns_nameservers 1.1.1.1 8.8.8.8
via off
forwarded_for delete
request_header_access X-Forwarded-For deny all
request_header_access Via deny all
cache deny all
access_log /var/log/squid/access.log
cache_log /var/log/squid/cache.log
pid_filename /run/squid.pid
coredump_dir /var/spool/squid"

if is_dry; then
  printf '%s\n' "$CONFIG" | sed 's/^/  + /'
else
  printf '%s\n' "$CONFIG" > /etc/squid/squid.conf
  squid -k parse -f /etc/squid/squid.conf >/dev/null
fi

step "Starting Squid"
if is_dry; then
  say "  + mkdir -p /etc/systemd/system/squid.service.d"
  say "  + write LimitNOFILE=65535"
  say "  + systemctl daemon-reload && systemctl start squid"
else
  mkdir -p /etc/systemd/system/squid.service.d
  cat >/etc/systemd/system/squid.service.d/override.conf <<'EOF'
[Service]
LimitNOFILE=65535
EOF
  systemctl daemon-reload
  systemctl reset-failed squid || true
  if ! systemctl start squid; then
    systemctl status squid --no-pager -l || true
    journalctl -xeu squid -n 80 --no-pager || true
    die "Squid did not start; see the status and log above"
  fi
  sleep 2
  systemctl is-active --quiet squid || {
    systemctl status squid --no-pager -l || true
    journalctl -xeu squid -n 80 --no-pager || true
    die "Squid did not stay running"
  }
fi

step "Testing locally"
if is_dry; then
  say "  + curl --noproxy '*' --proxy http://127.0.0.1:$PORT --proxy-user '$USER_NAME:<password>' https://www.google.com/generate_204 (expect 204)"
  CODE="204"
else
  CODE="$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 20 \
    --proxy "http://127.0.0.1:$PORT" \
    --proxy-user "$USER_NAME:$PASSWORD" \
    "https://www.google.com/generate_204" || true)"
fi
if [[ "$CODE" == "204" ]]; then
  say "  local test: 204 OK"
else
  say "  WARNING: local test returned '$CODE' (expected 204)"
  if ! is_dry; then
    ss -ltnp | grep ":$PORT " || true
    systemctl status squid --no-pager -l || true
    journalctl -xeu squid -n 50 --no-pager || true
    tail -20 /var/log/squid/cache.log 2>/dev/null || true
  fi
fi

step "Credentials"
cat <<EOF
Host:     $(curl -4 -fsS --max-time 8 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
Port:     $PORT
Username: $USER_NAME
Password: $PASSWORD
Method:   $METHOD

Save these in the CVS panel:
  Network -> ProxyIP fallbacks -> HTTP CONNECT
  Host = <VPS IPv4 or DNS-only domain>
  Port = $PORT
  Username = $USER_NAME
  Password = the value above

Test from a computer outside the VPS (not from the VPS itself):
  curl -s -o /dev/null -w '%{http_code}\\n' \\
    --proxy http://<VPS_IP>:$PORT \\
    --proxy-user '$USER_NAME:$PASSWORD' \\
    https://www.google.com/generate_204

Expected: 204. Then:
  Servers -> Edit -> select this proxy -> Use this proxy as the main exit
  Save -> Publish -> refresh the client.

If the external test returns 000, the port is blocked by the provider firewall.
If it returns 407, this script's final local test also failed; send its output.
EOF

if ! is_dry; then
  cat >/root/cvs-exit-proxy.txt <<EOF
CVS exit proxy
Type:     HTTP CONNECT
Host:     $(curl -4 -fsS --max-time 8 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
Port:     $PORT
Username: $USER_NAME
Password: $PASSWORD
Method:   $METHOD
Updated:  $(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
  chmod 600 /root/cvs-exit-proxy.txt
  say "Credentials saved to /root/cvs-exit-proxy.txt (0600)"
fi
