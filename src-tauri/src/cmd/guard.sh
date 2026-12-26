#!/bin/bash
# Keeps this Mac from reaching Anthropic and, separately, OpenAI past G Verge, also while G Verge is off,
# crashed or not yet started. Runs as root: `install` once with the Mac password, then launchd calls `apply`
# at boot, every minute and whenever a switch file changes. `remove` takes everything away.
# The label, folder and anchor keep their first names, so the guards installed by 1.0.18 are replaced, not doubled.
version=2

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

# OpenAI serves from Cloudflare addresses shared with other sites, so it is closed by name instead:
# macOS asks these domains and all their subdomains only at an address inside the tunnel, where the
# engine answers. Outside the tunnel the rule below refuses the question at once.
openai_domains="openai.com chatgpt.com chat.com sora.com oaistatic.com oaiusercontent.com oaistatsig.com openaimerge.com"
tunnel_dns=198.18.0.2
resolver=/etc/resolver
mark="# G Verge: only through its tunnel"

claude_on() { [ ! -e "$home/control/off" ]; }
openai_on() { [ -e "$home/control/openai" ]; }

# Packets that G Verge carries leave from the tunnel's own address; everything else towards Anthropic is direct.
rules() {
  if claude_on; then
    printf 'table <claude> persist { %s }\n' "$(echo $addresses)"
    echo 'block return out quick inet from ! 198.18.0.0/15 to <claude>'
    echo 'block return out quick inet6 from ! fdfe:dcba:9876::/64 to <claude>'
  fi
  openai_on && echo "block return out quick inet from ! 198.18.0.0/15 to $tunnel_dns"
}

state() {
  printf '%s %s %s %s\n' "$1" "$version" "$(date +%s)" "$2" > "$home/state.new"
  chmod 644 "$home/state.new"
  mv -f "$home/state.new" "$home/state"
}

release() {
  [ -s "$token" ] && pfctl -X "$(cat "$token")" 2>/dev/null
  rm -f "$token"
}

ours() { [ "$(head -n 1 "$1" 2>/dev/null)" = "$mark" ]; }

# Writes or takes away the resolver files of OpenAI. Prints on, off, or foreign when a file is not ours.
names() {
  local changed= result=off name file
  openai_on && result=on
  for name in $openai_domains; do
    file=$resolver/$name
    if [ $result = on ]; then
      [ -e "$file" ] && ! ours "$file" && { result=foreign; continue; }
      ours "$file" && grep -qx "nameserver $tunnel_dns" "$file" && continue
      mkdir -p "$resolver"
      printf '%s\nnameserver %s\nport 53\ntimeout 2\n' "$mark" "$tunnel_dns" > "$file"
      chmod 644 "$file"
      changed=1
    elif ours "$file"; then
      rm -f "$file"
      changed=1
    fi
  done
  # Answers cached before the change would otherwise live on.
  [ -n "$changed" ] && { dscacheutil -flushcache; killall -HUP mDNSResponder; } 2>/dev/null
  echo $result
}

apply() {
  openai=$(names)
  if ! claude_on && ! openai_on; then
    pfctl -a "$anchor" -F all 2>/dev/null
    release
    state off off
    return
  fi
  claude=off
  claude_on && claude=on
  main=$(pfctl -sr 2>/dev/null)
  [ -z "$main" ] && pfctl -f /etc/pf.conf 2>/dev/null && main=$(pfctl -sr 2>/dev/null)
  # Another program replaced the system rule set; loading ours over it would break that program.
  # The names of OpenAI stay closed without the filter: outside the tunnel the question then waits and fails.
  if ! echo "$main" | grep -q '^anchor "com.apple/\*"'; then
    claude_on && claude=foreign
    state $claude "$openai"
    return
  fi
  loaded=$(pfctl -a "$anchor" -sr 2>/dev/null)
  if [ "$(echo "$loaded" | grep -c '^block')" != "$(rules | grep -c '^block')" ]; then
    if ! rules | pfctl -a "$anchor" -f - 2> "$home/log"; then
      claude_on && claude=failed
      state $claude "$openai"
      return
    fi
    # Connections opened before the rules would otherwise live on.
    if claude_on && ! echo "$loaded" | grep -q '<claude>'; then
      for net in 160.79.104.0/23 153.61.224.0/22; do pfctl -k 0.0.0.0/0 -k $net 2>/dev/null; done
      pfctl -k ::/0 -k 2607:6bc0::/48 2>/dev/null
    fi
  fi
  pfctl -s info 2>/dev/null | grep -q '^Status: Enabled' || rm -f "$token"
  [ -s "$token" ] || pfctl -E 2>&1 | sed -n 's/^Token : //p' > "$token"
  if ! pfctl -s info 2>/dev/null | grep -q '^Status: Enabled'; then
    claude_on && claude=failed
  fi
  state $claude "$openai"
}

remove() {
  launchctl bootout system/$label 2>/dev/null
  pfctl -a "$anchor" -F all 2>/dev/null
  release
  rm -f "$plist"
  for name in $openai_domains; do ours "$resolver/$name" && rm -f "$resolver/$name"; done
  { dscacheutil -flushcache; killall -HUP mDNSResponder; } 2>/dev/null
}

# install <service> <claude on|off> <openai on|off>: the service is the one whose state decides the result.
install() {
  remove
  mkdir -p "$home/control"
  cp "$0" "$home/guard.sh"
  chown -R root:wheel "$home"
  chmod 755 "$home" "$home/control"
  chmod 644 "$home/guard.sh"
  rm -f "$home/control/off" "$home/control/openai" "$home/state"
  [ "$2" = on ] || touch "$home/control/off"
  [ "$3" = on ] && touch "$home/control/openai"
  # The switches are files of the logged-in user, so turning the guard on and off needs no password.
  chown -R "$(stat -f %u /dev/console)" "$home/control"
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
  field=1
  [ "$1" = openai ] && field=4
  result=$(cut -d' ' -f$field "$home/state" 2>/dev/null)
  [ "$result" = on ] && exit 0
  echo "${result:-daemon}"
  exit 1
}

[ "$(id -u)" = 0 ] || { echo root; exit 1; }
case "$1" in
  install) install "$2" "$3" "$4" ;;
  apply) apply ;;
  remove) remove; rm -rf "$home" ;;
  *) exit 2 ;;
esac
