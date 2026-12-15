#!/bin/bash
# Review evidence from the Mac (iPhone capture chain). READ-ONLY: it starts,
# stops, installs and edits nothing. No sudo needed.
#
#   bash ~/darkwar-platform/scripts/review/host-mac.sh
#
# Writes $OUT_DIR/host-<hostname>.txt. Secrets never enter it: for .env files
# only the key NAMES are listed, and log lines are cut to 200 characters.
# Skim the file before it goes anywhere but this machine anyway.
#
# The one network call is `git fetch origin main`, to say how far behind main
# the running code is. It moves no branch. Plain bash 3.2 (the macOS one).

REPO="${REPO:-$HOME/darkwar-platform}"
DATA="${DW_DATA_DIR:-$HOME/dw-data}"
OUT_DIR="${OUT_DIR:-$DATA/review/$(date +%Y-%m-%d)}"
HERE="$(cd "$(dirname "$0")" && pwd)"
LABEL="com.darkwar.iphone"

short() { tr -s '[:space:]' ' ' | cut -c1-200; }

report() {
  echo "# Review evidence - host $(hostname -s)"
  echo "utc=$(date -u +%Y-%m-%dT%H:%M:%SZ) user=$(id -un)"

  echo; echo "## main checkout"
  if [ -d "$REPO/.git" ]; then
    git -C "$REPO" fetch --quiet origin main 2>/dev/null
    echo "branch=$(git -C "$REPO" branch --show-current) (should be main)"
    echo "HEAD=$(git -C "$REPO" log -1 --format='%h %cI' HEAD)" \
      "origin/main=$(git -C "$REPO" log -1 --format='%h %cI' origin/main)" \
      "ahead/behind=$(git -C "$REPO" rev-list --left-right --count HEAD...origin/main | tr '\t' ' ')" \
      "dirty_files=$(git -C "$REPO" status --porcelain | wc -l | tr -d ' ')"
    echo "last collector change on origin/main=$(git -C "$REPO" log -1 --format=%cI origin/main -- services/collector)"
  else
    echo "no git checkout at $REPO"
  fi
  if command -v uv >/dev/null 2>&1 && [ -d "$REPO/services/collector" ]; then
    echo 'venv vs uv.lock (uv sync --locked --dry-run; anything but "no changes" = venv is stale):'
    uv sync --locked --dry-run --directory "$REPO/services/collector" 2>&1 | tail -8 | sed 's/^/  /'
  fi

  echo; echo "## launchd agent ($LABEL)"
  if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
    launchctl print "gui/$(id -u)/$LABEL" | grep -E '^[[:space:]]*(state|pid|runs|last exit code|last terminating signal) =' | sed 's/^[[:space:]]*/  /'
  else
    echo "  not loaded"
  fi
  launchctl list | grep -i darkwar | sed 's/^/  list: /'

  echo; echo "## collector processes"
  ps -axo pid=,ppid=,lstart=,command= | grep -E 'dw-iphone|dw-collector|dw-sync|dw-notify|rvictl|tcpdump' | grep -v grep \
    | while IFS= read -r line; do echo "  $line" | short; echo; done

  echo; echo "## journals (read-only)"
  py="$REPO/services/collector/.venv/bin/python"
  [ -x "$py" ] || py="$(command -v python3)"
  set --
  for j in "$DATA/iphone.db" "$DATA/collector.db"; do [ -f "$j" ] && set -- "$@" "$j"; done
  if [ "$#" -eq 0 ]; then echo "no journal under $DATA"; else "$py" -I "$HERE/journal_stats.py" "$@"; fi

  echo; echo "## logs (last 3000 lines of each)"
  for log in "$DATA"/logs/*.log; do
    [ -f "$log" ] || continue
    size=$(du -m "$log" | cut -f1)
    mtime=$(date -u -r "$log" +%Y-%m-%dT%H:%M:%SZ)
    hits=$(tail -n 3000 "$log" | grep -E 'Traceback|ERROR|CRITICAL|Exception|failed=' | grep -v 'failed=0')
    count=$(printf '%s' "$hits" | grep -c .)
    echo "$(basename "$log"): ${size} MB, last write $mtime, $count matching lines in tail"
    printf '%s\n' "$hits" | tail -5 | while IFS= read -r h; do [ -n "$h" ] && echo "  $(echo "$h" | short)"; done
  done

  echo; echo "## disk"
  df -h "$HOME" | tail -1 | awk '{print "home volume: free " $4 " of " $2}'

  echo; echo "## exposure if this machine is lost or reached remotely"
  echo "filevault: $(fdesetup status 2>&1 | head -1)"
  echo "firewall: $(/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate 2>&1 | head -1)"
  if netstat -an -p tcp 2>/dev/null | grep -qE '\.22 .*LISTEN'; then echo "ssh (remote login): LISTENING"; else echo "ssh (remote login): not listening"; fi
  if netstat -an -p tcp 2>/dev/null | grep -qE '\.5900 .*LISTEN'; then echo "screen sharing: LISTENING"; else echo "screen sharing: not listening"; fi
  if defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser >/dev/null 2>&1; then
    echo "auto login: ON"
  else
    echo "auto login: off"
  fi
  for root in "$DATA" "$HOME/Desktop" "$HOME/Downloads" "$HOME/Documents"; do
    [ -d "$root" ] || continue
    n=$(find "$root" -maxdepth 4 -type f \( -name '*.pcap' -o -name '*.pcapng' \) 2>/dev/null | wc -l | tr -d ' ')
    if [ "$n" -gt 0 ]; then
      kb=$(find "$root" -maxdepth 4 -type f \( -name '*.pcap' -o -name '*.pcapng' \) -exec du -k {} + 2>/dev/null | awk '{s+=$1} END {print s}')
      echo "pcaps under $root: $n files, $((kb / 1024)) MB (carry the collector UID + session signature)"
    fi
  done
  for f in "$REPO/.env" "$REPO/services/collector/.env" "$DATA/.env" "$REPO"/apps/*/.env*; do
    [ -f "$f" ] || continue
    keys=$(grep -E '^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*[[:space:]]*=' "$f" \
      | sed -E 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*).*/\2/' | paste -sd, -)
    echo "env file $f: keys=[$keys] mode=$(stat -f '%Sp %Su' "$f")"
  done
  echo "shell environment variable names: [$(env | cut -d= -f1 | grep -E 'KEY|TOKEN|SECRET|PASSWORD|SUPABASE|DISCORD|DW_' | sort | paste -sd, -)]"

  if command -v gcloud >/dev/null 2>&1; then
    echo; echo "## cloud VMs (gcloud, read-only list)"
    gcloud compute instances list --format='table(name,zone.basename(),status,lastStartTimestamp)' 2>&1 | head -10
  fi
}

mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/host-$(hostname -s).txt"
report 2>&1 | tee "$OUT"
echo
echo "written: $OUT"
