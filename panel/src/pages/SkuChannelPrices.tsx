import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError, get, post, put, qs, type Channel, type ChannelPriceInfo, type Paged, type SkuChannelPrice, type SkuPriceOverview } from '../api';
import { useAuth } from '../auth';
import { Card, ChannelBadge, ChannelLink, ErrorBox, Thumb, useLoad } from '../components/ui';
import { DataTable, Pager } from '../components/DataTable';
import { ExportButton } from '../components/ExportButton';
import { fetchAllPages, type ExportColumn } from '../export';
import type { ColumnDef } from '@tanstack/react-table';
import { channelNames, formatDateTime, formatMoney } from '../format';

/*
  Ürün bazında fiyat ve stok (ADR-049, ADR-050). Aynı SKU'nun her pazaryerindeki fiyatı, durumu ve stoğu yan yana görünür;
  her kanal için AYRI elle fiyat ve ürünün defterdeki satılabilir stoğu tek satırdan düzenlenir. Kaydetmeden önce
  "eski → yeni" özeti gösterilir. Kayıt kanala doğrudan gitmez: fiyatta kanalın Fiyat gönderimi ve eşik onayı, stokta
  kanalın Stok gönderimi (Onaylı ise Senkron Merkezi'nde onay) geçerlidir.

  Sade görünüm (ADR-070): kanal hücresi iki satırdır (Stok / Fiyat: kutu + kanaldaki değer); boş kutudaki gri yazı gidecek
  değeri gösterir. Ayrıntılar (kural, son gönderilen, durum, sorun) satır açılınca her hücrenin altında görünür. Gönderim
  ayarları kanal sütun başlığındadır. Kaydet çubuğu altta yapışkandır; özet sayfa içi pencerede gösterilir.
*/

const money = (v: number | null | undefined) => (v == null ? '—' : formatMoney(v));
/** Kutudaki gri yazı için para birimsiz tutar: 1.990,00 */
const plainMoney = (v: number | null | undefined) => (v == null ? '' : v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const statusLabels: Record<string, string> = {
  DEGISECEK: 'gönderilecek', AYNI: 'kanalla aynı', ONAY_GEREKIR: 'onay gerekir', GONDERILEMEZ: 'gönderilemez', REDDEDILDI: 'reddedildi',
  REFERANS: 'yalnızca karşılaştırma'
};
const statusHints: Record<string, string> = {
  DEGISECEK: 'Fiyat gönderimi açıksa bu fiyat kanala gönderilir.',
  AYNI: 'Kanala son gönderilen fiyatla aynı; tekrar gönderilmez.',
  ONAY_GEREKIR: 'Değişim eşiği aştı veya kanal "Onaylı": Fiyat → Onay bekleyen fiyatlar\'dan onaylanmalı.',
  GONDERILEMEZ: 'Kanala gönderilemez (açıklamaya bakın).',
  REDDEDILDI: 'Bu fiyat daha önce reddedildi; değişmedikçe gönderilmez.'
};
const capabilityLabels: Record<string, string> = { KAPALI: 'gönderim kapalı', DENEME: 'onaylı gönderim', ACIK: 'otomatik gönderim' };
const capabilityShort: Record<string, string> = { KAPALI: 'kapalı', DENEME: 'onaylı', ACIK: 'otomatik' };

/**
 * "Satışta olanlar" filtresi (ADR-069): '' = tümü, 'any' = en az bir kanalda satışta, sayı = yalnızca o kanalda satışta.
 * "Satışta" = pazaryerinin bildirdiği durum (son katalog çekimi) "Satışta"; Kanal Stoğu ekranındaki "Kanaldaki durum" ile aynı tanım.
 */
type SaleFilter = '' | 'any' | `${number}`;
const saleQuery = (f: SaleFilter) => (f === '' ? {} : f === 'any' ? { onSale: true } : { onSale: true, saleChannelId: Number(f) });

type Drafts = Record<number, string>; // listingId → girilen metin ('' = elle fiyatı kaldır)
type StockDrafts = Record<number, string>; // skuId → hedef satılabilir stok

/** Satılabilir stok: 0 veya pozitif tam sayı. */
function parseStock(text: string): number | 'hata' {
  const t = text.trim();
  if (!/^\d{1,7}$/.test(t)) return 'hata';
  return Number(t);
}

type StockResult = {
  applied: number; unchanged: number; rejected: number; pushQueued: number;
  rows: { skuCode: string | null; outcome: string; message: string | null }[];
};

/** Kayıt özeti penceresindeki bir bölüm (Stok / Kanal stoğu / Fiyat). */
type SummaryRow = { key: string; sku: string; channel: string; old: string; next: string };
type SummarySection = { title: string; rows: SummaryRow[]; note: string };

function StockCell({ sku, draft, editable, expanded, onDraft }: {
  sku: SkuPriceOverview; draft: string | undefined; editable: boolean; expanded: boolean; onDraft: (skuId: number, value: string | undefined) => void;
}) {
  const current = String(sku.available);
  const dirty = draft !== undefined && draft !== current;
  const parsed = draft === undefined ? undefined : parseStock(draft);
  const target = typeof parsed === 'number' ? parsed : null;
  const breakdown = `Fiziksel ${sku.physical} · Rezerve ${sku.reserved} · Güvenlik ${sku.safetyStock}`;
  return (
    <div className={`price-cell${dirty ? ' dirty' : ''}`} data-testid="stock-cell"
      title={`Satılabilir = Fiziksel − Rezerve − Güvenlik stoğu (defter, tüm depolar). ${breakdown}`}>
      {editable ? (
        <input
          className={`price-input compact${parsed === 'hata' ? ' invalid' : ''}`}
          value={draft ?? current}
          inputMode="numeric"
          aria-label={`Satılabilir stok ${sku.skuCode}`}
          title="Ürünün satılabilir stoğu. Kaydedince defterde sayım olarak düzeltilir ve eşleşen tüm kanallara gider."
          onChange={e => onDraft(sku.skuId, e.target.value === current ? undefined : e.target.value)}
        />
      ) : <strong data-testid="available">{sku.hasBalance ? sku.available : '—'}</strong>}
      {dirty && target != null && <div className="muted small">Yeni fiziksel: {target + sku.reserved + sku.safetyStock}</div>}
      {expanded && (
        <div className="cell-details small" data-testid="stock-details">
          <div>Satılabilir: {sku.hasBalance ? sku.available : '—'}</div>
          <div className="muted">{breakdown}</div>
        </div>
      )}
    </div>
  );
}

function parsePrice(text: string): number | null | 'hata' {
  const t = text.trim();
  if (t === '') return null;
  // "1.299,90" (binlik nokta + virgül) veya "1299.90" / "1299,90" kabul edilir
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return 'hata';
  const n = Number(normalized);
  return n > 0 ? n : 'hata';
}

/** Kanal stoğu kutusunun mevcut değeri: SABIT kuralın adedi, yoksa '' (ortak stok). */
const ruleText = (c: SkuChannelPrice) => (c.stockRuleType === 'SABIT' && c.stockRuleValue != null ? String(c.stockRuleValue) : '');
const ruleLabelOf = (c: SkuChannelPrice) => (c.stockRuleType === 'SABIT' ? `kanala özel ${c.stockRuleValue}`
  : c.stockRuleType === 'UST_LIMIT' ? `en fazla ${c.stockRuleValue}` : 'ortak stok');

/**
 * Elle fiyatı olmayan ilanın fiyatı kanala gitmez: SKU fiyatı yoksa (ADR-071) ya da kural fiyatı gönderimi kapalıysa (ADR-072, durum REFERANS).
 * Bu durumda SKU fiyatı yalnızca kanaldaki fiyatla karşılaştırma içindir; uyarı gösterilmez.
 */
const isReferenceOnly = (c: SkuChannelPrice, skuPrice: number | null) => c.override == null && (skuPrice == null || c.preview.status === 'REFERANS');

/** Kanaldaki fiyatın SKU fiyatına göre farkı (%), karşılaştırma için. */
function diffPercent(channel: number | null | undefined, sku: number | null): number | null {
  if (channel == null || sku == null || sku <= 0) return null;
  return Math.round(((channel - sku) / sku) * 1000) / 10;
}

/** Fiyat satırının yanındaki küçük işaretler: yalnızca dikkat isteyen durumlar; açıklaması fareyle üstüne gelince. */
function priceFlags(c: SkuChannelPrice, noBasePrice: boolean) {
  const p = c.preview;
  const flags: { text: string; title: string; tone: 'warn' | 'danger' }[] = [];
  if (noBasePrice) return flags; // ADR-071: ana fiyat yoksa uyarı yok; kanaldaki fiyat değişmez
  if (p.floorApplied) flags.push({ text: 'taban', title: 'Kanal kuralındaki taban fiyat uygulandı', tone: 'warn' });
  if (p.status === 'ONAY_GEREKIR' || p.status === 'GONDERILEMEZ' || p.status === 'REDDEDILDI') {
    flags.push({ text: statusLabels[p.status], title: [statusHints[p.status], p.problem].filter(Boolean).join(' '), tone: p.status === 'ONAY_GEREKIR' ? 'warn' : 'danger' });
  } else if (p.problem) {
    flags.push({ text: '!', title: p.problem, tone: 'warn' });
  }
  return flags;
}

function ChannelCell({ c, draft, ruleDraft, editable, expanded, skuPrice, onDraft, onRuleDraft }: {
  c: SkuChannelPrice | undefined; draft: string | undefined; ruleDraft: string | undefined; editable: boolean; expanded: boolean; skuPrice: number | null;
  onDraft: (listingId: number, value: string | undefined) => void; onRuleDraft: (listingId: number, value: string | undefined) => void;
}) {
  if (!c) return <span className="muted small" title="Bu SKU bu kanalda eşleştirilmemiş">eşleşme yok</span>;
  const p = c.preview;
  const name = channelNames[c.channelCode] ?? c.channelCode;
  const current = c.override == null ? '' : String(c.override).replace('.', ',');
  const dirty = draft !== undefined && draft !== current;
  const parsed = draft === undefined ? undefined : parsePrice(draft);
  const currentRule = ruleText(c);
  const ruleDirty = ruleDraft !== undefined && ruleDraft !== currentRule;
  const ruleInvalid = ruleDraft !== undefined && ruleDraft.trim() !== '' && parseStock(ruleDraft) === 'hata';
  const stockDiffers = c.channelStock != null && c.stockTarget != null && c.channelStock !== c.stockTarget;
  const target = c.stockTarget ?? '—';
  const stockPlaceholder = c.stockRuleType === 'UST_LIMIT' ? `en fazla ${c.stockRuleValue} · ${target}` : `ortak · ${target}`;
  // ADR-071/072: elle fiyat yoksa kanaldaki fiyat olduğu gibi kalır; bu bir hata değil
  const noBasePrice = isReferenceOnly(c, skuPrice);
  const diff = diffPercent(p.channelSalePrice, skuPrice);
  const pricePlaceholder = noBasePrice ? 'elle fiyat' : p.fromOverride ? 'kural' : plainMoney(p.newSale) || 'kural';
  const flags = priceFlags(c, noBasePrice);
  const passive = c.listingStatus !== 'AKTIF';
  return (
    <div className={`price-cell ch-cell${dirty || ruleDirty ? ' dirty' : ''}${passive ? ' muted' : ''}`} data-testid={`price-cell-${c.channelCode}`}>
      {(c.channelStatus || passive) && (
        <div className="ch-tags">
          {c.channelStatus && <span className="badge mini" title="Pazaryerinin bildirdiği ürün durumu (son katalog çekimi)" data-testid="channel-status">{c.channelStatus}</span>}
          {passive && <span className="badge mini" title="İlan panelde pasif: kanala gönderilmez">ilan pasif</span>}
        </div>
      )}
      <div className="ch-line" data-testid="channel-stock">
        <span className="ch-label">Stok</span>
        {editable ? (
          <input
            className={`price-input compact${ruleInvalid ? ' invalid' : ''}`}
            value={ruleDraft ?? currentRule}
            placeholder={stockPlaceholder}
            inputMode="numeric"
            aria-label={`${name} kanal stoğu ${p.skuCode}`}
            title={`Yalnızca bu kanala gidecek sabit adet. Boş = ortak stok (defter); gri yazı gidecek stoğu gösterir (${target}). Defterdeki satılabilir stoktan fazlası gönderilmez.`}
            onChange={e => onRuleDraft(c.listingId, e.target.value === currentRule ? undefined : e.target.value)}
          />
        ) : <strong title="Bu kanala gidecek stok">{target}</strong>}
        <span className={stockDiffers ? 'warn-text ch-channel' : 'muted ch-channel'}
          title={`Pazaryerinde son mutabakatta görülen stok${c.channelStockAtUtc ? ` (${formatDateTime(c.channelStockAtUtc)})` : ''}.${stockDiffers ? ` Gidecek stoktan (${target}) farklı.` : ''}`}>
          kanalda {c.channelStock ?? '—'}{stockDiffers && <span className="dot warn" aria-label="kanaldaki stok farklı" />}
        </span>
      </div>
      <div className="ch-line" data-testid="channel-price">
        <span className="ch-label">Fiyat</span>
        {editable ? (
          <input
            className={`price-input compact${parsed === 'hata' ? ' invalid' : ''}`}
            value={draft ?? current}
            placeholder={pricePlaceholder}
            inputMode="decimal"
            aria-label={`${name} elle fiyat ${p.skuCode}`}
            title={`Bu kanal için elle satış fiyatı. Boş = kanal kuralı; gri yazı kuralın hesapladığı fiyattır. Gidecek: ${money(p.newSale)}.`}
            onChange={e => onDraft(c.listingId, e.target.value === current ? undefined : e.target.value)}
          />
        ) : <strong title="Bu kanala gidecek fiyat">{money(p.newSale)}</strong>}
        <span className="muted ch-channel" title="Pazaryerinde şu an görünen fiyat (son katalog/stok çekiminde okunan)">kanalda {money(p.channelSalePrice)}</span>
        {diff != null && (
          <span className={`small ${diff === 0 ? 'muted' : 'price-diff'}`} data-testid="price-diff" title="Kanaldaki fiyatın SKU fiyatına göre farkı">
            {diff > 0 ? '+' : ''}%{diff.toLocaleString('tr-TR')}
          </span>
        )}
        {flags.map(f => <span key={f.text} className={`badge mini ${f.tone}`} title={f.title} data-testid="price-flag">{f.text}</span>)}
      </div>
      {expanded && (
        <div className="cell-details small" data-testid="channel-details">
          <div data-testid="stock-rule">
            {ruleLabelOf(c)} · gidecek {target} · son gönderilen {c.lastSentStock ?? '—'}
          </div>
          {noBasePrice ? (
            <div className="muted">
              {skuPrice == null
                ? 'SKU fiyatı yok: kanaldaki fiyat değişmez. Elle fiyat girerseniz o fiyat gider.'
                : `SKU fiyatı yalnızca karşılaştırma içindir (kural fiyatı ${money(p.newSale)}); kanala gönderilmez, kanaldaki fiyat değişmez. Elle fiyat girerseniz o fiyat gider.`}
            </div>
          ) : (
            <div>
              Fiyat: gidecek <strong>{money(p.newSale)}</strong>
              {p.fromOverride && <span className="badge mini" title="Bu kanal için elle girildi">elle</span>}
              {' · '}<span title={statusHints[p.status]}>{statusLabels[p.status] ?? p.status}</span>
              {p.changePercent != null && ` · %${p.changePercent}`}
            </div>
          )}
          {p.lastSentSale != null && (
            <div className="muted">Son gönderilen fiyat: {money(p.lastSentSale)}{c.lastPriceSyncUtc ? ` (${formatDateTime(c.lastPriceSyncUtc)})` : ''}</div>
          )}
          {c.channelStockAtUtc && <div className="muted">Kanal stoğu okundu: {formatDateTime(c.channelStockAtUtc)}</div>}
          {p.problem && !noBasePrice && <div className="warn-text wrap">{p.problem}</div>}
          {p.productUrl && <div><ChannelLink code={c.channelCode} url={p.productUrl} /></div>}
        </div>
      )}
    </div>
  );
}

/** Kayıt özeti: tarayıcının düz onay penceresi yerine sayfa içi pencere (ADR-070). */
function SaveSummaryDialog({ sections, busy, onConfirm, onCancel }: {
  sections: SummarySection[]; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);
  return (
    <div className="modal-backdrop" onClick={() => !busy && onCancel()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="save-summary-title" data-testid="save-summary" onClick={e => e.stopPropagation()}>
        <h2 id="save-summary-title">Değişiklikleri onaylayın</h2>
        <div className="modal-body">
          {sections.map(s => (
            <section key={s.title} data-testid="save-summary-section">
              <h3>{s.title} <span className="muted small">({s.rows.length})</span></h3>
              <table className="table compact">
                <thead><tr><th>Ürün</th><th>Kanal</th><th>Şu an</th><th>Yeni</th></tr></thead>
                <tbody>
                  {s.rows.map(r => (
                    <tr key={r.key} data-testid="save-summary-row">
                      <td>{r.sku}</td><td>{r.channel}</td><td className="muted">{r.old}</td><td><strong>{r.next}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted small">{s.note}</p>
            </section>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="primary" disabled={busy} onClick={onConfirm} data-testid="confirm-save">
            {busy ? 'Kaydediliyor…' : 'Onayla ve kaydet'}
          </button>
          <button type="button" disabled={busy} onClick={onCancel}>Vazgeç</button>
        </div>
      </div>
    </div>
  );
}

export function SkuChannelPrices({ channels, refreshKey, onChanged }: { channels: Channel[]; refreshKey: number; onChanged: (m: string) => void }) {
  const { can } = useAuth();
  const editable = can('admin');
  const [params] = useSearchParams(); // ?ara=SKU: Stok Listesi kanal sekmesindeki "Düzenle" bağlantısı (ADR-052)
  const [input, setInput] = useState(() => params.get('ara') ?? '');
  const [search, setSearch] = useState(() => params.get('ara') ?? '');
  const [page, setPage] = useState(1);
  const [sale, setSale] = useState<SaleFilter>('');
  const [drafts, setDrafts] = useState<Drafts>({});
  const [stockDrafts, setStockDrafts] = useState<StockDrafts>({});
  const [ruleDrafts, setRuleDrafts] = useState<Drafts>({}); // listingId → kanala özel stok ('' = ortak)
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set()); // ayrıntısı açık SKU'lar
  const [summary, setSummary] = useState<SummarySection[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const data = useLoad(() => get<Paged<SkuPriceOverview>>(`/api/prices/skus${qs({ search, ...saleQuery(sale), page, pageSize: 25 })}`), [search, sale, page, refreshKey]);
  const infos = useLoad(() => get<ChannelPriceInfo[]>('/api/prices/channels'), [refreshKey]);
  // Excel (ADR-060): aramaya uyan bütün SKU'lar; her kanal için gidecek fiyat, elle fiyat ve son gönderilen ayrı sütun
  const exportColumns = useMemo<ExportColumn<SkuPriceOverview>[]>(() => [
    { header: 'SKU', value: s => s.skuCode },
    { header: 'Ürün', value: s => s.productName },
    { header: 'Barkod', value: s => s.barcode },
    { header: 'Renk', value: s => s.color },
    { header: 'Beden', value: s => s.size },
    { header: 'Liste fiyatı', kind: 'money', value: s => s.listPrice },
    { header: 'Satış fiyatı', kind: 'money', value: s => s.salePrice },
    { header: 'Fiziksel', kind: 'number', value: s => s.physical },
    { header: 'Satılabilir', kind: 'number', value: s => s.available },
    ...channels.flatMap<ExportColumn<SkuPriceOverview>>(ch => {
      const name = channelNames[ch.code] ?? ch.code;
      const cell = (s: SkuPriceOverview) => s.channels.find(c => c.channelId === ch.id);
      return [
        { header: `${name} fiyatı`, kind: 'money', value: s => cell(s)?.preview.newSale },
        { header: `${name} elle fiyat`, kind: 'money', value: s => cell(s)?.override },
        { header: `${name} son gönderilen`, kind: 'money', value: s => cell(s)?.preview.lastSentSale },
        { header: `${name} stok`, kind: 'number', value: s => cell(s)?.stockTarget }
      ];
    })
  ], [channels]);

  // Sütunlar: eşleşmesi olan kanallar (sıra kanal listesindeki gibi)
  const columnsChannels = useMemo(() => channels.filter(ch => (data.data?.items ?? []).some(i => i.channels.some(c => c.channelId === ch.id))), [channels, data.data]);
  // Kanal başlığında gösterilecek gönderim ayarları (kanal başına tek; sayfadaki ilk ilandan okunur)
  const capabilityByChannel = useMemo(() => {
    const map = new Map<number, { stock: string | null | undefined; price: string }>();
    for (const sku of data.data?.items ?? []) for (const c of sku.channels) if (!map.has(c.channelId)) map.set(c.channelId, { stock: c.stockCapabilityState, price: c.capabilityState });
    return map;
  }, [data.data]);
  const byListing = useMemo(() => {
    const map = new Map<number, { sku: SkuPriceOverview; c: SkuChannelPrice }>();
    for (const sku of data.data?.items ?? []) for (const c of sku.channels) map.set(c.listingId, { sku, c });
    return map;
  }, [data.data]);
  const pending = Object.entries(drafts).map(([id, text]) => ({ listingId: Number(id), text, ...byListing.get(Number(id))! })).filter(x => x.c);
  const skuById = useMemo(() => new Map((data.data?.items ?? []).map(s => [s.skuId, s])), [data.data]);
  const pendingStock = Object.entries(stockDrafts).map(([id, text]) => ({ sku: skuById.get(Number(id))!, text })).filter(x => x.sku);
  const invalid: unknown[] = [...pending.filter(x => parsePrice(x.text) === 'hata'), ...pendingStock.filter(x => parseStock(x.text) === 'hata')];
  const pendingRules = Object.entries(ruleDrafts).map(([id, text]) => ({ listingId: Number(id), text, ...byListing.get(Number(id))! })).filter(x => x.c);
  invalid.push(...pendingRules.filter(x => x.text.trim() !== '' && parseStock(x.text) === 'hata'));
  const changeCount = pending.length + pendingStock.length + pendingRules.length;
  const items = data.data?.items ?? [];
  const allExpanded = items.length > 0 && items.every(s => expanded.has(s.skuId));

  function setDraft(listingId: number, value: string | undefined) {
    setDrafts(prev => {
      const next = { ...prev };
      if (value === undefined) delete next[listingId]; else next[listingId] = value;
      return next;
    });
  }

  function setStockDraft(skuId: number, value: string | undefined) {
    setStockDrafts(prev => {
      const next = { ...prev };
      if (value === undefined) delete next[skuId]; else next[skuId] = value;
      return next;
    });
  }

  function setRuleDraft(listingId: number, value: string | undefined) {
    setRuleDrafts(prev => {
      const next = { ...prev };
      if (value === undefined) delete next[listingId]; else next[listingId] = value;
      return next;
    });
  }

  function toggleExpanded(skuId: number) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(skuId)) next.delete(skuId); else next.add(skuId);
      return next;
    });
  }

  function clearDrafts() {
    setDrafts({});
    setStockDrafts({});
    setRuleDrafts({});
  }

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    if (changeCount > 0 && !window.confirm('Kaydedilmemiş değişiklikler var; arama yapılırsa kaybolacak. Devam edilsin mi?')) return;
    clearDrafts();
    setPage(1);
    setSearch(input.trim());
  }

  // ADR-072: kural fiyatı gönderimi kapalı mı (varsayılan kapalı; bilgi gelmezse kapalı sayılır)
  const ruleOff = !(infos.data ?? []).some(i => i.rulePricePush === true);

  /** Bekleyen değişikliklerden kayıt özeti: eski → yeni, bölüm bölüm. */
  function buildSummary(): SummarySection[] {
    const sections: SummarySection[] = [];
    if (pendingStock.length) {
      sections.push({
        title: 'Stok (defterde sayım düzeltmesi)',
        rows: pendingStock.map(x => {
          const t = parseStock(x.text) as number;
          const targets = [...new Set(x.sku.channels.filter(c => c.listingStatus === 'AKTIF').map(c => channelNames[c.channelCode] ?? c.channelCode))];
          return {
            key: `s-${x.sku.skuId}`, sku: x.sku.skuCode, channel: targets.length ? targets.join(', ') : '—',
            old: `satılabilir ${x.sku.available} (fiziksel ${x.sku.physical})`,
            next: `satılabilir ${t} (fiziksel ${t + x.sku.reserved + x.sku.safetyStock})`
          };
        }),
        note: 'Yeni stok eşleşen kanallara, kanalın Stok gönderimi ayarına göre gider ("Onaylı" kanallarda Senkron Merkezi\'nde onayınızı bekler).'
      });
    }
    if (pendingRules.length) {
      sections.push({
        title: 'Kanal stoğu (defter değişmez)',
        rows: pendingRules.map(x => {
          const t = x.text.trim();
          const n = Number(t);
          return {
            key: `r-${x.listingId}`, sku: x.sku.skuCode, channel: channelNames[x.c.channelCode] ?? x.c.channelCode,
            old: ruleLabelOf(x.c),
            next: t === '' ? `ortak stok (defter: ${x.sku.available})`
              : `kanala özel ${n}${n > x.sku.available ? ` (defterde ${x.sku.available} var; en fazla ${x.sku.available} gider)` : ''}`
          };
        }),
        note: 'Yalnızca o kanala gidecek stok değişir; kanalın Stok gönderimi ayarına göre gider.'
      });
    }
    if (pending.length) {
      const closed = [...new Set(pending.filter(x => x.c.capabilityState === 'KAPALI').map(x => channelNames[x.c.channelCode] ?? x.c.channelCode))];
      sections.push({
        title: 'Fiyat',
        rows: pending.map(x => {
          const price = parsePrice(x.text) as number | null;
          return {
            key: `p-${x.listingId}`, sku: x.sku.skuCode, channel: channelNames[x.c.channelCode] ?? x.c.channelCode,
            old: x.c.override != null ? `elle ${money(x.c.override)}`
              : isReferenceOnly(x.c, x.sku.salePrice) ? `kanaldaki fiyat ${money(x.c.preview.channelSalePrice)}` : `kural ${money(x.c.preview.newSale)}`,
            next: price != null ? `elle ${money(price)}`
              : x.sku.salePrice == null || x.c.preview.status === 'REFERANS' || ruleOff
                ? 'elle fiyat kaldırılır (kanaldaki fiyat değişmez)' : 'kural (elle fiyat kaldırılır)'
          };
        }),
        note: 'Fiyatlar kanala, kanalın Fiyat gönderimi ayarına göre gider (eşiği aşan değişiklik onay ister).'
          + (closed.length ? ` Fiyat gönderimi KAPALI olan kanallar: ${closed.join(', ')}; kaydedilir ama gönderilmez.` : '')
      });
    }
    return sections;
  }

  function save() {
    if (changeCount === 0 || invalid.length > 0) return;
    setSummary(buildSummary());
  }

  async function confirmSave() {
    setBusy(true);
    setError(null);
    const messages: string[] = [];
    try {
      if (pending.length) {
        const r = await put<{ changed: number; unchanged: number }>('/api/prices/listings/overrides',
          { changes: pending.map(x => ({ listingId: x.listingId, price: parsePrice(x.text) })) });
        setDrafts({});
        messages.push(`${r.changed} ilan fiyatı kaydedildi.`);
      }
      if (pendingRules.length) {
        for (const x of pendingRules) {
          const t = x.text.trim();
          await put(`/api/stock/listings/${x.listingId}/rule`, t === '' ? { type: null, value: null } : { type: 'SABIT', value: Number(t) });
          setRuleDraft(x.listingId, undefined);
        }
        messages.push(`${pendingRules.length} ilanın kanal stoğu kaydedildi.`);
      }
      if (pendingStock.length) {
        const r = await post<StockResult>('/api/stock/available', {
          readAtUtc: data.data?.items[0]?.readAtUtc ?? null,
          rows: pendingStock.map(x => ({ skuId: x.sku.skuId, targetAvailable: parseStock(x.text), expectedPhysical: x.sku.physical }))
        });
        setStockDrafts({});
        messages.push(`${r.applied} ürünün stoğu yazıldı${r.unchanged ? `, ${r.unchanged} üründe fark yok` : ''}`
          + `${r.pushQueued ? `; ${r.pushQueued} ilan gönderim kuyruğuna alındı` : ''}.`);
        if (r.rejected) {
          messages.push(`${r.rejected} ürün reddedildi: `
            + r.rows.filter(x => x.outcome === 'REDDEDILDI').map(x => `${x.skuCode ?? ''} (${x.message ?? ''})`).join('; '));
        }
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      setSummary(null);
      if (messages.length) {
        onChanged(messages.join(' '));
        data.reload();
      }
    }
  }

  const columns = useMemo<ColumnDef<SkuPriceOverview>[]>(() => [
    {
      header: 'Ürün',
      cell: ({ row }) => {
        const s = row.original;
        const open = expanded.has(s.skuId);
        return (
          <div className="with-thumb" style={{ whiteSpace: 'normal', minWidth: 200, maxWidth: 280 }}>
            <Thumb url={s.imageUrl} alt={s.productName} size={40} />
            <div>
              <div>{s.productName}</div>
              <div className="muted small">
                {s.skuCode}{[s.color, s.size].filter(Boolean).length > 0 && ` · ${[s.color, s.size].filter(Boolean).join(' / ')}`}
              </div>
              {(open && s.barcode) && <div className="muted small">Barkod: {s.barcode}</div>}
              <button type="button" className="link small details-toggle" aria-expanded={open} data-testid="row-details-toggle"
                aria-label={open ? 'Ayrıntıyı gizle' : 'Ayrıntıyı göster'} title={open ? 'Ayrıntıyı gizle' : 'Ayrıntıyı göster'}
                onClick={() => toggleExpanded(s.skuId)}>
                {open ? '▾' : '▸'}
              </button>
            </div>
          </div>
        );
      }
    },
    {
      header: 'Satılabilir stok',
      cell: ({ row }) => <StockCell sku={row.original} draft={stockDrafts[row.original.skuId]} editable={editable}
        expanded={expanded.has(row.original.skuId)} onDraft={setStockDraft} />
    },
    {
      header: 'SKU fiyatı',
      cell: ({ row }) => (
        <div title="Ana fiyat (KDV dahil). Kanal kuralı bu fiyattan hesaplanır.">
          <strong>{money(row.original.salePrice)}</strong>
          {row.original.listPrice != null && row.original.listPrice !== row.original.salePrice && <div className="muted small">liste {money(row.original.listPrice)}</div>}
        </div>
      )
    },
    ...columnsChannels.map<ColumnDef<SkuPriceOverview>>(ch => ({
      id: `ch-${ch.id}`,
      header: () => {
        const cap = capabilityByChannel.get(ch.id);
        return (
          <div className="ch-head" data-testid={`channel-head-${ch.code}`}>
            <ChannelBadge code={ch.code} />
            {cap && (
              <div className="muted small" title={`Stok gönderimi: ${capabilityLabels[cap.stock ?? ''] ?? '—'} · Fiyat gönderimi: ${capabilityLabels[cap.price] ?? cap.price}`}>
                stok {capabilityShort[cap.stock ?? ''] ?? '—'} · fiyat {capabilityShort[cap.price] ?? cap.price}
              </div>
            )}
          </div>
        );
      },
      cell: ({ row }) => {
        const list = row.original.channels.filter(c => c.channelId === ch.id);
        const open = expanded.has(row.original.skuId);
        const skuPrice = row.original.salePrice;
        if (list.length === 0) return <ChannelCell c={undefined} draft={undefined} ruleDraft={undefined} editable={false} expanded={false} skuPrice={skuPrice} onDraft={setDraft} onRuleDraft={setRuleDraft} />;
        return <>{list.map(c => <ChannelCell key={c.listingId} c={c} draft={drafts[c.listingId]} ruleDraft={ruleDrafts[c.listingId]} editable={editable}
          expanded={open} skuPrice={skuPrice} onDraft={setDraft} onRuleDraft={setRuleDraft} />)}</>;
      }
    }))
  ], [columnsChannels, capabilityByChannel, drafts, stockDrafts, ruleDrafts, editable, expanded]);

  const vatUnknown = (infos.data ?? []).filter(i => i.vatIncluded !== true).map(i => channelNames[i.channelCode] ?? i.channelCode);

  return (
    <Card title="Ürün bazında fiyat ve stok" actions={<ExportButton fileName="fiyat-ve-stok" sheetName="Fiyat ve stok" columns={exportColumns}
      load={() => fetchAllPages((p, size) => get<Paged<SkuPriceOverview>>(`/api/prices/skus${qs({ search, ...saleQuery(sale), page: p, pageSize: size })}`), 200)} />}>
      <details className="notes small" data-testid="price-notes">
        <summary><strong>Nasıl çalışır?</strong></summary>
        <ul>
          <li><strong>Satılabilir stok</strong>: ürünün depodaki satılabilir stoğu. Değiştirirseniz bütün kanallar bu sayıyı alır.</li>
          <li><strong>Kanal sütunundaki Stok kutusu</strong>: yalnızca o pazaryerine gidecek adet. Boş = ortak stok; kutudaki gri yazı
            gidecek stoğu gösterir. Depodaki stoktan fazlası gönderilmez.</li>
          <li><strong>Kanal sütunundaki Fiyat kutusu</strong>: yalnızca o pazaryerinin fiyatı. Boş = Fiyat sekmesindeki kanal kuralı;
            kutudaki gri yazı kuralın hesapladığı fiyattır. Kural fiyatı gönderimi kapalıysa (varsayılan) ya da SKU fiyatı yoksa
            kanaldaki fiyat değişmez, yalnızca elle girdiğiniz fiyat gider; SKU fiyatı yalnızca karşılaştırma içindir.</li>
          <li><strong>%</strong> = kanaldaki fiyatın SKU fiyatına göre farkı.</li>
          <li><strong>kanalda</strong> = pazaryerinde şu an görünen değer. Stokta gidecekten farklıysa turuncu yazılır ve nokta çıkar.</li>
          <li>Kural, son gönderilen değerler, durum ve sorunlar için ürünün altındaki <strong>▸</strong> okuna tıklayın.
            Kanal başlığında o kanalın stok ve fiyat gönderim ayarı yazar.</li>
          <li>Kaydetmeden önce tüm değişikliklerin özeti gösterilir. Kayıt hemen göndermez: "onaylı" kanallarda stok Senkron Merkezi'nde, fiyat
            Fiyat sekmesindeki "Onay bekleyen fiyatlar"da onayınızı bekler; "kapalı" kanala gitmez.</li>
          {vatUnknown.length > 0 && <li>KDV dahil olduğu doğrulanamayan kanallar: {vatUnknown.join(', ')}.</li>}
        </ul>
      </details>
      <form className="filters" onSubmit={submitSearch}>
        <input placeholder="SKU, ürün adı veya barkod" value={input} onChange={e => setInput(e.target.value)} aria-label="Fiyat ürün ara" />
        <select aria-label="Satış durumu" data-testid="on-sale-filter" value={sale}
          title="Pazaryerinin bildirdiği durum (son katalog çekimi) 'Satışta' olan ürünler. Stoğu tükenmiş veya satışa kapalı ilanlar sayılmaz."
          onChange={e => {
            if (changeCount > 0 && !window.confirm('Kaydedilmemiş değişiklikler var; filtre değişirse kaybolacak. Devam edilsin mi?')) return;
            clearDrafts();
            setPage(1);
            setSale(e.target.value as SaleFilter);
          }}>
          <option value="">Tüm ürünler</option>
          <option value="any">Satışta olanlar (herhangi bir kanalda)</option>
          {channels.map(ch => <option key={ch.id} value={String(ch.id)}>Satışta olanlar: {channelNames[ch.code] ?? ch.name}</option>)}
        </select>
        <button type="submit">Ara</button>
        <button type="button" className="link" disabled={items.length === 0} data-testid="toggle-all-details"
          onClick={() => setExpanded(allExpanded ? new Set() : new Set(items.map(s => s.skuId)))}>
          {allExpanded ? 'Tüm ayrıntıları kapat' : 'Tüm ayrıntıları aç'}
        </button>
      </form>
      <ErrorBox error={error ?? data.error} onRetry={data.reload} />
      {error instanceof ApiError && error.fieldErrors && <div className="muted small">{Object.values(error.fieldErrors).flat().join(' ')}</div>}
      <DataTable columns={columns} data={items} loading={data.loading} rowTestId="sku-price-row" />
      {data.data && <Pager page={page} pageSize={data.data.pageSize} total={data.data.total} onPage={p => {
        if (changeCount > 0 && !window.confirm('Kaydedilmemiş değişiklikler var; sayfa değişirse kaybolacak. Devam edilsin mi?')) return;
        clearDrafts();
        setPage(p);
      }} />}
      {editable && changeCount > 0 && (
        <div className="save-bar" data-testid="save-bar">
          <strong>{changeCount} değişiklik</strong>
          {invalid.length > 0 && (
            <span className="warn-text small" data-testid="invalid-note">
              {invalid.length} kutuda geçersiz değer var (fiyat 0'dan büyük, en fazla 2 ondalık, ör. 499,90; stok 0 veya pozitif tam sayı).
            </span>
          )}
          <span className="spacer" />
          <button type="button" className="primary" disabled={busy || invalid.length > 0} onClick={save} data-testid="save-prices">
            Değişiklikleri kaydet ({changeCount})
          </button>
          <button type="button" disabled={busy} onClick={clearDrafts}>Vazgeç</button>
        </div>
      )}
      {summary && <SaveSummaryDialog sections={summary} busy={busy} onConfirm={() => void confirmSave()} onCancel={() => setSummary(null)} />}
    </Card>
  );
}
