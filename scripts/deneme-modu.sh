#!/usr/bin/env bash
# PazaryeriHub'ı DENEME MODUNDA çalıştırır (Linux/macOS): panel + API, TEST veritabanı (PazaryeriHub_Test), sahte (mock) kanallar.
# scripts/deneme-modu.ps1'in karşılığıdır; aynı güvenlik kurallarını uygular:
#   - Tüm kanallar Mock: gerçek pazaryerine çağrı yapılmaz (--gercek-kanal ile seçilenler hariç; onlar da yalnızca OKUR).
#   - Global yazma kilidi açık (Kanallar__YazmaKapali=true): gerçek kanala hiçbir yazma gitmez (ADR-026).
#   - Zamanlanmış job'lar kapalı; otomatik stok/kural fiyatı gönderimi kapalı (ADR-067, ADR-072).
#   - Yalnızca adında PazaryeriHub_Test geçen veritabanıyla çalışır.
#   - Parola her çalıştırmada üretilir ve yalnızca bu terminalde gösterilir (dosyaya yazılmaz).
#
# Gerekenler: .NET 10 SDK, Node.js 20+, veritabanı oluşturabileceğiniz bir SQL Server.
# Bağlantı sırasıyla: PAZARYERIHUB_TEST_DB ortam değişkeni, test projesinin user-secrets'ı
# (ConnectionStrings:PazaryeriHubTest), yoksa gizli girişle sorulur ve user-secrets'a kaydedilir.
#
# Örnekler:
#   ./scripts/deneme-modu.sh
#   ./scripts/deneme-modu.sh --demo-data
#   ./scripts/deneme-modu.sh --port 5095 --gercek-kanal TRENDYOL,BEYMEN
set -euo pipefail

PORT=5090
DEMO_DATA=false
GERCEK_KANAL=""

usage() {
  echo "Kullanım: $0 [--port N] [--demo-data] [--gercek-kanal TRENDYOL,HEPSIBURADA,BEYMEN,SOFTCOTTON]"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --demo-data|--demo-veri) DEMO_DATA=true; shift ;;
    --gercek-kanal) GERCEK_KANAL="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Bilinmeyen parametre: $1" >&2; usage >&2; exit 2 ;;
  esac
done

GERCEK_KANAL=$(printf '%s' "$GERCEK_KANAL" | tr '[:lower:]' '[:upper:]' | tr -d ' ')
IFS=',' read -r -a GERCEK <<< "$GERCEK_KANAL"
for k in "${GERCEK[@]:-}"; do
  [ -z "$k" ] && continue
  case "$k" in
    TRENDYOL|HEPSIBURADA|BEYMEN|SOFTCOTTON) ;;
    *) echo "Geçersiz kanal: $k. Geçerli: TRENDYOL, HEPSIBURADA, BEYMEN, SOFTCOTTON" >&2; exit 2 ;;
  esac
done

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BASE_URL="http://localhost:$PORT"
TEST_PROJECT="$ROOT/tests/PazaryeriHub.Tests.Integration"
SECRETS_ID="pazaryerihub-tests-integration-4b1e9a2c"

# 1) Panel derlenmemişse derle
if [ ! -f "$ROOT/panel/dist/index.html" ]; then
  echo "Panel derleniyor (ilk çalıştırma)..."
  ( cd "$ROOT/panel" && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npm run build )
fi

# 2) Test veritabanı bağlantısı
CONNECTION="${PAZARYERIHUB_TEST_DB:-}"
if [ -z "$CONNECTION" ]; then
  CONNECTION=$(dotnet user-secrets list --project "$TEST_PROJECT" 2>/dev/null \
    | sed -n 's/^ConnectionStrings:PazaryeriHubTest = //p' | head -n 1 || true)
fi
if [ -z "$CONNECTION" ]; then
  echo "Test veritabanı (PazaryeriHub_Test) bağlantı dizesi bulunamadı; bir kez girmeniz yeterli."
  echo "Örnek: Data Source=SUNUCU,PORT;Initial Catalog=PazaryeriHub_Test;User ID=KULLANICI;Password=PAROLA;Encrypt=True;TrustServerCertificate=True"
  read -r -s -p "Bağlantı dizesi (yazılanlar gizlenir): " CONNECTION
  echo
  if [ -n "$CONNECTION" ] && [[ "$CONNECTION" == *PazaryeriHub_Test* ]]; then
    dotnet user-secrets set "ConnectionStrings:PazaryeriHubTest" "$CONNECTION" --project "$TEST_PROJECT" >/dev/null
    echo "Kaydedildi (test projesinin user-secrets'ı, $SECRETS_ID). Sonraki çalıştırmalarda sorulmayacak."
  fi
fi
if [ -z "$CONNECTION" ]; then
  echo "Test veritabanı bağlantısı bulunamadı. PAZARYERIHUB_TEST_DB ayarlayın." >&2
  exit 1
fi
if [[ "$CONNECTION" != *PazaryeriHub_Test* ]]; then
  echo "Güvenlik: deneme modu yalnızca adında PazaryeriHub_Test geçen veritabanıyla çalışır." >&2
  exit 1
fi

# 3) Rastgele parola (yalnızca bu terminalde gösterilir)
PASSWORD="Demo-$(head -c 12 /dev/urandom | base64 | tr '+/=' 'xxx')"

# 4) Ortam (yalnızca bu süreç ve alt süreçleri için)
export ASPNETCORE_ENVIRONMENT=Testing
export ASPNETCORE_URLS="$BASE_URL"
export ConnectionStrings__PazaryeriHub="$CONNECTION"
export Database__MigrateOnStartup=true
export Panel__DistPath="$ROOT/panel/dist"
export Kimlik__SeedUsers__0__UserName=demo-yonetici
export Kimlik__SeedUsers__0__FullName="Demo Yönetici"
export Kimlik__SeedUsers__0__Role=Yonetici
export Kimlik__SeedUsers__0__Password="$PASSWORD"
for code in TRENDYOL HEPSIBURADA BEYMEN SOFTCOTTON; do
  mode=Mock
  for k in "${GERCEK[@]:-}"; do [ "$k" = "$code" ] && mode=Gercek; done
  export "Kanallar__${code}__Mod=$mode"
done
# Zamanlanmış job'lar kapalı (tek boşluk = job kaydedilmez); elle tetiklenen işler varsayılan kuyrukta çalışır.
export Hangfire__Queues__0=default
for name in Senkron__OutboxCron Senkron__PushCron Senkron__BatchCheckCron Senkron__ReconciliationCron Senkron__ReferenceCron \
            Senkron__CommandCron Senkron__PricePushCron Senkron__QuestionFetchCron Siparis__FetchCron Siparis__ReturnFetchCron; do
  export "$name= "
done
# Global yazma kilidi (ADR-026) ve otomatik gönderimler kapalı
export Kanallar__YazmaKapali=true
export Senkron__AutoStockPush=false
export Senkron__AutoRulePricePush=false
[ "$Kanallar__YazmaKapali" = "true" ] || { echo "Güvenlik: yazma kilidi açılamadı." >&2; exit 1; }
export "Serilog__MinimumLevel__Override__Microsoft.EntityFrameworkCore=Warning"
export Serilog__WriteTo__1__Args__path="${TMPDIR:-/tmp}/pazaryerihub-deneme/log-.json"

echo "API başlatılıyor (ilk derleme bir-iki dakika sürebilir)..."
dotnet run --project "$ROOT/src/PazaryeriHub.Api" --no-launch-profile &
API_PID=$!
trap 'kill "$API_PID" 2>/dev/null || true' EXIT INT TERM

# 5) Hazır olmasını bekle
ready=false
for _ in $(seq 1 120); do
  if ! kill -0 "$API_PID" 2>/dev/null; then break; fi
  if curl -fsS "$BASE_URL/health/live" >/dev/null 2>&1; then ready=true; break; fi
  sleep 2
done
[ "$ready" = true ] || { echo "API başlatılamadı (yukarıdaki çıktıya bakın)." >&2; exit 1; }

# 6) Demo veri
if [ "$DEMO_DATA" = true ]; then
  jar=$(mktemp)
  pw=$(printf '%s' "$PASSWORD" | sed 's/\\/\\\\/g; s/"/\\"/g')
  curl -fsS -c "$jar" -H 'Content-Type: application/json' \
    -d "{\"userName\":\"demo-yonetici\",\"password\":\"$pw\"}" "$BASE_URL/api/auth/login" >/dev/null
  curl -fsS -b "$jar" -X POST "$BASE_URL/api/dev/demo-data" >/dev/null
  rm -f -- "$jar"
  echo "Demo veri yüklendi."
fi

echo
echo "==================== DENEME MODU HAZIR ===================="
echo "  Adres     : $BASE_URL"
echo "  Kullanıcı : demo-yonetici (tüm yetkiler)"
echo "  Parola    : $PASSWORD   (yalnızca bu çalıştırma için)"
if [ -n "$GERCEK_KANAL" ]; then
  echo "  Kanallar  : GERÇEK: $GERCEK_KANAL (yalnızca elle tetiklenen OKUMA işleri; kanala yazma kilitli), diğerleri MOCK"
else
  echo "  Kanallar  : MOCK (gerçek pazaryerine çağrı yok)"
fi
echo "  Veritabanı: PazaryeriHub_Test"
echo "  Durdurmak : Ctrl+C"
echo "==========================================================="
echo

wait "$API_PID"
