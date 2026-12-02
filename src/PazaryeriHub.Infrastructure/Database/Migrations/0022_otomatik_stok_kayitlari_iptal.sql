/*
    0022 — Otomatik açılmış bekleyen stok gönderim kayıtları iptal (ADR-068). Tek seferlik veri düzeltmesi.
      - Otomatik stok gönderimi kapalıyken (Senkron:AutoStockPush=false) stok/eşleştirme değişiklikleri artık kayıt açmaz;
        bu sürümden önce otomatik açılmış BEKLIYOR STOK kayıtları onay listesinde kafa karıştırmasın diye IPTAL yapılır.
      - Silinmez: kayıt geçmişte kalır, Hata alanında nedeni yazar. Kanala gönderim sürmekte olanlara (BatchId dolu) dokunulmaz.
      - Fiyat (FIYAT) kayıtları etkilenmez.
*/
UPDATE dbo.SyncQueue
   SET Durum = 'IPTAL',
       Hata = N'Otomatik stok gönderimi kaldırıldı (ADR-068): kayıt kurulumda iptal edildi; gerekirse Senkron Merkezi''nden elle gönderin.'
 WHERE Tip = 'STOK' AND Durum = 'BEKLIYOR' AND BatchId IS NULL;
