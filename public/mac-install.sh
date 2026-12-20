#!/bin/bash
set -u
BASE="${1:-}"; CODE="${2:-}"
if [ -z "$BASE" ] || [ -z "$CODE" ]; then echo "usage: install.sh <base-url> <code>"; exit 2; fi
DIR="$HOME/Library/Application Support/JarvisMacBridge"
PLIST="$HOME/Library/LaunchAgents/com.moatazi.jarvis-mac-bridge.plist"
LABEL="com.moatazi.jarvis-mac-bridge"
echo "== Jarvis Mac bridge installer =="
mkdir -p "$DIR/lib" "$HOME/Library/LaunchAgents"
CONFIG=$(curl -fsSL "$BASE/v1/mac/enroll/$CODE/config") || { echo "FAILED: could not redeem the enrolment code"; exit 3; }
TOKEN=$(printf '%s' "$CONFIG" | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])' 2>/dev/null)
API=$(printf '%s' "$CONFIG" | python3 -c 'import sys,json;print(json.load(sys.stdin)["baseUrl"])' 2>/dev/null)
if [ -z "$TOKEN" ] || [ -z "$API" ]; then echo "FAILED: enrolment response was incomplete"; exit 4; fi
printf 'JARVIS_MAC_BRIDGE_TOKEN=%s\nJARVIS_BASE_URL=%s\n' "$TOKEN" "$API" > "$DIR/.env"
chmod 600 "$DIR/.env"
echo "config written to $DIR/.env"
curl -fsSL -H "authorization: Bearer $TOKEN" "$API/v1/mac/bridge/bundle" -o /tmp/jarvis-bridge-bundle.json || { echo "FAILED: could not download the bridge bundle"; exit 5; }
python3 - <<'PYEOF'
import json, os
base = os.path.expanduser('~/Library/Application Support/JarvisMacBridge')
data = json.load(open('/tmp/jarvis-bridge-bundle.json'))
for f in data['files']:
    p = os.path.join(base, f['path'])
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w').write(f['content'])
    print('wrote', p)
PYEOF
NODE_BIN="$HOME/.hermes/node/bin/node"
if [ ! -x "$NODE_BIN" ]; then
  if command -v node >/dev/null 2>&1; then NODE_BIN=$(command -v node); echo "using existing node at $NODE_BIN"; else
    ARCH=$(uname -m); case "$ARCH" in arm64) NARCH=arm64;; *) NARCH=x64;; esac
    VER=v20.18.1
    echo "installing Node $VER for darwin-$NARCH into ~/.hermes/node (nothing else is touched)"
    mkdir -p "$HOME/.hermes"
    curl -fsSL "https://nodejs.org/dist/$VER/node-$VER-darwin-$NARCH.tar.gz" -o /tmp/node.tar.gz || { echo "FAILED: could not download Node"; exit 6; }
    rm -rf "$HOME/.hermes/node"; mkdir -p "$HOME/.hermes/node"
    tar xzf /tmp/node.tar.gz -C "$HOME/.hermes/node" --strip-components=1 || { echo "FAILED: could not unpack Node"; exit 7; }
    NODE_BIN="$HOME/.hermes/node/bin/node"
  fi
fi
"$NODE_BIN" --version || { echo "FAILED: node is not runnable"; exit 8; }
cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$DIR/bridge.js</string>
  </array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/tmp/jarvis-mac-bridge.log</string>
  <key>StandardErrorPath</key><string>/tmp/jarvis-mac-bridge.error.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key><string>$HOME</string>
    <key>PATH</key><string>$HOME/.hermes/node/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
</dict>
</plist>
PLISTEOF
echo "launch agent written to $PLIST"
launchctl bootout gui/$(id -u)/$LABEL 2>/dev/null
launchctl bootstrap gui/$(id -u) "$PLIST" 2>/dev/null || launchctl load -w "$PLIST" 2>/dev/null
sleep 4
echo "== state =="
launchctl list | grep -E "$LABEL" || echo "bridge is NOT loaded"
echo "node: $NODE_BIN ($("$NODE_BIN" --version 2>/dev/null))"
echo "config: $DIR/.env (token hidden)"
echo "log: /tmp/jarvis-mac-bridge.error.log"
tail -3 /tmp/jarvis-mac-bridge.error.log 2>/dev/null
