#!/bin/bash
# Keeps this Mac from reaching Anthropic past G Verge, also while G Verge is off, crashed or not yet started.
# Runs as root: `install` once with the Mac password, then launchd calls `apply` at boot, every minute and
# whenever the switch file changes. `remove` takes everything away.
version=1

home="/Library/Application Support/G Verge Guard"
label=app.gverge.claude-guard
plist=/Library/LaunchDaemons/$label.plist
# The system rule set evaluates every anchor under com.apple, so /etc/pf.conf stays untouched.
anchor=com.apple/050.gverge.claude
token=/var/run/$label.token

# Anthropic's published ranges, its own addresses at Google Cloud, the same through NAT64,
# and two documentation addresses that let a check see the block without touching Anthropic.
addresses="
160.79.104.0/23 153.61.224.0/22 2607:6bc0::/48
34.36.57.103 34.120.108.227 35.190.46.17 34.50.145.103 2600:1901:0:b25e::/64
64:ff9b::a04f:6800/119 64:ff9b::993d:e000/118
64:ff9b::2224:3967 64:ff9b::2278:6ce3 64:ff9b::23be:2e11 64:ff9b::2232:9167
192.0.2.1 2001:db8:6776::1
"

# Packets that G Verge carries leave from the tunnel's own address; everything else towards Anthropic is direct.
rules() {
  printf 'table <claude> persist { %s }\n' "$(echo $addresses)"
  echo 'block return out quick inet from ! 198.18.0.0/15 to <claude>'
  echo 'block return out quick inet6 from ! fdfe:dcba:9876::/64 to <claude>'
}

state() {
  printf '%s %s %s\n' "$1" "$version" "$(date +%s)" > "$home/state.new"
  chmod 644 "$home/state.new"
  mv -f "$home/state.new" "$home/state"
}

release() {
  [ -s "$token" ] && pfctl -X "$(cat "$token")" 2>/dev/null
  rm -f "$token"
}

apply() {
  if [ -e "$home/control/off" ]; then
    pfctl -a "$anchor" -F all 2>/dev/null
    release
    state off
    return
  fi
  main=$(pfctl -sr 2>/dev/null)
  [ -z "$main" ] && pfctl -f /etc/pf.conf 2>/dev/null && main=$(pfctl -sr 2>/dev/null)
  # Another program replaced the system rule set; loading ours over it would break that program.
  echo "$main" | grep -q '^anchor "com.apple/\*"' || { state foreign; return; }
  if [ "$(pfctl -a "$anchor" -sr 2>/dev/null | grep -c '^block')" != 2 ]; then
    if ! rules | pfctl -a "$anchor" -f - 2> "$home/log"; then
      state failed
      return
    fi
    # Connections opened before the rules would otherwise live on.
    for net in 160.79.104.0/23 153.61.224.0/22; do pfctl -k 0.0.0.0/0 -k $net 2>/dev/null; done
    pfctl -k ::/0 -k 2607:6bc0::/48 2>/dev/null
  fi
  pfctl -s info 2>/dev/null | grep -q '^Status: Enabled' || rm -f "$token"
  [ -s "$token" ] || pfctl -E 2>&1 | sed -n 's/^Token : //p' > "$token"
  if pfctl -s info 2>/dev/null | grep -q '^Status: Enabled'; then state on; else state failed; fi
}

remove() {
  launchctl bootout system/$label 2>/dev/null
  pfctl -a "$anchor" -F all 2>/dev/null
  release
  rm -f "$plist"
}

install() {
  remove
  mkdir -p "$home/control"
  cp "$0" "$home/guard.sh"
  chown -R root:wheel "$home"
  chmod 755 "$home" "$home/control"
  chmod 644 "$home/guard.sh"
  # The switch is a file of the logged-in user, so turning the guard on and off needs no password.
  chown "$(stat -f %u /dev/console)" "$home/control"
  rm -f "$home/control/off" "$home/state"
  cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$home/guard.sh</string><string>apply</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>60</integer>
  <key>ThrottleInterval</key><integer>1</integer>
  <key>WatchPaths</key><array><string>$home/control</string></array>
</dict>
</plist>
EOF
  chown root:wheel "$plist"
  chmod 644 "$plist"
  launchctl bootstrap system "$plist" || { sleep 2; launchctl bootstrap system "$plist"; } || { echo daemon; exit 1; }
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    [ -s "$home/state" ] && break
    sleep 0.5
  done
  result=$(cut -d' ' -f1 "$home/state" 2>/dev/null)
  [ "$result" = on ] && exit 0
  echo "${result:-daemon}"
  exit 1
}

[ "$(id -u)" = 0 ] || { echo root; exit 1; }
case "$1" in
  install) install ;;
  apply) apply ;;
  remove) remove; rm -rf "$home" ;;
  *) exit 2 ;;
esac
