#!/bin/sh
# Local CA and LAN server certificate for HTTPS on the local network.
# The CA is reused while valid. The server certificate is reissued when the
# LAN IP changes or it is within 30 days of expiry.
set -eu
cd "$(dirname "$0")/.."
TLS=data/tls
mkdir -p "$TLS"

LAN_IP="${LAN_IP:-}"
if [ -z "$LAN_IP" ]; then
  for iface in en0 en1 en2; do
    LAN_IP=$(ipconfig getifaddr "$iface" 2>/dev/null || true)
    [ -n "$LAN_IP" ] && break
  done
fi
if [ -z "$LAN_IP" ]; then
  echo "No LAN IP found. Re-run with LAN_IP=<address>." >&2
  exit 1
fi

RENEW_WINDOW=2592000

if [ ! -f "$TLS/ca.crt" ] || ! openssl x509 -checkend "$RENEW_WINDOW" -noout -in "$TLS/ca.crt" >/dev/null 2>&1; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$TLS/ca.key"
  openssl req -x509 -new -key "$TLS/ca.key" -sha256 -days 3650 -subj "/CN=Appamada Local CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$TLS/ca.crt"
  rm -f "$TLS/server.crt"
  echo "Created local CA: $TLS/ca.crt"
fi

current_ip=$(cat "$TLS/server.ip" 2>/dev/null || true)
if [ ! -f "$TLS/server.crt" ] || [ "$current_ip" != "$LAN_IP" ] || ! openssl x509 -checkend "$RENEW_WINDOW" -noout -in "$TLS/server.crt" >/dev/null 2>&1; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$TLS/server.key"
  openssl req -new -key "$TLS/server.key" -subj "/CN=$LAN_IP" -out "$TLS/server.csr"
  printf 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1,DNS:localhost,IP:%s\n' "$LAN_IP" > "$TLS/server.ext"
  openssl x509 -req -in "$TLS/server.csr" -CA "$TLS/ca.crt" -CAkey "$TLS/ca.key" -CAcreateserial \
    -sha256 -days 365 -extfile "$TLS/server.ext" -out "$TLS/server.crt"
  printf '%s\n' "$LAN_IP" > "$TLS/server.ip"
  rm -f "$TLS/server.csr" "$TLS/server.ext"
  echo "Issued server certificate for $LAN_IP"
fi

echo "LAN_IP=$LAN_IP"
