#!/bin/sh
# docker-compose "demo-data" servisi: API hazır olunca bir kez etiketli demo veri yükler.
# Yalnızca konteyner ağındaki API'ye (http://api:8080) gider; parola ortam değişkeninden okunur, yazdırılmaz.
set -eu
API=http://api:8080

if [ "${DEMO_DATA:-true}" != "true" ]; then
  echo "DEMO_DATA=${DEMO_DATA}: demo veri yüklenmedi."
  exit 0
fi
if [ -f /state/demo-data-loaded ]; then
  echo "Demo veri daha önce yüklenmiş (sıfırlamak için: docker compose down -v)."
  exit 0
fi

echo "API bekleniyor..."
i=0
until curl -fsS "$API/health" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 90 ]; then echo "API hazır olmadı." >&2; exit 1; fi
  sleep 2
done

# JSON için parolada " ve \ kaçışlanır
pw=$(printf '%s' "$DEMO_ADMIN_PASSWORD" | sed 's/\\/\\\\/g; s/"/\\"/g')
jar=/tmp/cookies.txt
curl -fsS -c "$jar" -H 'Content-Type: application/json' \
  -d "{\"userName\":\"demo-yonetici\",\"password\":\"$pw\"}" "$API/api/auth/login" >/dev/null
curl -fsS -b "$jar" -X POST "$API/api/dev/demo-data" >/dev/null
touch /state/demo-data-loaded
echo "Demo veri yüklendi. Panel: http://localhost:8080 (kullanıcı demo-yonetici)"
