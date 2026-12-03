# Build a CVS exit proxy on a VPS (Linux or Windows, SOCKS5 or HTTP CONNECT)

This is the second hop of the CVS chain:

```text
Phone → Cloudflare Worker → this VPS proxy → website
        ISP sees Cloudflare   website sees the VPS IP
```

The VPS proxy changes the **exit IP** the website sees. It does **not** hide
Cloudflare from your ISP: the first hop is still the Worker. If you want the
ISP to see the VPS instead of Cloudflare, you need a VPS-fronted tunnel
(WireGuard/Xray on the VPS), which is a different design.

## What each party sees

| Party | Sees | Does not see |
|---|---|---|
| Your ISP | Your IP → Cloudflare/clean IP:443; outer TLS SNI (unless ECH); encrypted WebSocket; volume/timing; DoH endpoint | The VPS proxy, the destination sites, the secret path, the UUID, HTTPS content |
| Cloudflare | Your IP, the Worker, the VLESS destination, the VPS proxy IP/port, volume/timing | HTTPS content end-to-end |
| VPS proxy | Cloudflare egress IP, the SOCKS5/HTTP CONNECT destination, the destination TLS SNI, encrypted bytes | HTTPS content (it cannot decrypt TLS) |
| Website | The VPS exit IP, TLS fingerprint, headers/cookies | Your real IP, Cloudflare (unless the site is Cloudflare-hosted) |

Important: **the SOCKS5/HTTP hop between Cloudflare and the VPS is not
TLS-encrypted.** The destination HTTPS is end-to-end encrypted, but the proxy
handshake and destination host are visible on that network path. Cloudflare
already sees the destination anyway. For maximum stealth on 443-only TLS, use a
Raw ProxyIP SNI relay instead (see the Network page guide). CVS does not
support SOCKS5-over-TLS or HTTP-over-TLS.

## 1. Choose the VPS

- Debian 12, Ubuntu 22.04, or Ubuntu 24.04.
- 1 vCPU / 1 GB RAM is enough; 1 Gbps port is nice.
- A public IPv4 address.
- A location close to the Cloudflare data center your clients use (often the
  nearest major city) and not too far from the sites you visit.
- A provider firewall/security group where you can open a custom TCP port.
- No control panel and no other web server on the same port.
- Do not use a shared “free proxy” or a random public proxy.

## 2. One-command installer (recommended)

SSH into the VPS as root and run:

```bash
apt-get update
apt-get install -y curl ca-certificates
curl -fsSL https://raw.githubusercontent.com/jackh0006/CVS/main/scripts/setup-exit-proxy.sh -o /root/setup-exit-proxy.sh
sudo bash /root/setup-exit-proxy.sh
```

It asks for:

1. **Type:** `socks5` (lighter/faster) or `http` (HTTP CONNECT, most predictable).
2. **Port:** e.g. `20000` (custom; not 22).
3. **Username:** e.g. `cvs`.
4. **Password:** leave empty to generate a strong one.
5. **Domain:** optional, e.g. `proxy.example.com` (DNS-only A record; see below).

It then:

- creates the proxy and requires username/password;
- listens on `0.0.0.0:<port>` (or the detected interface);
- opens UFW for SSH and that port;
- enables BBR and TCP keepalive when available;
- raises the file-descriptor limit;
- tests `https://www.google.com/generate_204` from the VPS (expects 204);
- saves the credentials to `/root/cvs-exit-proxy.txt` (mode 600).

Non-interactive example:

```bash
sudo PROXY_TYPE=socks5 PROXY_PORT=20000 PROXY_USER=cvs \
  PROXY_PASS='use-a-long-random-password' \
  VPS_DOMAIN=proxy.example.com \
  bash /root/setup-exit-proxy.sh
```

To preview without changing anything:

```bash
DRY_RUN=1 bash /root/setup-exit-proxy.sh --type socks5 --port 20000 --user cvs --pass 'testpassword123'
```

## 3. DNS name (optional, recommended)

In Cloudflare DNS for `example.com`:

| Type | Name | Content | Proxy status |
|---|---|---|---|
| A | `proxy` | `<VPS_IPV4>` | **DNS only (grey cloud)** |

Result: `proxy.example.com` → your VPS.

**Never orange-cloud this record.** An orange-clouded record points the Worker
at Cloudflare, and the Worker cannot connect to its own ranges. Use DNS only.

You do not need a TLS certificate on the VPS for SOCKS5/HTTP CONNECT. The
destination’s certificate is end-to-end.

## 4. Add it to the CVS panel

1. **Network → ProxyIP fallbacks and upstream relays**
   - Type: **SOCKS5** or **HTTP CONNECT**
   - Host: `proxy.example.com` (or the VPS IPv4)
   - Port: your custom port
   - Username / Password: from `/root/cvs-exit-proxy.txt`
   - Save
   - Press **Test**. It must say `TCP connect OK` (this only checks TCP, not auth).
2. **Servers → Edit**
   - ProxyIP fallback: select the new entry
   - Check **Use this proxy as the main exit (not just fallback)**
   - Save → Publish
3. Refresh the client subscription.

Verify from the client:

```bash
# Through the client's proxy port (example: SOCKS 10808)
curl -s --socks5-hostname 127.0.0.1:10808 https://api.ipify.org
```

It must show the VPS exit IP, not a Cloudflare IP.

## 5. Manual SOCKS5 with Dante

Use this if you prefer to see every file. Replace:

- `<PORT>` with your port (e.g. `20000`)
- `<USER>` with your username
- `<PASS>` with your password
- `<IFACE>` with the interface from `ip route show default` (e.g. `eth0`, `ens3`)

```bash
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y dante-server curl ufw

# Dedicated system user, no shell
if ! id <USER> >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin <USER>
fi
printf '%s:%s\n' '<USER>' '<PASS>' | chpasswd

cp -a /etc/danted.conf /etc/danted.conf.bak.$(date +%s)

cat >/etc/danted.conf <<'EOF'
logoutput: syslog
internal: 0.0.0.0 port = <PORT>
external: <IFACE>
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

mkdir -p /etc/systemd/system/danted.service.d
cat >/etc/systemd/system/danted.service.d/override.conf <<'EOF'
[Service]
LimitNOFILE=65535
EOF

systemctl daemon-reload
systemctl enable --now danted
systemctl restart danted
systemctl status danted --no-pager

ufw allow OpenSSH
ufw allow <PORT>/tcp
ufw --force enable

# Local test (expect 204)
curl -s -o /dev/null -w '%{http_code}\n' \
  --socks5-hostname 127.0.0.1:<PORT> -U '<USER>:<PASS>' \
  https://www.google.com/generate_204
```

If `danted` does not start:

```bash
journalctl -u danted -n 50 --no-pager
danted -V -f /etc/danted.conf
```

Dante `socksmethod: username` uses the system username/password. The user has
no shell but can still authenticate to the proxy.

## 6. Manual HTTP CONNECT with Squid

This is the most predictable option and the one the panel’s **HTTP CONNECT**
type expects. Replace the same placeholders.

```bash
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y squid apache2-utils curl ufw

htpasswd -bc /etc/squid/passwd '<USER>' '<PASS>'
chown proxy:proxy /etc/squid/passwd
chmod 640 /etc/squid/passwd

cp -a /etc/squid/squid.conf /etc/squid/squid.conf.bak.$(date +%s)

cat >/etc/squid/squid.conf <<'EOF'
http_port <PORT>
visible_hostname cvs-exit
httpd_suppress_version_string on
acl CONNECT method CONNECT
auth_param basic program /usr/lib/squid/basic_ncsa_auth /etc/squid/passwd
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

mkdir -p /etc/systemd/system/squid.service.d
cat >/etc/systemd/system/squid.service.d/override.conf <<'EOF'
[Service]
LimitNOFILE=65535
EOF

systemctl daemon-reload
systemctl enable --now squid
systemctl restart squid
systemctl status squid --no-pager

ufw allow OpenSSH
ufw allow <PORT>/tcp
ufw --force enable

# Local test (expect 204)
curl -s -o /dev/null -w '%{http_code}\n' \
  -x "http://<USER>:<PASS>@127.0.0.1:<PORT>" \
  https://www.google.com/generate_204
```

Squid does not cache (`cache deny all`) and strips `Via`/`X-Forwarded-For`, so it
is an exit, not a public web cache.

## 6b. Windows VPS: HTTP CONNECT with Gost (single binary)

Use this when the VPS is Windows (RDP only, no SSH) or when you want an
HTTP CONNECT exit without installing Squid. It is the same proxy behavior as
the Squid setup: authenticated HTTP CONNECT on a custom TCP port.

1. Sign in over RDP as an administrator.
2. Open **Windows PowerShell** as Administrator.
3. Run:

```powershell
New-Item -ItemType Directory -Force C:\cvs-proxy | Out-Null
Invoke-WebRequest -UseBasicParsing `
  -Uri https://raw.githubusercontent.com/jackh0006/CVS/main/scripts/windows-http-proxy.ps1 `
  -OutFile C:\cvs-proxy\windows-http-proxy.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File C:\cvs-proxy\windows-http-proxy.ps1
```

It generates a strong password when `-Pass` is omitted and prints it at the
end. Pass your own values as parameters instead:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\cvs-proxy\windows-http-proxy.ps1 `
  -Port 7443 -User MHH06 -Pass 'your-long-password'
```

Use only URL-safe characters in the password (letters, digits, `.`, `,`, `_`,
`-`); `@ : / ? # %` break the proxy URL. The script writes the final values to
`C:\cvs-proxy\credentials.txt` and restricts it to Administrators and SYSTEM.

The script:

- adds a Defender exclusion for `C:\cvs-proxy` **before** downloading, because
  Defender can quarantine the unsigned Gost binary while it is being unzipped;
- downloads Gost `3.3.3` (Windows amd64) from GitHub;
- installs it as the `CVSHTTP` service, Automatic start, restart-on-crash;
- writes `C:\cvs-proxy\config.yaml` with Basic auth for both `MHH06` and
  `mhh06` (matching the Linux Squid setup); the password is not in the service
  command line;
- restricts `config.yaml` and `credentials.txt` to Administrators and SYSTEM;
- listens on `0.0.0.0:7443`;
- opens Windows Firewall for TCP 7443;
- tests both usernames against `https://www.google.com/generate_204` locally
  (expects `204` each).

The password is embedded in the service command line, so keep the RDP account
and the panel secure. Re-running with a different `-Pass` rotates the proxy
password.

Verify from **outside** the VPS (this Linux host is fine):

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  --proxy http://<WINDOWS_VPS_IP>:7443 \
  --proxy-user 'MHH06:<PASSWORD>' \
  https://www.google.com/generate_204
```

- `204` = working.
- `407` = reachable but the username/password is wrong (Gost auth is
  case-sensitive; use the exact username).
- `000` = Windows Firewall/provider firewall, or the service is stopped.

Check the service and listener in PowerShell:

```powershell
Get-Service CVSHTTP | Format-Table Name,Status,StartType -AutoSize
Get-NetTCPConnection -LocalPort 7443 -State Listen
sc.exe qfailure CVSHTTP
```

Then add it in the panel exactly like any other HTTP CONNECT upstream
(section 4): Host = the Windows public IP (or a DNS-only name), Port = `7443`,
Username = `MHH06`, Password as configured, and enable
**Use this proxy as the main exit** on the server.

Notes:

- Gost is a single binary; there is no Squid config file to edit.
- Only the `CVSHTTP` service, `C:\cvs-proxy`, and the `CVS HTTP 7443` firewall
  rule are changed.
- If Defender still removes `gost.exe`, confirm
  `(Get-MpPreference).ExclusionPath` contains `C:\cvs-proxy`, restore the file,
  and re-run the script.
- Re-running the script is safe: it stops/removes only `CVSHTTP`, then recreates
  it. Other services are untouched.

## 7. Speed and stability

Already handled by the installer:

- **BBR** congestion control when the kernel offers it.
- TCP keepalive for long tunnels.
- 65,535 file descriptors for the proxy service.
- No cache and no disk I/O on the forwarding path (Squid).
- SOCKS5 is lighter; HTTP CONNECT is more predictable.
- Choose a VPS near the Cloudflare data center your clients use.
- Keep the VPS dedicated; do not run a control panel or a busy web server on it.

Manual check:

```bash
sysctl net.ipv4.tcp_congestion_control
ss -ltnp | grep '<PORT>'
uptime
free -h
```

## 8. Security checklist

- Use a **long, random password** (the installer generates one).
- Use a **custom port**, not 22/80/443, unless you have a reason.
- Keep the proxy **authenticated**; never `socksmethod: none` in production.
- Open only SSH and the proxy port in UFW **and** the provider firewall.
- Use SSH keys. After confirming key login, disable password SSH:
  ```bash
  # /etc/ssh/sshd_config.d/99-cvs.conf
  PasswordAuthentication no
  PermitRootLogin prohibit-password
  ```
  Then `systemctl reload ssh` and test a new session before closing the old one.
- Install updates:
  ```bash
  apt-get update && apt-get upgrade -y
  apt-get install -y unattended-upgrades
  dpkg-reconfigure -plow unattended-upgrades
  ```
- Optional fail2ban for SSH:
  ```bash
  apt-get install -y fail2ban
  systemctl enable --now fail2ban
  ```
- Do not share the proxy or publish the credentials.
- Monitor:
  ```bash
  journalctl -u danted -f
  # or
  journalctl -u squid -f
  tail -f /var/log/squid/access.log
  ```
- If the VPS is compromised, the attacker gets your exit IP. Keep it minimal
  and rebuild it if you suspect anything.

## 9. Troubleshooting

| Symptom | Check | Fix |
|---|---|---|
| Panel Test fails | Is the service listening? `ss -ltnp \| grep <PORT>` | Start the service; check UFW and provider firewall |
| Squid/Dante fails to start | `journalctl -xeu squid -n 80 --no-pager` or `journalctl -xeu danted -n 80 --no-pager` | Read the first error. A busy port is the most common cause. |
| Port already in use | `ss -ltnp \| grep ':<PORT>'` | Pick a free port. `10443` is commonly used by Xray/3x-ui; try `20443` or `20000`. |
| Test OK, client fails auth | Username/password case | Re-enter exactly; re-run `htpasswd`/`chpasswd` |
| SOCKS5 connects but hangs | Dante logs `connect(2) ... Invalid argument` | Use the HTTP CONNECT option; Dante can be picky in some NAT/loopback setups |
| HTTP CONNECT returns 407 | Squid auth | Check `/etc/squid/passwd`, restart Squid |
| 403/denied | Squid access rules | Confirm `http_access allow authenticated` and `deny all` last |
| Domain does not work | DNS is orange-clouded | Set the A record to **DNS only** |
| Timeout to the VPS | Provider firewall | Open the same port in the cloud firewall |
| Slow | Far VPS / no BBR / overloaded | Move closer, enable BBR, use a bigger VPS |
| Website sees Cloudflare | Main exit not enabled | Check **Use this proxy as the main exit** in the server |
| TLS handshake failure | Raw ProxyIP forced as main exit | Use SOCKS5/HTTP, or a real SNI relay |

## 9b. If Squid returns 407 even though the password looks correct

This happens when an old Squid auth helper still holds the old password, or
when the NCSA helper/cache is stale. Use the repair script:

```bash
curl -fsSL https://raw.githubusercontent.com/jackh0006/CVS/main/scripts/repair-squid-auth.sh -o /root/repair-squid-auth.sh
sudo bash /root/repair-squid-auth.sh --port 7443 --user MHH06
```

It stops **only Squid and its auth helpers**, kills whatever owns the port,
creates the system user, writes a SHA-512 NCSA password file for both the
exact and lowercase username, sets `auth_param basic casesensitive on`, starts
Squid, tests locally with `--noproxy '*' --proxy-user`, and saves the
credentials to `/root/cvs-exit-proxy.txt` (0600).

If you want a completely clean port:

```bash
sudo bash /root/repair-squid-auth.sh --port 20443 --user MHH06
```

Then test from **outside the VPS** (not from the VPS itself):

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  --proxy http://<VPS_IP>:<PORT> \
  --proxy-user '<USER>:<PASS>' \
  https://www.google.com/generate_204
```

- `204` = working; update the panel.
- `407` = auth still wrong; the repair script prints the helper/log output.
- `000` = port blocked by the provider firewall or the service is not listening.

The VPS testing its own public IP can return `000` because many providers do not
support hairpin NAT. That is not a failure of the proxy.

## 10. Uninstall

```bash
# Dante
systemctl disable --now danted
rm -f /etc/systemd/system/danted.service.d/override.conf
# Squid
systemctl disable --now squid
rm -f /etc/systemd/system/squid.service.d/override.conf
# Firewall
ufw delete allow <PORT>/tcp
```

Then remove the upstream entry from the CVS panel and publish.

## 11. Bottom line

- Use **SOCKS5** for the lightest/fastest general exit, or **HTTP CONNECT** for
  the most predictable setup.
- Use a **custom port**, a **domain with DNS-only**, and a **username/password**.
- The website sees the VPS IP; your ISP still sees Cloudflare.
- SOCKS5/HTTP are not encrypted between Cloudflare and the VPS; destination
  HTTPS stays end-to-end encrypted.
- For 443-only maximum stealth on that hop, use a Raw ProxyIP SNI relay.
- Never force a Cloudflare clean IP or a CF-only ProxyIP as the main exit.
