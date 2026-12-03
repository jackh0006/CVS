#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
#
# CVS exit proxy installer for Debian 12 / Ubuntu 22.04 / Ubuntu 24.04.
#
# Creates a private SOCKS5 or HTTP CONNECT proxy on this VPS, with a custom
# port, username and password. Use it as the main exit in the CVS panel:
#   Network -> ProxyIP fallbacks -> add -> Servers -> Use this proxy as the main exit.
#
# Examples:
#   sudo bash setup-exit-proxy.sh
#   sudo PROXY_TYPE=socks5 PROXY_PORT=20000 PROXY_USER=cvs PROXY_PASS='change-me-now' bash setup-exit-proxy.sh
#   sudo VPS_DOMAIN=proxy.example.com bash setup-exit-proxy.sh
#
# The script is intentionally step-by-step. It never prints the password in
# logs except once at the end, and saves it to /root/cvs-exit-proxy.txt (0600).

set -euo pipefail
umask 077

PROXY_TYPE="${PROXY_TYPE:-}"
PROXY_PORT="${PROXY_PORT:-20000}"
PROXY_USER="${PROXY_USER:-cvs}"
PROXY_PASS="${PROXY_PASS:-}"
VPS_DOMAIN="${VPS_DOMAIN:-}"
DRY_RUN="${DRY_RUN:-0}"

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
say() { printf '%s\n' "$*"; }
step() { printf '\n== %s ==\n' "$*"; }
need_root() { [[ ${EUID:-$(id -u)} -eq 0 ]] || die "Run this script as root: sudo bash $0"; }
is_dry() { [[ "$DRY_RUN" == "1" ]]; }

run() {
  if is_dry; then printf '  + %s\n' "$*"; else "$@"; fi
}

write_file() {
  local path=$1
  if is_dry; then
    printf '  + write %s\n' "$path"
    sed 's/^/    /'
  else
    cat > "$path"
  fi
}

usage() {
  cat <<'USAGE'
CVS exit proxy installer

Options:
  --type socks5|http    SOCKS5 (recommended) or HTTP CONNECT
  --port 1-65535        listening port (default 20000)
  --user NAME           proxy username (default cvs)
  --pass PASSWORD       proxy password (prompted/generated if omitted)
  --domain NAME         optional DNS name for this VPS (DNS-only A record)
  --dry-run             print actions and configs, change nothing
  -h, --help            show this help

Environment variables with the same names are also accepted:
  PROXY_TYPE PROXY_PORT PROXY_USER PROXY_PASS VPS_DOMAIN DRY_RUN=1
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --type) PROXY_TYPE="${2:-}"; shift 2 ;;
    --port) PROXY_PORT="${2:-}"; shift 2 ;;
    --user) PROXY_USER="${2:-}"; shift 2 ;;
    --pass) PROXY_PASS="${2:-}"; shift 2 ;;
    --domain) VPS_DOMAIN="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (use --help)" ;;
  esac
done

if is_dry; then
  :
elif [[ ! -t 0 ]]; then
  :
else
  if [[ -z "$PROXY_TYPE" ]]; then
    printf 'Proxy type [socks5/http] (socks5): '
    read -r PROXY_TYPE
    PROXY_TYPE="${PROXY_TYPE:-socks5}"
  fi
  printf 'Port (%s): ' "$PROXY_PORT"
  read -r answer
  PROXY_PORT="${answer:-$PROXY_PORT}"
  printf 'Username (%s): ' "$PROXY_USER"
  read -r answer
  PROXY_USER="${answer:-$PROXY_USER}"
  while :; do
    printf 'Password (press Enter to generate a strong one): '
    read -rs PROXY_PASS
    printf '\n'
    if [[ -z "$PROXY_PASS" ]]; then
      if command -v openssl >/dev/null 2>&1; then
        PROXY_PASS="$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | cut -c1-24)"
      else
        PROXY_PASS="$(date +%s%N | sha256sum | cut -c1-24)"
      fi
      say "No password entered; generated a strong one."
      break
    fi
    if [[ ${#PROXY_PASS} -ge 12 ]]; then break; fi
    say "Use at least 12 characters, or press Enter to generate one."
  done
  printf 'Domain for this VPS (optional, e.g. proxy.example.com): '
  read -r answer
  VPS_DOMAIN="${answer:-$VPS_DOMAIN}"
fi

PROXY_TYPE="$(printf '%s' "$PROXY_TYPE" | tr '[:upper:]' '[:lower:]')"
case "$PROXY_TYPE" in
  socks|socks5) PROXY_TYPE="socks5" ;;
  http|https|connect) PROXY_TYPE="http" ;;
  "") PROXY_TYPE="socks5" ;;
  *) die "Type must be socks5 or http" ;;
esac

[[ "$PROXY_PORT" =~ ^[0-9]+$ ]] || die "Port must be a number"
PROXY_PORT=$((10#$PROXY_PORT))
[[ "$PROXY_PORT" -ge 1 && "$PROXY_PORT" -le 65535 ]] || die "Port must be 1-65535"
[[ "$PROXY_PORT" -ne 22 ]] || die "Port 22 is SSH; choose another port"

[[ "$PROXY_USER" =~ ^[A-Za-z0-9._-]{1,32}$ ]] || die "Username: 1-32 letters, digits, dot, dash or underscore"

if [[ -z "$PROXY_PASS" ]]; then
  if command -v openssl >/dev/null 2>&1; then
    PROXY_PASS="$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | cut -c1-24)"
  else
    PROXY_PASS="$(date +%s%N | sha256sum | cut -c1-24)"
  fi
fi
[[ ${#PROXY_PASS} -ge 12 ]] || die "Password must be at least 12 characters"
if [[ "$PROXY_PASS" == *$'\n'* ]]; then die "Password must be one line"; fi

[[ -z "$VPS_DOMAIN" || "$VPS_DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "Domain looks invalid"

is_dry || need_root

# Stop our own previous instance before checking the port, but never stop an
# unrelated service. A busy port is the most common reason Squid/Dante fails.
if ! is_dry; then
  # Stop only the service we are about to replace; leave the other proxy alone.
  if [[ "$PROXY_TYPE" == "socks5" ]]; then
    systemctl stop danted >/dev/null 2>&1 || true
  else
    systemctl stop squid >/dev/null 2>&1 || true
  fi
  if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$PROXY_PORT$"; then
    say "Port $PROXY_PORT is already in use:"
    ss -ltnp 2>/dev/null | grep ":$PROXY_PORT " || true
    die "Choose a free port with --port <number>. Common conflicts: 10443 (Xray/3x-ui), 3128, 1080."
  fi
fi

is_dry || run apt-get update -y
is_dry || run env DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates ufw
if [[ "$PROXY_TYPE" == "socks5" ]]; then
  is_dry || run env DEBIAN_FRONTEND=noninteractive apt-get install -y dante-server
else
  is_dry || run env DEBIAN_FRONTEND=noninteractive apt-get install -y squid apache2-utils
fi

IFACE="$(ip -4 route show default 2>/dev/null | awk '{print $5; exit}')"
[[ -n "$IFACE" ]] || die "Could not find the default network interface"
if is_dry; then
  PUBLIC_IP="203.0.113.10"
else
  PUBLIC_IP="$(curl -4 -fsS --max-time 8 https://api.ipify.org || true)"
  [[ -n "$PUBLIC_IP" ]] || PUBLIC_IP="$(ip -4 addr show scope global | awk '/inet /{print $2}' | cut -d/ -f1 | head -1)"
fi
[[ -n "$PUBLIC_IP" ]] || die "Could not detect the public IPv4 address"

if [[ -n "$VPS_DOMAIN" ]] && ! is_dry; then
  RESOLVED="$(getent ahostsv4 "$VPS_DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)"
  if [[ -n "$RESOLVED" && "$RESOLVED" != "$PUBLIC_IP" ]]; then
    say "WARNING: $VPS_DOMAIN resolves to $RESOLVED, not $PUBLIC_IP."
    say "         In Cloudflare DNS use an A record with Proxy status = DNS only (grey cloud)."
  fi
fi

if [[ "$PROXY_TYPE" == "socks5" ]]; then
  step "Creating SOCKS5 user"
  if is_dry; then
    say "  + useradd --system --no-create-home --shell /usr/sbin/nologin $PROXY_USER (if missing)"
    say "  + set password for $PROXY_USER"
  else
    if ! id "$PROXY_USER" >/dev/null 2>&1; then
      useradd --system --no-create-home --shell /usr/sbin/nologin "$PROXY_USER"
    fi
    printf '%s:%s\n' "$PROXY_USER" "$PROXY_PASS" | chpasswd
  fi

  step "Writing /etc/danted.conf"
  if ! is_dry && [[ -f /etc/danted.conf ]]; then
    cp -a /etc/danted.conf "/etc/danted.conf.bak.$(date +%s)"
  fi
  cat <<EOF | write_file /etc/danted.conf
logoutput: syslog
internal: 0.0.0.0 port = $PROXY_PORT
external: $IFACE
socksmethod: username
clientmethod: none
user.privileged: root
user.unprivileged: nobody
timeout.io: 0

client pass {
    from: 0.0.0.0/0 to: 0.0.0.0/0
    log: error
}

socks pass {
    from: 0.0.0.0/0 to: 0.0.0.0/0
    command: connect
    log: error
    socksmethod: username
}
EOF

  step "Limiting file descriptors and starting Dante"
  if is_dry; then
    say "  + mkdir -p /etc/systemd/system/danted.service.d"
    say "  + write LimitNOFILE=65535"
    say "  + systemctl daemon-reload && systemctl enable --now danted && systemctl restart danted"
  else
    mkdir -p /etc/systemd/system/danted.service.d
    cat >/etc/systemd/system/danted.service.d/override.conf <<'EOF'
[Service]
LimitNOFILE=65535
EOF
    systemctl daemon-reload
    systemctl enable danted >/dev/null 2>&1 || true
    if ! systemctl restart danted; then
      systemctl status danted --no-pager -l || true
      journalctl -u danted --no-pager -n 60 || true
      danted -V -f /etc/danted.conf || true
      die "Dante did not start; see the status and log above"
    fi
    sleep 1
    systemctl is-active --quiet danted || {
      systemctl status danted --no-pager -l || true
      journalctl -u danted --no-pager -n 60 || true
      die "Dante did not start"
    }
  fi
  PROXY_TYPE_LABEL="SOCKS5"
  TEST_CMD=(curl --socks5-hostname "127.0.0.1:$PROXY_PORT" -U "$PROXY_USER:$PROXY_PASS" -fsS -o /dev/null -w '%{http_code}' --max-time 15 "https://www.google.com/generate_204")
else
  step "Creating HTTP CONNECT user"
  if is_dry; then
    say "  + write /etc/squid/passwd with an openssl SHA-512 hash"
  else
    if [[ -f /etc/squid/passwd ]]; then
      cp -a /etc/squid/passwd "/etc/squid/passwd.bak.$(date +%s)"
    fi
    HASH="$(openssl passwd -6 "$PROXY_PASS")"
    LOWER_USER="$(printf '%s' "$PROXY_USER" | tr '[:upper:]' '[:lower:]')"
    if [[ "$LOWER_USER" != "$PROXY_USER" ]]; then
      printf '%s:%s\n%s:%s\n' "$PROXY_USER" "$HASH" "$LOWER_USER" "$HASH" > /etc/squid/passwd
    else
      printf '%s:%s\n' "$PROXY_USER" "$HASH" > /etc/squid/passwd
    fi
    chown proxy:proxy /etc/squid/passwd
    chmod 640 /etc/squid/passwd
  fi

  step "Writing /etc/squid/squid.conf"
  if ! is_dry && [[ -f /etc/squid/squid.conf ]]; then
    cp -a /etc/squid/squid.conf "/etc/squid/squid.conf.bak.$(date +%s)"
  fi
  cat <<EOF | write_file /etc/squid/squid.conf
http_port $PROXY_PORT
visible_hostname cvs-exit
httpd_suppress_version_string on
acl CONNECT method CONNECT
auth_param basic program /usr/lib/squid/basic_ncsa_auth /etc/squid/passwd
auth_param basic casesensitive on
auth_param basic realm CVS exit proxy
auth_param basic credentialsttl 8 hours
acl authenticated proxy_auth REQUIRED
http_access allow authenticated CONNECT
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
coredump_dir /var/spool/squid
EOF

  step "Limiting file descriptors and starting Squid"
  if is_dry; then
    say "  + mkdir -p /etc/systemd/system/squid.service.d"
    say "  + write LimitNOFILE=65535"
    say "  + systemctl daemon-reload && systemctl enable --now squid && systemctl restart squid"
  else
    mkdir -p /etc/systemd/system/squid.service.d
    cat >/etc/systemd/system/squid.service.d/override.conf <<'EOF'
[Service]
LimitNOFILE=65535
EOF
    systemctl daemon-reload
    systemctl enable squid >/dev/null 2>&1 || true
    systemctl stop squid >/dev/null 2>&1 || true
    pkill -9 -f 'basic_ncsa_auth' >/dev/null 2>&1 || true
    fuser -k "${PROXY_PORT}/tcp" >/dev/null 2>&1 || true
    rm -f /run/squid.pid
    systemctl reset-failed squid >/dev/null 2>&1 || true
    if ! systemctl start squid; then
      systemctl status squid --no-pager -l || true
      journalctl -u squid --no-pager -n 60 || true
      squid -k parse -f /etc/squid/squid.conf || true
      die "Squid did not start; see the status, log and parse output above"
    fi
    sleep 1
    systemctl is-active --quiet squid || {
      systemctl status squid --no-pager -l || true
      journalctl -u squid --no-pager -n 60 || true
      die "Squid did not start"
    }
  fi
  PROXY_TYPE_LABEL="HTTP CONNECT"
  TEST_CMD=(curl --noproxy '*' --proxy "http://127.0.0.1:$PROXY_PORT" --proxy-user "$PROXY_USER:$PROXY_PASS" -fsS -o /dev/null -w '%{http_code}' --max-time 15 "https://www.google.com/generate_204")
fi

step "Opening the firewall"
if is_dry; then
  say "  + ufw allow OpenSSH"
  say "  + ufw allow $PROXY_PORT/tcp"
  say "  + ufw --force enable"
else
  if command -v ufw >/dev/null 2>&1; then
    ufw allow OpenSSH >/dev/null 2>&1 || ufw allow 22/tcp >/dev/null 2>&1 || true
    ufw allow "$PROXY_PORT/tcp" >/dev/null 2>&1 || true
    ufw --force enable >/dev/null 2>&1 || true
  fi
fi

step "Applying safe TCP tuning (BBR when available)"
if is_dry; then
  say "  + write /etc/sysctl.d/99-cvs-exit-proxy.conf when BBR is available"
elif sysctl net.ipv4.tcp_available_congestion_control 2>/dev/null | grep -qw bbr; then
  cat >/etc/sysctl.d/99-cvs-exit-proxy.conf <<'EOF'
net.core.default_qdisc=fq
net.ipv4.tcp_congestion_control=bbr
net.ipv4.tcp_fastopen=3
net.ipv4.tcp_keepalive_time=600
net.ipv4.tcp_keepalive_intvl=60
net.ipv4.tcp_keepalive_probes=5
EOF
  sysctl --system >/dev/null 2>&1 || true
fi

step "Testing the proxy from this VPS"
if is_dry; then
  say "  + local proxy auth test (password hidden; expect 204)"
else
  CODE="$("${TEST_CMD[@]}" 2>/dev/null || true)"
  if [[ "$CODE" == "204" ]]; then
    say "  local test: 204 OK"
  else
    say "  WARNING: local test returned '$CODE' (expected 204). Check the service and logs."
    say "  journalctl -u $([[ "$PROXY_TYPE" == "socks5" ]] && echo danted || echo squid) -n 50 --no-pager"
  fi
fi

step "Saving credentials"
CRED_FILE="/root/cvs-exit-proxy.txt"
if is_dry; then
  say "  + write $CRED_FILE (0600)"
else
  cat >"$CRED_FILE" <<EOF
CVS exit proxy
Type:     $PROXY_TYPE_LABEL
Host:     ${VPS_DOMAIN:-$PUBLIC_IP}
IP:       $PUBLIC_IP
Port:     $PROXY_PORT
Username: $PROXY_USER
Password: $PROXY_PASS
Created:  $(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
  chmod 600 "$CRED_FILE"
fi

step "Done"
cat <<EOF

Use these values in the CVS panel:
  Network -> ProxyIP fallbacks -> Add
    Type:     $PROXY_TYPE_LABEL
    Host:     ${VPS_DOMAIN:-$PUBLIC_IP}
    Port:     $PROXY_PORT
    Username: $PROXY_USER
    Password: (the one saved in $CRED_FILE)
  Press Test. It must say TCP connect OK.

Then:
  Servers -> Edit -> ProxyIP fallback = this entry
  Check "Use this proxy as the main exit"
  Save -> Publish -> refresh the client subscription.

Verify from the client:
  https://api.ipify.org should show the VPS/exit IP, not Cloudflare.

DNS (optional but recommended):
  In Cloudflare DNS create an A record: ${VPS_DOMAIN:-proxy.example.com} -> $PUBLIC_IP
  Proxy status: DNS only (grey cloud). Never orange-cloud a proxy VPS record.

Firewall:
  UFW has allowed $PROXY_PORT/tcp. Also allow the same port in your VPS
  provider's firewall/security group.

Security:
  - The proxy requires username/password; do not share it.
  - Keep the VPS patched: apt-get update && apt-get upgrade -y
  - Prefer SSH keys and disable password SSH after confirming key login.
  - This is a datacenter exit IP. It changes the website-visible IP, not what
    your ISP sees on the Cloudflare front door.
  - The SOCKS5/HTTP hop between Cloudflare and this VPS is not TLS-encrypted;
    the destination HTTPS is still end-to-end encrypted. For 443-only maximum
    stealth, use a Raw ProxyIP SNI relay instead.
EOF
