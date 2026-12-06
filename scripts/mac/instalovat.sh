#!/bin/bash
# Inštalácia zberača na Mac. Spustenie: bash instalovat.sh
set -e
DIR="$HOME/.novycabaj"; mkdir -p "$DIR"; chmod 700 "$DIR"
cp "$(dirname "$0")/zberac.sh" "$DIR/zberac.sh"; chmod 700 "$DIR/zberac.sh"
read -r -s -p "Vložte GitHub token (nezobrazí sa) a stlačte Enter: " T; echo
printf '%s' "$T" > "$DIR/token"; chmod 600 "$DIR/token"
PL="$HOME/Library/LaunchAgents/sk.novycabaj.zberac.plist"; mkdir -p "$(dirname "$PL")"
cat > "$PL" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
 <key>Label</key><string>sk.novycabaj.zberac</string>
 <key>ProgramArguments</key><array><string>/bin/bash</string><string>$DIR/zberac.sh</string></array>
 <key>StartInterval</key><integer>3600</integer>
 <key>RunAtLoad</key><true/>
</dict></plist>
PLIST
launchctl unload "$PL" 2>/dev/null || true
launchctl load "$PL"
sleep 8; echo "Hotovo. Posledné záznamy:"; tail -n 5 "$DIR/zberac.log" 2>/dev/null || echo "(zatiaľ žiadne)"
