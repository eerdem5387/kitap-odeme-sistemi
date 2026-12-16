'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CreditCard, Wallet, XCircle, CheckCircle2, AlertTriangle, Download, RefreshCw, ArrowRight } from 'lucide-react'
import type { AdminOrderRow, AdminPaymentEvent } from '@/lib/admin-orders'
import {
    PageHeader, Card, Button, SearchInput, Segmented, StatCard, EmptyState, TableSkeleton, Badge,
    adminFetch, formatTRY, formatDate, dayLabel, normalize, downloadCsv, useIncremental, cx
} from '@/components/admin/ui'
import { friendlyReason } from '@/components/admin/payment-status'
import OrderDrawer from '@/components/admin/OrderDrawer'

type Kind = 'all' | 'paid' | 'failed_open' | 'failed_resolved'
type Period = 'today' | '7' | '30' | 'all'

const PERIODS: { value: Period; label: string }[] = [
    { value: 'today', label: 'Bugün' },
    { value: '7', label: '7 gün' },
    { value: '30', label: '30 gün' },
    { value: 'all', label: 'Tümü' }
]

function periodStart(p: Period) {
    if (p === 'all') return 0
    const d = new Date()
    if (p === 'today') { d.setHours(0, 0, 0, 0); return d.getTime() }
    return Date.now() - Number(p) * 24 * 60 * 60 * 1000
}

/** Başarısız denemenin sonradan çözülüp çözülmediği */
function resolution(order?: AdminOrderRow) {
    if (!order) return { resolved: false, text: 'Sipariş bulunamadı' }
    const s = order.view.state
    if (s === 'PAID' || s === 'PAID_DUPLICATE') return { resolved: true, text: 'Aynı siparişte sonradan ödendi' }
    if (s === 'PAID_IN_OTHER_ORDER') return { resolved: true, text: `Sonradan ödendi · ${order.view.relatedOrderNumbers?.[0] || ''}` }
    if (s === 'CANCELLED') return { resolved: true, text: 'Sipariş iptal edildi' }
    return { resolved: false, text: 'Henüz ödeme yok' }
}

export default function AdminPaymentsPage() {
    const [data, setData] = useState<{ events: AdminPaymentEvent[]; orders: AdminOrderRow[] } | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [kind, setKind] = useState<Kind>('all')
    const [period, setPeriod] = useState<Period>('30')
    const [query, setQuery] = useState('')
    const [openId, setOpenId] = useState<string | null>(null)

    const load = useCallback(async () => {
        try {
            setError(null)
            setData(await adminFetch('/api/payments'))
        } catch (e: any) {
            setError(e.message)
        }
    }, [])
    useEffect(() => { load() }, [load])

    // Son 30 günde hareket yoksa (ör. dönem dışı) tüm kayıtları göster
    const autoPeriod = useRef(false)
    useEffect(() => {
        if (!data || autoPeriod.current) return
        autoPeriod.current = true
        const start = periodStart('30')
        if (!data.events.some(e => new Date(e.createdAt).getTime() >= start)) setPeriod('all')
    }, [data])

    const orderById = useMemo(() => new Map((data?.orders || []).map(o => [o.id, o])), [data])

    const inPeriod = useMemo(() => {
        if (!data) return []
        const start = periodStart(period)
        const q = normalize(query.trim())
        return data.events.filter(e => {
            if (new Date(e.createdAt).getTime() < start) return false
            if (!q) return true
            const o = orderById.get(e.orderId)
            const hay = normalize([o?.orderNumber, o?.customer.name, o?.customer.email, o?.customer.phone, ...(o?.students || []), e.transactionId, e.reason].join(' '))
            return q.split(/\s+/).every(part => hay.includes(part))
        })
    }, [data, period, query, orderById])

    const classify = useCallback((e: AdminPaymentEvent): Exclude<Kind, 'all'> => {
        if (e.kind === 'PAID') return 'paid'
        return resolution(orderById.get(e.orderId)).resolved ? 'failed_resolved' : 'failed_open'
    }, [orderById])

    const counts = useMemo(() => {
        const c = { all: inPeriod.length, paid: 0, failed_open: 0, failed_resolved: 0 }
        inPeriod.forEach(e => { c[classify(e)]++ })
        return c
    }, [inPeriod, classify])

    const filtered = useMemo(() => kind === 'all' ? inPeriod : inPeriod.filter(e => classify(e) === kind), [inPeriod, kind, classify])
    const { visible, hasMore, more, remaining } = useIncremental(filtered, 60)

    const totals = useMemo(() => {
        const paid = inPeriod.filter(e => e.kind === 'PAID')
        const failed = inPeriod.filter(e => e.kind === 'FAILED')
        const attempts = paid.length + failed.length
        return {
            revenue: paid.reduce((s, e) => s + e.amount, 0),
            paidCount: paid.length,
            failedCount: failed.length,
            open: failed.filter(e => classify(e) === 'failed_open').length,
            successRate: attempts ? Math.round((paid.length / attempts) * 100) : null
        }
    }, [inPeriod, classify])

    // Günlere göre grupla
    const groups = useMemo(() => {
        const map = new Map<string, { label: string; items: AdminPaymentEvent[]; total: number }>()
        for (const e of visible) {
            const key = new Date(e.createdAt).toDateString()
            const g = map.get(key) || { label: dayLabel(e.createdAt), items: [], total: 0 }
            g.items.push(e)
            if (e.kind === 'PAID') g.total += e.amount
            map.set(key, g)
        }
        return Array.from(map.values())
    }, [visible])

    const exportCsv = () => {
        downloadCsv(`odemeler-${new Date().toISOString().slice(0, 10)}.csv`, [
            ['Tarih', 'Durum', 'Tutar', 'Öğrenci', 'Veli', 'Telefon', 'Sipariş No', 'İşlem No', 'Taksit', 'Açıklama'],
            ...filtered.map(e => {
                const o = orderById.get(e.orderId)
                return [
                    formatDate(e.createdAt), e.kind === 'PAID' ? 'Başarılı' : 'Başarısız', e.amount.toFixed(2).replace('.', ','),
                    o?.students.join(', ') || '', o?.customer.name || '', o?.customer.phone || '', o?.orderNumber || '',
                    e.transactionId || '', e.installments || '', e.kind === 'PAID' ? (e.source || '') : `${e.reason || ''} — ${resolution(o).text}`
                ]
            })
        ])
    }

    const openOrder = openId ? orderById.get(openId) || null : null

    return (
        <div className="mx-auto max-w-6xl">
            <PageHeader
                title="Ödemeler"
                description="Bankadan gelen tüm ödeme hareketleri. Başarısız denemelerin sonradan ödenip ödenmediği yanında yazar."
                actions={<>
                    <Button variant="ghost" icon={<RefreshCw className="h-4 w-4" />} onClick={() => { setData(null); load() }}>Yenile</Button>
                    <Button icon={<Download className="h-4 w-4" />} onClick={exportCsv} disabled={!filtered.length}>Excel&apos;e aktar</Button>
                </>}
            />

            <div className="mb-4">
                <Segmented options={PERIODS} value={period} onChange={setPeriod} />
            </div>

            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Tahsilat" value={formatTRY(Math.round(totals.revenue))} hint={`${totals.paidCount} başarılı ödeme`} icon={<Wallet className="h-4 w-4" />} tone="green"
                    onClick={() => setKind('paid')} active={kind === 'paid'} />
                <StatCard label="Başarı oranı" value={totals.successRate === null ? '—' : `%${totals.successRate}`} hint="Başarılı / tüm denemeler" icon={<CheckCircle2 className="h-4 w-4" />} tone="blue" />
                <StatCard label="Başarısız deneme" value={totals.failedCount} hint="Çoğu sonradan ödeniyor" icon={<XCircle className="h-4 w-4" />} tone="gray"
                    onClick={() => setKind('failed_resolved')} active={kind === 'failed_resolved'} />
                <StatCard label="Ödemesi hâlâ yok" value={totals.open} hint="Takip edilmesi gerekenler" icon={<AlertTriangle className="h-4 w-4" />} tone={totals.open ? 'amber' : 'gray'}
                    onClick={() => setKind('failed_open')} active={kind === 'failed_open'} />
            </div>

            <Card padded={false}>
                <div className="flex flex-col gap-3 border-b border-slate-100 p-4 2xl:flex-row 2xl:items-center 2xl:justify-between">
                    <Segmented
                        options={[
                            { value: 'all', label: 'Tümü', count: counts.all },
                            { value: 'paid', label: 'Başarılı', count: counts.paid },
                            { value: 'failed_open', label: 'Başarısız · ödeme yok', count: counts.failed_open },
                            { value: 'failed_resolved', label: 'Başarısız · sonradan ödendi', count: counts.failed_resolved }
                        ]}
                        value={kind}
                        onChange={setKind}
                    />
                    <SearchInput value={query} onChange={setQuery} placeholder="Öğrenci, veli, işlem no…" className="xl:w-64" />
                </div>

                {error ? (
                    <EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="Ödemeler yüklenemedi" description={error} action={<Button onClick={load}>Tekrar dene</Button>} />
                ) : !data ? (
                    <TableSkeleton />
                ) : filtered.length === 0 ? (
                    <EmptyState icon={<CreditCard className="h-6 w-6" />} title="Bu aralıkta ödeme hareketi yok" description="Farklı bir tarih aralığı seçmeyi deneyin." />
                ) : (
                    <>
                        {groups.map(g => (
                            <section key={g.label}>
                                <div className="sticky top-14 lg:top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-slate-50/95 px-5 py-2 backdrop-blur">
                                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{g.label}</p>
                                    {g.total > 0 && <p className="text-xs font-medium tabular-nums text-slate-500">{formatTRY(g.total)}</p>}
                                </div>
                                <ul className="divide-y divide-slate-100">
                                    {g.items.map(e => {
                                        const o = orderById.get(e.orderId)
                                        const res = e.kind === 'FAILED' ? resolution(o) : null
                                        return (
                                            <li key={e.id}>
                                                <button
                                                    onClick={() => o && setOpenId(o.id)}
                                                    className={cx('flex w-full items-center gap-4 px-5 py-3.5 text-left transition-colors hover:bg-slate-50', res?.resolved && 'opacity-70')}
                                                >
                                                    <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
                                                        e.kind === 'PAID' ? 'bg-emerald-50 text-emerald-600' : res?.resolved ? 'bg-slate-100 text-slate-400' : 'bg-rose-50 text-rose-500')}>
                                                        {e.kind === 'PAID' ? <CheckCircle2 className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
                                                    </span>
                                                    <div className="min-w-0 flex-1">
                                                        <p className="truncate text-sm font-medium text-slate-900">
                                                            {o?.students.join(', ') || o?.customer.name || 'Sipariş'}
                                                            {o && o.students.length > 0 && normalize(o.students.join(', ')) !== normalize(o.customer.name) && (
                                                                <span className="font-normal text-slate-400"> · {o.customer.name}</span>
                                                            )}
                                                        </p>
                                                        {e.kind === 'PAID' ? (
                                                            <p className="truncate text-xs text-slate-500">
                                                                {o?.items.map(i => i.name).join(', ')}{e.installments ? ` · ${e.installments} taksit` : ''}{e.source && e.source !== 'Ziraat POS' ? ` · ${e.source}` : ''}
                                                            </p>
                                                        ) : (
                                                            <p className="truncate text-xs text-rose-600" title={e.reason}>{friendlyReason(e.reason)}</p>
                                                        )}
                                                    </div>
                                                    <div className="hidden shrink-0 sm:block">
                                                        {res && (res.resolved
                                                            ? <Badge tone="green" className="max-w-[230px] truncate"><span className="truncate">{res.text}</span></Badge>
                                                            : <Badge tone="amber">{res.text}</Badge>)}
                                                    </div>
                                                    <div className="w-28 shrink-0 text-right">
                                                        <p className={cx('text-sm font-semibold tabular-nums', e.kind === 'PAID' ? 'text-slate-900' : 'text-slate-400 line-through decoration-slate-300')}>
                                                            {formatTRY(e.amount)}
                                                        </p>
                                                        <p className="text-xs text-slate-400">{new Date(e.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</p>
                                                    </div>
                                                    <ArrowRight className="hidden h-4 w-4 shrink-0 text-slate-300 sm:block" />
                                                </button>
                                            </li>
                                        )
                                    })}
                                </ul>
                            </section>
                        ))}
                        {hasMore && (
                            <div className="border-t border-slate-100 p-3 text-center">
                                <Button variant="ghost" onClick={more}>Daha fazla göster ({remaining})</Button>
                            </div>
                        )}
                    </>
                )}
            </Card>

            <OrderDrawer
                order={openOrder}
                onClose={() => setOpenId(null)}
                onOpenOrderNumber={n => { const o = data?.orders.find(x => x.orderNumber === n); if (o) setOpenId(o.id) }}
                onChanged={load}
            />
        </div>
    )
}
