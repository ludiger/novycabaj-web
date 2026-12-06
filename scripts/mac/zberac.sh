#!/bin/bash
# Zberač pre novycabaj.sk – beží na Lubovom Macu raz za hodinu (launchd).
# Stiahne RSS oznamov a vývozu odpadu z cabajcapor.sk a ak sa zmenili,
# nahrá ich do GitHubu (data/raw/). GitHub Actions z nich potom obnoví web.
set -u
REPO="ludiger/novycabaj-web"
DIR="$HOME/.novycabaj"
TOKEN="$(cat "$DIR/token" 2>/dev/null)"
LOG="$DIR/zberac.log"
[ -z "$TOKEN" ] && { echo "$(date) chýba token" >> "$LOG"; exit 1; }
API="https://api.github.com/repos/$REPO/contents/data/raw"
for ID in 1 17; do
  NEW="$DIR/rss-$ID.new"
  curl -fsSL -m 30 -A "Mozilla/5.0 (Macintosh) novycabaj.sk" "https://www.cabajcapor.sk/get_rss.php?id=$ID" -o "$NEW" || { echo "$(date) RSS $ID: chyba siete" >> "$LOG"; continue; }
  grep -q "<item" "$NEW" || { echo "$(date) RSS $ID: bez položiek (možno overenie)" >> "$LOG"; continue; }
  # porovnať bez meniaceho sa času aktualizácie kanála
  if [ -f "$DIR/rss-$ID.xml" ] && diff -q <(grep -v updateBase "$NEW") <(grep -v updateBase "$DIR/rss-$ID.xml") >/dev/null; then continue; fi
  SHA=$(curl -fsS -m 30 -H "Authorization: Bearer $TOKEN" "$API/rss-$ID.xml" 2>/dev/null | grep -m1 '"sha"' | sed -E 's/.*"sha": *"([^"]+)".*/\1/')
  B64=$(base64 < "$NEW" | tr -d '\n')
  BODY="{\"message\":\"RSS $ID z cabajcapor.sk\",\"content\":\"$B64\"${SHA:+,\"sha\":\"$SHA\"}}"
  if curl -fsS -m 60 -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" --data-binary @- "$API/rss-$ID.xml" <<< "$BODY" >/dev/null; then
    mv "$NEW" "$DIR/rss-$ID.xml"; echo "$(date) RSS $ID: nahraté" >> "$LOG"
  else
    echo "$(date) RSS $ID: chyba nahrávania do GitHubu" >> "$LOG"
  fi
done
tail -n 200 "$LOG" > "$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
