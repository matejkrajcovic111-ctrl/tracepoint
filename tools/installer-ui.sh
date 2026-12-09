# shellcheck shell=bash
# How the installer (install.sh) and the updater (get.sh) draw: numbered steps with a ✔ and their time, a spinner
# and a timer on the running step, a progress bar under it, warnings, a failure with the end of the log, a summary
# card. Bash and ANSI escapes only, nothing to install.
#
# Rich when stdout is a terminal, TERM is not dumb, NO_COLOR is unset and TP_PLAIN is not 1; otherwise plain text
# (`==> [n/N] step`), so a captured or unattended install stays readable. The output of the commands themselves
# goes to the install log (TP_INSTALL_LOG, default /var/log/tracepoint-install.log), shown on a failure.

UI_RICH=0
UI_N=0          # the step running (or last run)
UI_TOTAL=0      # the steps this run will do (0 = not known)
UI_NAME=""      # the running step's name; empty when none runs
UI_T0=0         # when it started (seconds)
UI_SPIN_PID=""  # the spinner's process while it runs
UI_LOG=""
UI_BAR_W=32
UI_ECHO_OFF=0  # ui_secret turned the terminal's echo off (on fd 3)

ui_init() {
  UI_LOG=${TP_INSTALL_LOG:-/var/log/tracepoint-install.log}
  if ! { (umask 077; : >> "$UI_LOG") && chmod 600 "$UI_LOG"; } 2>/dev/null; then
    UI_LOG=$(mktemp "${TMPDIR:-/tmp}/tracepoint-install.XXXXXX.log")
  fi
  printf '\n== tracepoint install %s ==\n' "$(date '+%Y-%m-%d %H:%M:%S')" >> "$UI_LOG"
  UI_RICH=0
  if [ "${TP_UI_FORCE:-}" = rich ]; then UI_RICH=1
  elif [ -t 1 ] && [ "${TERM:-dumb}" != dumb ] && [ -z "${NO_COLOR:-}" ] && [ "${TP_PLAIN:-}" != 1 ]; then UI_RICH=1
  fi
  if [ "$UI_RICH" = 1 ]; then
    U_B=$'\033[1m' U_D=$'\033[2m' U_0=$'\033[0m' U_RED=$'\033[31m' U_GRN=$'\033[32m' U_YEL=$'\033[33m'
    if [ "${COLORTERM:-}" = truecolor ] || [ "${COLORTERM:-}" = 24bit ]; then U_TRUE=1; else U_TRUE=0; fi
    U_ACC=$(ui_rgb 80 220 255) U_ACC2=$(ui_rgb 170 120 255)
  else
    U_B="" U_D="" U_0="" U_RED="" U_GRN="" U_YEL="" U_ACC="" U_ACC2="" U_TRUE=0
  fi
  trap 'ui_cleanup' EXIT
  trap 'ui_cleanup; exit 130' INT TERM
}

ui_rgb() { # r g b: the foreground escape, truecolor when the terminal has it, else the nearest of the 256 colours
  if [ "${U_TRUE:-0}" = 1 ]; then printf '\033[38;2;%d;%d;%dm' "$1" "$2" "$3"
  else printf '\033[38;5;%dm' $((16 + 36 * ($1 * 5 / 255) + 6 * ($2 * 5 / 255) + $3 * 5 / 255)); fi
}

ui_total() { UI_TOTAL=$1; }

ui_secs() { # seconds: 7s, 1m 05s
  if [ "$1" -lt 60 ]; then printf '%ds' "$1"; else printf '%dm %02ds' $(($1 / 60)) $(($1 % 60)); fi
}

ui_bar() { # the progress bar line: done steps of the total
  local done=$1 total=$UI_TOTAL f pct i s=""
  [ "$total" -gt 0 ] || return 0
  [ "$done" -le "$total" ] || done=$total
  f=$((done * UI_BAR_W / total)); pct=$((done * 100 / total))
  for ((i = 0; i < UI_BAR_W; i++)); do
    if [ "$i" -lt "$f" ]; then s+="━"; else [ "$i" = "$f" ] && s+="$U_0$U_D"; s+="─"; fi
  done
  printf '  %s%s%s  %s%d/%d%s  %3d%%' "$U_ACC" "$s" "$U_0" "$U_B" "$done" "$total" "$U_0" "$pct"
}

ui_spin_start() { # draws the running step and the bar every 0.1 s until stopped
  [ "$UI_RICH" = 1 ] && [ -n "$UI_NAME" ] || return 0
  ui_spin_stop
  printf '\033[?25l'
  (
    trap 'exit 0' TERM
    frames=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)
    k=0
    while :; do
      e=$(( $(date +%s) - UI_T0 ))
      printf '\r\033[K  %s%s%s %s  %s%d:%02d%s\n\033[K%s\033[1A\r' "$U_ACC" "${frames[k % 10]}" "$U_0" "$UI_NAME" \
        "$U_D" $((e / 60)) $((e % 60)) "$U_0" "$(ui_bar $((UI_N - 1)))"
      k=$((k + 1))
      sleep 0.1
    done
  ) &
  UI_SPIN_PID=$!
}

ui_spin_stop() { # stops the spinner and clears its two lines; the cursor stays where the step line was
  if [ -n "$UI_SPIN_PID" ]; then
    kill "$UI_SPIN_PID" 2>/dev/null || true
    wait "$UI_SPIN_PID" 2>/dev/null || true
    UI_SPIN_PID=""
    printf '\r\033[K\n\033[K\033[1A\r'
  fi
}

ui_step() { # name: ends the running step and starts this one
  [ -z "$UI_NAME" ] || ui_done
  UI_N=$((UI_N + 1))
  UI_NAME=$1
  UI_T0=$(date +%s)
  printf '\n-- [%d/%d] %s\n' "$UI_N" "$UI_TOTAL" "$1" >> "$UI_LOG"
  if [ "$UI_RICH" = 1 ]; then ui_spin_start
  elif [ "$UI_TOTAL" -gt 0 ]; then printf '==> [%d/%d] %s\n' "$UI_N" "$UI_TOTAL" "$1"
  else printf '==> %s\n' "$1"; fi
}

ui_done() { # [note]: ends the running step (✔ with its time, or the note)
  [ -n "$UI_NAME" ] || return 0
  local name=$UI_NAME note=${1:-}
  UI_NAME=""
  if [ "$UI_RICH" = 1 ]; then
    ui_spin_stop
    [ -n "$note" ] || note=$(ui_secs $(( $(date +%s) - UI_T0 )))
    printf '  %s✔%s %-44s %s%s%s\n' "$U_GRN" "$U_0" "$name" "$U_D" "$note" "$U_0"
    if [ "$UI_N" -ge "$UI_TOTAL" ] && [ "$UI_TOTAL" -gt 0 ]; then printf '%s\n' "$(ui_bar "$UI_N")"
    else printf '%s\r' "$(ui_bar "$UI_N")"; fi
  elif [ -n "$note" ]; then
    printf '    %s\n' "$note"
  fi
}

ui_run() { # command…: runs it with its output in the log; returns its status
  "$@" >> "$UI_LOG" 2>&1 </dev/null
}

ui_warn() { # message: a note above the running step
  if [ "$UI_RICH" = 1 ]; then
    ui_spin_stop
    printf '  %s! %s%s\n' "$U_YEL" "$*" "$U_0" >&2
    ui_spin_start
  else
    printf 'Note: %s\n' "$*" >&2
  fi
  printf 'Note: %s\n' "$*" >> "$UI_LOG"
}

ui_fail() { # message: the running step failed; the end of the log follows (the caller exits)
  local name=$UI_NAME
  UI_NAME=""
  ui_spin_stop
  if [ "$UI_RICH" = 1 ]; then
    [ -z "$name" ] || printf '  %s✖ %s%s\n' "$U_RED" "$name" "$U_0" >&2
    printf '\n  %s%stracepoint install stopped:%s %s\n' "$U_B" "$U_RED" "$U_0" "$*" >&2
  else
    printf '\ntracepoint install stopped: %s\n' "$*" >&2
  fi
  printf 'STOPPED: %s\n' "$*" >> "$UI_LOG"
  if [ -n "$UI_LOG" ] && [ -s "$UI_LOG" ]; then
    printf '\n  %sThe last lines of the install log (%s):%s\n' "$U_D" "$UI_LOG" "$U_0" >&2
    tail -n 21 "$UI_LOG" | head -n 20 | sed "s/^/    /" >&2
  fi
  printf '\033[?25h' >&2
}

ui_pause() { ui_spin_stop; printf '%s' "$([ "$UI_RICH" = 1 ] && printf '\033[?25h')"; }
ui_resume() { ui_spin_start; }

ui_card() { # title line…: the summary in a rounded box (plain: the title and indented lines)
  local title=$1 l w=0
  shift
  if [ "$UI_RICH" != 1 ]; then
    printf '%s\n' "$title"
    for l in "$@"; do printf '  %s\n' "$l"; done
    return 0
  fi
  for l in "$title" "$@"; do [ "${#l}" -le "$w" ] || w=${#l}; done
  w=$((w + 2))
  local rule
  rule=$(printf '%*s' "$((w - ${#title} - 3))" '' | sed 's/ /─/g')
  printf '\n  %s╭─ %s%s%s %s╮%s\n' "$U_ACC" "$U_B" "$title" "$U_0$U_ACC" "$rule" "$U_0"
  for l in "$@"; do printf '  %s│%s %-*s %s│%s\n' "$U_ACC" "$U_0" "$((w - 2))" "$l" "$U_ACC" "$U_0"; done
  printf '  %s╰%s╯%s\n' "$U_ACC" "$(printf '%*s' "$w" '' | sed 's/ /─/g')" "$U_0"
}

ui_cleanup() { # stops the spinner and gives the terminal back as it was; safe to call again
  ui_spin_stop
  if [ "$UI_RICH" = 1 ]; then printf '\033[?25h'; fi
  if [ "${UI_ECHO_OFF:-0}" = 1 ]; then { stty echo <&3; } 2>/dev/null || true; UI_ECHO_OFF=0; fi
}
