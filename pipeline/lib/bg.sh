#!/usr/bin/env bash
# Background jobs without systemd: a job is a process group started with setsid; its state is in $WF_HOME/jobs/<name>.*
#   bg.sh start <name> <log file> <command> [args...]   refuses when <name> is already running
#   bg.sh stop <name>                                    stops the whole process group (TERM, then KILL after 20 s)
#   bg.sh status [name]                                  name: running|exited <rc>|unknown  (all jobs without a name)
#   bg.sh running <name>                                 exit 0 when running
set -uo pipefail
. "$(dirname "$0")/env.sh"
J=$WF_HOME/jobs; mkdir -p "$J"
alive() { local p; p=$(cat "$J/$1.pid" 2>/dev/null) || return 1; kill -0 "$p" 2>/dev/null; }
case "${1:-status}" in
  start)
    name=${2:?name}; log=${3:?log}; shift 3
    alive "$name" && { echo "busy: $name is running (pid $(cat "$J/$name.pid"))"; exit 1; }
    rm -f "$J/$name.rc" "$J/$name.fg"; mkdir -p "$(dirname "$log")"   # .fg: left by a terminal job that was killed
    printf '%s\n' "$*" >"$J/$name.cmd"; date +%s >"$J/$name.started"; echo "$log" >"$J/$name.log"
    setsid bash -c 'j=$1; log=$2; shift 2; "$@" >>"$log" 2>&1 </dev/null; echo $? >"$j.rc"' _ "$J/$name" "$log" "$@" </dev/null >/dev/null 2>&1 &
    echo $! >"$J/$name.pid"
    echo "started $name (pid $!): log $log" ;;
  stop)
    name=${2:?name}; alive "$name" || { echo "$name is not running"; exit 0; }
    [ -f "$J/$name.fg" ] && { echo "$name runs in a terminal (pid $(cat "$J/$name.pid")): stop it there with Ctrl+C"; exit 1; }
    p=$(cat "$J/$name.pid")
    # `timeout` puts the agent in a process group of its own: TERM the groups of every process under the job, not only the job's
    # (2026-12-09: a stopped queue left its pi agent running under timeout for up to 90 minutes)
    groups=$(ps -eo pid=,ppid=,pgid= | awk -v root="$p" '{ par[$1] = $2; grp[$1] = $3 } END {
      for (q in par) { r = q; for (i = 0; i < 64 && r != "" && r != root && r > 1; i++) r = par[r]; if (r == root) g[grp[q]] = 1 }
      g[root] = 1; for (x in g) print x }')
    for g in $groups; do kill -TERM -- "-$g" 2>/dev/null; done
    for _ in $(seq 20); do alive "$name" || break; sleep 1; done
    for g in $groups; do kill -KILL -- "-$g" 2>/dev/null; done
    [ -f "$J/$name.rc" ] || echo 143 >"$J/$name.rc"; echo "stopped $name" ;;
  running) alive "${2:?name}" ;;
  status)
    for f in "$J"/*.pid; do
      [ -e "$f" ] || continue; n=$(basename "$f" .pid); [ -n "${2:-}" ] && [ "$n" != "$2" ] && continue
      if alive "$n"; then echo "$n: running$([ -f "$J/$n.fg" ] && echo " in a terminal") since $(date -d @"$(cat "$J/$n.started")" '+%F %T') - $(cat "$J/$n.cmd")"
      elif [ -f "$J/$n.rc" ]; then echo "$n: exited $(cat "$J/$n.rc")"; else echo "$n: unknown"; fi
    done ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
