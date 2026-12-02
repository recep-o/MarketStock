import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { get, qs, type Channel, type Paged, type PriceHistory } from '../api';
import { ChannelBadge, ErrorBox, useLoad } from '../components/ui';
import { DataTable, Pager } from '../components/DataTable';
import { ExportButton } from '../components/ExportButton';
import { fetchAllPages, type ExportColumn } from '../export';
import { channelNames, dayEndUtc, dayStartUtc, formatDateTime, formatMoney } from '../format';

/*
  Fiyat değişiklikleri (ADR-069): Stok Hareketleri ekranındaki "kim değiştirdi" görünümünün fiyat karşılığı. Kaynak dbo.PriceHistory
  (her fiyat değişikliği aynı transaction'da kullanıcı adı, eski/yeni fiyat, ilan/kanal ve tarihle yazılır; ADR-028).
  Kullanıcı, kanal, SKU (ön ek), tür ve tarih aralığına göre filtrelenir; filtreye uyan tüm kayıtlar Excel'e aktarılabilir.
*/

export const priceHistoryLabels: Record<string, string> = {
  SKU_FIYAT: 'SKU fiyatı', ILAN_FIYATI: 'Kanal fiyatı (elle)', KANAL_KURALI: 'Kanal kuralı', KANALA_GONDERILDI: 'Kanala gönderildi', ONAY: 'Onay kararı'
};

const money = (v: number | null | undefined) => (v == null ? '—' : formatMoney(v));

/** Eski → yeni satış fiyatı; liste fiyatı değiştiyse altta. Kanal kuralında fiyat yerine kural ayrıntısı gösterilir. */
function Change({ h }: { h: PriceHistory }) {
  if (h.type === 'KANAL_KURALI') return <span className="muted small wrap">{h.detail}</span>;
  const listChanged = h.oldList !== h.newList && (h.oldList != null || h.newList != null);
  return (
    <div>
      <span>{money(h.oldSale)} → <strong>{h.newSale == null && h.type === 'ILAN_FIYATI' ? 'kural' : money(h.newSale)}</strong></span>
      {listChanged && <div className="muted small">liste {money(h.oldList)} → {money(h.newList)}</div>}
      {h.type === 'ONAY' && h.detail && <div className="muted small">{h.detail.includes('REDDEDILDI') ? 'reddedildi' : 'onaylandı'}</div>}
    </div>
  );
}

const columns: ColumnDef<PriceHistory>[] = [
  { header: 'Tarih', cell: ({ row }) => formatDateTime(row.original.atUtc) },
  { header: 'Kullanıcı', cell: ({ row }) => row.original.user ?? <span className="muted" title="Otomatik iş (ör. kanala gönderim)">sistem</span> },
  {
    header: 'Ürün',
    cell: ({ row }) => (
      <div style={{ whiteSpace: 'normal', maxWidth: 280 }}>
        <div>{row.original.skuCode ?? '—'}</div>
        {row.original.productName && <div className="muted small">{row.original.productName}</div>}
      </div>
    )
  },
  { header: 'Kanal', cell: ({ row }) => (row.original.channelCode ? <ChannelBadge code={row.original.channelCode} /> : <span className="muted small">tüm kanallar</span>) },
  { header: 'Tür', cell: ({ row }) => priceHistoryLabels[row.original.type] ?? row.original.type },
  { header: 'Eski → yeni satış fiyatı', cell: ({ row }) => <Change h={row.original} /> },
  { header: 'Kaynak', accessorKey: 'source' }
];

const exportColumns: ExportColumn<PriceHistory>[] = [
  { header: 'Tarih', kind: 'datetime', value: h => h.atUtc },
  { header: 'Kullanıcı', value: h => h.user ?? 'sistem' },
  { header: 'SKU', value: h => h.skuCode },
  { header: 'Ürün', value: h => h.productName },
  { header: 'Kanal', value: h => (h.channelCode ? channelNames[h.channelCode] ?? h.channelCode : null) },
  { header: 'Tür', value: h => priceHistoryLabels[h.type] ?? h.type },
  { header: 'Eski satış', kind: 'money', value: h => h.oldSale },
  { header: 'Yeni satış', kind: 'money', value: h => h.newSale },
  { header: 'Eski liste', kind: 'money', value: h => h.oldList },
  { header: 'Yeni liste', kind: 'money', value: h => h.newList },
  { header: 'Ayrıntı', value: h => h.detail },
  { header: 'Kaynak', value: h => h.source }
];

/** Stok Hareketleri → "Fiyat değişiklikleri" sekmesi. */
export function PriceChanges({ initialSku }: { initialSku: string }) {
  const [filters, setFilters] = useState({ sku: initialSku, user: '', channelId: '', type: '', from: '', to: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const channels = useLoad(() => get<Channel[]>('/api/channels'), []);
  const users = useLoad(() => get<string[]>('/api/prices/history/users'), []);
  const url = (p: number, size: number) => `/api/prices/history${qs({
    sku: applied.sku, user: applied.user, channelId: applied.channelId, type: applied.type,
    from: dayStartUtc(applied.from), to: dayEndUtc(applied.to), page: p, pageSize: size
  })}`;
  const history = useLoad(() => get<Paged<PriceHistory>>(url(page, 50)), [applied, page]);

  return (
    <>
      <p className="muted small">
        Kim, hangi ürünün fiyatını, hangi kanalda, ne zaman ve neyden neye değiştirdi. "Sistem" satırları kullanıcı işlemi değildir
        (ör. fiyatın kanala gönderilmesi).
      </p>
      <form className="filters" onSubmit={e => { e.preventDefault(); setPage(1); setApplied(filters); }} data-testid="price-change-filters">
        <input placeholder="SKU (ön ek)" value={filters.sku} onChange={e => setFilters({ ...filters, sku: e.target.value })} aria-label="Fiyat SKU" />
        <select value={filters.user} onChange={e => setFilters({ ...filters, user: e.target.value })} aria-label="Kullanıcı">
          <option value="">Tüm kullanıcılar</option>
          {(users.data ?? []).map(u => <option key={u} value={u}>{u}</option>)}
        </select>
        <select value={filters.channelId} onChange={e => setFilters({ ...filters, channelId: e.target.value })} aria-label="Kanal">
          <option value="">Tüm kanallar</option>
          {(channels.data ?? []).map(c => <option key={c.id} value={c.id}>{channelNames[c.code] ?? c.name}</option>)}
        </select>
        <select value={filters.type} onChange={e => setFilters({ ...filters, type: e.target.value })} aria-label="Tür">
          <option value="">Tüm türler</option>
          {Object.entries(priceHistoryLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input type="date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} aria-label="Fiyat başlangıç" />
        <input type="date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} aria-label="Fiyat bitiş" />
        <button type="submit">Filtrele</button>
        <ExportButton fileName="fiyat-degisiklikleri" sheetName="Fiyat değişiklikleri" columns={exportColumns}
          load={() => fetchAllPages((p, size) => get<Paged<PriceHistory>>(url(p, size)))} />
      </form>
      <ErrorBox error={history.error} onRetry={history.reload} />
      <DataTable columns={columns} data={history.data?.items ?? []} loading={history.loading} rowTestId="price-change-row" />
      {history.data && <Pager page={page} pageSize={history.data.pageSize} total={history.data.total} onPage={setPage} />}
    </>
  );
}
