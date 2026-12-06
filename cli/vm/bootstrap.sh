#!/usr/bin/env bash
# Runs on the agent VM as root, piped over the post-quantum SSH session by `everfleet up`:
#   ssh <vm> 'bash -s' < bootstrap.sh
# Idempotent. Installs a pinned Node, keyd's dependencies (from the lockfile) and Hermes, and writes the
# launcher that loads the Venice key from tmpfs. The Venice key is NOT handled here: `everfleet up`
# pushes it over stdin afterwards.
set -euo pipefail

NODE_VERSION=v22.12.0
NODE_SHA256=22982235e1b71fa8850f82edd09cdae7e3f32df1764a9ec298c72d25ef2c164f   # nodejs.org SHASUMS256.txt, linux-x64
HERMES_INSTALL_URL=https://hermes-agent.nousresearch.com/install.sh
export DEBIAN_FRONTEND=noninteractive

need() { command -v "$1" >/dev/null 2>&1; }

if ! need node || [[ "$(node -v)" != "$NODE_VERSION" ]]; then
  apt-get update -qq && apt-get install -y -qq curl xz-utils git ca-certificates >/dev/null
  tmp=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz" -o "$tmp/node.tar.xz"
  echo "$NODE_SHA256  $tmp/node.tar.xz" | sha256sum -c - >/dev/null
  tar -xJf "$tmp/node.tar.xz" -C /usr/local --strip-components=1
  rm -rf "$tmp"
fi
echo "node $(node -v)"

# keyd was unpacked into /opt/keyd by the CLI (keyd.mjs, package.json, package-lock.json).
(cd /opt/keyd && npm ci --omit=dev --silent)
install -d -m 0700 /run/keyd
ln -sf /opt/keyd/keyd.mjs /usr/local/bin/keyd && chmod +x /opt/keyd/keyd.mjs
echo "keyd installed"

# tmpfs: /run is RAM-backed on systemd images; refuse to continue if it is not, so the key never hits disk.
fs=$(stat -f -c %T /run)
[[ "$fs" == tmpfs ]] || { echo "/run is $fs, not tmpfs: refusing to hold keys here" >&2; exit 3; }

if ! need hermes; then
  curl -fsSL "$HERMES_INSTALL_URL" -o /tmp/hermes-install.sh
  echo "hermes installer sha256 $(sha256sum /tmp/hermes-install.sh | cut -d' ' -f1)"   # recorded, not pinned
  bash /tmp/hermes-install.sh
fi

cat > /usr/local/bin/hermes-run <<'EOF'
#!/usr/bin/env bash
# Start Hermes with the Venice key from tmpfs. Venice is an OpenAI-compatible endpoint.
set -euo pipefail
[[ -r /run/keyd/venice ]] || { echo "no Venice key in /run/keyd/venice (lost on reboot: rerun everfleet up)" >&2; exit 1; }
export OPENAI_BASE_URL=https://api.venice.ai/api/v1
OPENAI_API_KEY=$(cat /run/keyd/venice); export OPENAI_API_KEY
exec hermes "$@"
EOF
chmod 0755 /usr/local/bin/hermes-run
echo "bootstrap ok"
