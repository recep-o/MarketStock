# Fiyat & Stok Düzenle sadeleştirme (tasarım)

Tarih: 2026-12-01 · Karar kaydı: ADR-070

## Amaç

Fiyat & Stok Düzenle ekranı her kanal hücresinde ~8 satır bilgi ve iki kutu gösteriyor; 3–4 kanal yan yana gelince satırlar
çok uzuyor ve kontrol etmek zorlaşıyor. Hedef: tabloda yalnızca karar vermeye yetecek bilgi, ayrıntılar istenince.

## Hedefler

- Kanal hücresi iki satır: `Stok [kutu] kanalda X ●` ve `Fiyat [kutu] kanalda Y`.
  - Boş kutuda gri yazı (placeholder) gidecek değeri gösterir: stokta `ortak · 12`, fiyatta kuralın hesapladığı fiyat.
    Dolu kutu = kanala özel stok / elle fiyat (bugünkü anlam aynen korunur).
  - Kanaldaki stok gidecekten farklıysa turuncu nokta; fiyatta "taban", "onay gerekir", "gönderilemez", "reddedildi"
    ve sorun metni küçük işaretle, açıklaması fareyle üstüne gelince.
  - Kanalın bildirdiği durum (ör. "Satışta") küçük gri rozet; pasif ilan soluk.
- Gönderim ayarları (stok/fiyat: kapalı · onaylı · otomatik) her hücreden kalkar, kanal sütun başlığına taşınır.
- Ayrıntılar satır açılınca: ürün sütunundaki "▸ Ayrıntı" düğmesi o satırdaki her hücrenin altında ayrıntıyı açar
  (stok kuralı, son gönderilen stok/fiyat, değişim %, durum açıklaması, mutabakat zamanı, sorun, kanaldaki ürün bağlantısı;
  stok sütununda fiziksel/rezerve/güvenlik). "Tüm ayrıntıları aç/kapat" düğmesi de olur. Bilgi kaybı yok.
- Stok sütunu: yalnızca satılabilir stok kutusu (+ değişince "Yeni fiziksel"); döküm fareyle üstüne gelince ve ayrıntıda.
- "Nasıl çalışır?" katlanır kutu, varsayılan kapalı.
- Kaydet/Vazgeç sayfa altında yapışkan çubukta, yalnızca değişiklik varken. Kayıt özeti tarayıcının düz onay penceresi
  yerine sayfa içi pencerede: Stok / Kanal stoğu / Fiyat başlıkları altında SKU · kanal · eski → yeni tablosu ve notlar.

## Kapsam dışı

- Sunucu tarafı, kayıt mantığı, onay akışları, Excel dışa aktarma, yetkiler değişmez.
- "Yalnızca kanalda farklı olanlar" filtresi: ayrı öneri, bu işe dahil değil.

## Yaklaşımlar

1. **Hücre içi ayrıntı (seçildi):** satır açılınca ayrıntı her kanalın kendi sütununda, kendi hücresinin altında görünür;
   DataTable değişmez, sütun hizası korunur.
2. Tablonun altında açılan tam genişlik detay satırı: DataTable'a genişletme desteği gerekir, kanal bilgisi sütunundan kopar.
3. Görüntüle/Düzenle modu: kutular yalnızca düzenleme modunda; her düzenlemede mod değiştirmek fazladan adım.

## Geri alınabilirlik

Tek commit; beğenilmezse `git revert` ile önceki görünüme dönülür. Kurulu sürüm, yeni paket kurulana kadar aynen kalır
(önceki paket: `dagitim\PazaryeriHub-20261201-0102.zip`).

## Uygulama adımları

1. `SkuChannelPrices.tsx`: ChannelCell/StockCell sadeleştirme, satır açma durumu, sütun başlığında gönderim ayarı.
2. Kaydetme özeti için sayfa içi pencere (`SaveSummaryDialog`), yapışkan kaydet çubuğu (`.save-bar` mevcut).
3. `styles.css`: kompakt hücre, nokta işareti, pencere stilleri.
4. Playwright: ADR-049/050 senaryoları yeni düzene (ayrıntı açma, sayfa içi onay) göre güncellenir; derleme + e2e çalıştırılır.
