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

export PATH="$HOME/.local/bin:$PATH"
HERMES_HOME=/opt/hermes-home
# Pinned to the commit the operator runs and tested (v0.22.5). The installer script itself is pinned by
# checksum: if upstream changes it this stops, and the pin is reviewed and bumped here.
HERMES_COMMIT=bf0203a794a07aac3ff764972ab9087baa4e4f4e
HERMES_INSTALLER_SHA256=8d965a522cc93defb2690c3928591fb0a2a8b85e8ed727efe385cf868a89068a
if ! need hermes; then
  curl -fsSL "$HERMES_INSTALL_URL" -o /tmp/hermes-install.sh
  echo "$HERMES_INSTALLER_SHA256  /tmp/hermes-install.sh" | sha256sum -c - >/dev/null \
    || { echo "hermes installer changed upstream (sha256 $(sha256sum /tmp/hermes-install.sh | cut -d' ' -f1)); review it, then bump HERMES_INSTALLER_SHA256" >&2; exit 4; }
  bash /tmp/hermes-install.sh --non-interactive --commit "$HERMES_COMMIT" --hermes-home "$HERMES_HOME"
fi
need hermes || { echo "hermes not on PATH after install" >&2; exit 5; }
echo "hermes $(hermes --version 2>&1 | head -1)"

# The agent's identity, provider and skill. The Venice key is not here: hermes-run reads it from tmpfs.
install -d -m 0700 "$HERMES_HOME" "$HERMES_HOME/skills"
install -m 0600 /opt/keyd/hermes/config.yaml "$HERMES_HOME/config.yaml"
install -m 0600 /opt/keyd/hermes/SOUL.md "$HERMES_HOME/SOUL.md"
touch "$HERMES_HOME/.no-bundled-skills"
rm -rf "$HERMES_HOME/skills/dao-liquidity-planner"
cp -r /opt/keyd/dao-liquidity-planner "$HERMES_HOME/skills/dao-liquidity-planner"
install -m 0644 /opt/keyd/dao.sepolia.json "$HERMES_HOME/skills/dao-liquidity-planner/dao.json"
echo "hermes configured: provider custom (Venice), skill dao-liquidity-planner"

cat > /usr/local/bin/hermes-run <<'LAUNCHER'
#!/usr/bin/env bash
# Run Hermes as the Everhomie agent, with the Venice key from tmpfs (lost on reboot: rerun everfleet up).
set -euo pipefail
[[ -r /run/keyd/venice ]] || { echo "no Venice key in /run/keyd/venice" >&2; exit 1; }
export PATH="$HOME/.local/bin:$PATH" HERMES_HOME=/opt/hermes-home
HERMES_CUSTOM_API_VENICE_AI_API_KEY=$(cat /run/keyd/venice); export HERMES_CUSTOM_API_VENICE_AI_API_KEY
exec hermes "$@"
LAUNCHER
chmod 0755 /usr/local/bin/hermes-run
echo "bootstrap ok"
