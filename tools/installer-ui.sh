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
UI_LOG=/dev/null  # until ui_init
UI_BAR_W=32
# Colours (empty until ui_init finds a terminal for them)
U_B="" U_D="" U_0="" U_RED="" U_GRN="" U_YEL="" U_ACC="" U_ACC2="" U_TRUE=0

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
  trap 'ui_exit "$?"' EXIT
  trap 'ui_cleanup; exit 130' INT TERM
}

ui_exit() { # status: on the way out; a step that a failing command ended (set -e, no die) still says so
  if [ "$1" != 0 ] && [ -n "$UI_NAME" ]; then ui_fail "the step \"$UI_NAME\" failed (exit $1)"; fi
  ui_cleanup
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
  [ -z "$UI_NAME" ] || ui_done ""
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
  local was=$UI_SPIN_PID
  if [ "$UI_RICH" = 1 ]; then
    ui_spin_stop
    printf '  %s! %s%s\n' "$U_YEL" "$*" "$U_0" >&2
    [ -z "$was" ] || ui_spin_start
  else
    printf 'Note: %s\n' "$*" >&2
  fi
  printf 'Note: %s\n' "$*" >> "$UI_LOG"
}

ui_note() { # message: an information line (dimmed)
  local was=$UI_SPIN_PID
  ui_spin_stop
  if [ "$UI_RICH" = 1 ]; then printf '  %s· %s%s\n' "$U_D" "$*" "$U_0"; else printf '%s\n' "$*"; fi
  [ -z "$was" ] || ui_spin_start
  printf '%s\n' "$*" >> "$UI_LOG"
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
  if [ -f "$UI_LOG" ] && [ -s "$UI_LOG" ]; then
    printf '\n  %sThe last lines of the install log (%s):%s\n' "$U_D" "$UI_LOG" "$U_0" >&2
    tail -n 21 "$UI_LOG" | head -n 20 | sed "s/^/    /" >&2
  fi
  [ "$UI_RICH" != 1 ] || printf '\033[?25h' >&2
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
  if [ -t 3 ]; then { stty echo <&3; } 2>/dev/null || true; fi
}

# ---------------------------------------------------------------- the logo
# One glyph per element, so it draws the same whatever the locale (bash counts bytes without a UTF-8 one).
UI_LOGO1=(▀ █ ▀ ' ' █ ▀ █ ' ' ▄ ▀ █ ' ' █ ▀ ▀ ' ' █ ▀ ▀ ' ' █ ▀ █ ' ' █ ▀ █ ' ' █ ' ' █ ▄ ' ' █ ' ' ▀ █ ▀)
UI_LOGO2=(' ' █ ' ' ' ' █ ▀ ▄ ' ' █ ▀ █ ' ' █ ▄ ▄ ' ' █ █ ▄ ' ' █ ▀ ▀ ' ' █ ▄ █ ' ' █ ' ' █ ' ' ▀ █ ' ' ' ' █ ' ')
UI_TAG='point clouds, as a team'

ui_logo() { # subtitle: the name, drawn by a scan line sweeping across it while points fly in (plain: one line)
  [ "${TP_UI_LOGO_SHOWN:-}" != 1 ] || return 0
  export TP_UI_LOGO_SHOWN=1
  if [ "$UI_RICH" != 1 ]; then printf 'tracepoint — %s\n' "$1"; return 0; fi
  local w=${#UI_LOGO1[@]} inner=48 c i col=() r g fr row1 row2 tag dots ch pos
  for ((i = 0; i < w; i++)); do # cyan → violet, one colour per column
    r=$((80 + 90 * i / (w - 1))); g=$((220 - 100 * i / (w - 1)))
    col[i]=$(ui_rgb "$r" "$g" 255)
  done
  local edge
  edge=$(printf '%*s' "$inner" '' | sed 's/ /─/g')
  printf '\n\033[?25l  %s╭%s╮%s\n' "$U_ACC" "$edge" "$U_0"
  for fr in 0 1 2 3 4 5 6 7 8 9 10 11 12 13; do
    c=$((fr * (w + 3) / 13)) # the scan line's column
    row1="" row2=""
    for ((i = 0; i < w; i++)); do
      if [ "$i" -lt "$c" ]; then row1+="${col[i]}${UI_LOGO1[i]}"; row2+="${col[i]}${UI_LOGO2[i]}"
      elif [ "$i" = "$c" ]; then row1+=$'\033[1;97m'"│"; row2+=$'\033[1;97m'"│"
      elif [ $(( (i * 7 + fr * 3) % 11 )) = 0 ]; then row1+="$U_D$U_ACC2·"; row2+=" "
      elif [ $(( (i * 5 + fr * 7) % 13 )) = 0 ]; then row1+=" "; row2+="$U_D$U_ACC·"
      else row1+=" "; row2+=" "; fi
      row1+="$U_0"; row2+="$U_0"
    done
    # points drifting in from the right on the tagline row, settling as the scan ends
    dots=""
    for ((i = 0; i < 4; i++)); do
      pos=$(( 3 + i * 4 + (13 - fr) * (3 + i) ))
      [ "$pos" -lt $((inner - 4)) ] || continue
      dots+="\033[$((pos + 4))G${col[$(( (i * 9) % w ))]}·$U_0"
    done
    tag=""
    [ "$fr" -lt 9 ] || tag="\033[24G$U_D$UI_TAG$U_0"
    [ "$fr" = 0 ] || printf '\033[3A'
    printf '\r\033[K  %s│%s   %s%*s%s│%s\n' "$U_ACC" "$U_0" "$row1" $((inner - 3 - w)) '' "$U_ACC" "$U_0"
    printf '\r\033[K  %s│%s   %s%*s%s│%s\n' "$U_ACC" "$U_0" "$row2" $((inner - 3 - w)) '' "$U_ACC" "$U_0"
    printf '\r\033[K  %s│%s%*s%s│%s' "$U_ACC" "$U_0" "$inner" '' "$U_ACC" "$U_0"
    ch=$(printf '%b%b' "$dots" "$tag"); printf '%s\n' "$ch"
    sleep 0.07
  done
  # the final frame: the whole name, the tagline after a few settled points
  printf '\033[3A'
  row1="" row2=""
  for ((i = 0; i < w; i++)); do row1+="${col[i]}${UI_LOGO1[i]}"; row2+="${col[i]}${UI_LOGO2[i]}"; done
  printf '\r\033[K  %s│%s   %s%s%*s%s│%s\n' "$U_ACC" "$U_0" "$U_B" "$row1" $((inner - 3 - w)) '' "$U_ACC" "$U_0"
  printf '\r\033[K  %s│%s   %s%s%*s%s│%s\n' "$U_ACC" "$U_0" "$U_B" "$row2" $((inner - 3 - w)) '' "$U_ACC" "$U_0"
  printf '\r\033[K  %s│%s   %s·  ·   ·    ·  ·   %s%s%s%*s%s│%s\n' "$U_ACC" "$U_0" "${col[4]}" "$U_0$U_D" "$UI_TAG" "$U_0" \
    $((inner - 22 - ${#UI_TAG})) '' "$U_ACC" "$U_0"
  printf '  %s╰%s╯%s\n' "$U_ACC" "$edge" "$U_0"
  printf '   %s%s%s\n\n\033[?25h' "$U_D" "$1" "$U_0"
}

# ---------------------------------------------------------------- hidden input
ui_secret() { # prompt: reads one line from fd 3 without showing it (• per character in rich mode); prints it
  local out=${TP_TTY_OUT:-/dev/tty} v="" c
  if [ ! -t 3 ]; then # answers from a file (tests) or nothing to read
    printf '%s: ' "$1" > "$out"
    IFS= read -r v <&3 || true
    printf '%s\n' "${v%$'\r'}"
    return 0
  fi
  # Echo off before the prompt shows: typing (or a paste) that comes at once is never shown.
  stty -echo <&3 2>/dev/null || true
  printf '%s: ' "$1" > "$out"
  if [ "$UI_RICH" = 1 ]; then v=$(ui_secret_keys); else IFS= read -r -s v <&3 || true; fi
  stty echo <&3 2>/dev/null || true
  printf '\n' > "$out"
  printf '%s\n' "$v"
}

ui_secret_keys() { # reads a password key by key from fd 3 (• per character on the terminal); prints it
  # Only printable characters count: Backspace removes one, Ctrl+U all; arrow keys and other control keys are
  # left out, so the password is one that can be typed again in the browser.
  local out=${TP_TTY_OUT:-/dev/tty} v="" c n
  while IFS= read -r -s -n1 -d '' c <&3; do
    case "$c" in
      $'\n'|$'\r'|'') break ;;
      $'\177'|$'\b') if [ -n "$v" ]; then v=${v%?}; printf '\b \b' > "$out"; fi ;;
      $'\025') while [ -n "$v" ]; do v=${v%?}; printf '\b \b' > "$out"; done ;;
      $'\033') # an escape sequence (arrow keys: ESC [ A): skip it whole
        if IFS= read -r -s -n1 -d '' -t 0.05 c <&3 && { [ "$c" = '[' ] || [ "$c" = O ]; }; then
          while IFS= read -r -s -n1 -d '' -t 0.05 n <&3; do case "$n" in [@-~]) break ;; esac; done
        fi ;;
      [[:cntrl:]]) ;;
      *) v+=$c; printf '%s•%s' "$U_ACC" "$U_0" > "$out" ;;
    esac
  done
  printf '%s\n' "$v"
}
