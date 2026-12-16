'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ShoppingBag, Landmark, Download, AlertTriangle, CheckCircle2, Wallet, ChevronRight, RefreshCw } from 'lucide-react'
import type { AdminOrderRow } from '@/lib/admin-orders'
import {
    PageHeader, Card, Button, SearchInput, Segmented, StatCard, EmptyState, TableSkeleton,
    adminFetch, formatTRY, relativeTime, formatDate, normalize, downloadCsv, toast, useIncremental, useConfirm, cx
} from '@/components/admin/ui'
import { PaymentStateBadge, matchesFilter, friendlyReason, type OrderFilter } from '@/components/admin/payment-status'
import OrderDrawer from '@/components/admin/OrderDrawer'

const FILTERS: { value: OrderFilter; label: string }[] = [
    { value: 'active', label: 'Tümü' },
    { value: 'paid', label: 'Ödendi' },
    { value: 'unpaid', label: 'Ödenmedi' },
    { value: 'review', label: 'Kontrol gerekli' },
    { value: 'archive', label: 'Arşiv' }
]

const FILTER_HINT: Record<OrderFilter, string> = {
    active: 'Başka siparişte ödenmiş eski denemeler ve iptaller Arşiv sekmesinde.',
    paid: 'Ödemesi alınmış siparişler.',
    unpaid: 'Banka reddetti ya da veli ödemeyi tamamlamadı. Aynı öğrenci sonradan ödediyse burada görünmez.',
    review: 'Mükerrer ödeme veya bankada para çekilmiş ama onaylanmamış siparişler.',
    archive: 'Sonradan başka siparişle ödenen başarısız denemeler ve iptal edilen siparişler. İşlem gerekmez.'
}

export default function AdminOrdersPage() {
    const [orders, setOrders] = useState<AdminOrderRow[] | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [filter, setFilter] = useState<OrderFilter>('active')
    const [query, setQuery] = useState('')
    const [product, setProduct] = useState('')
    const [openId, setOpenId] = useState<string | null>(null)
    const [syncing, setSyncing] = useState<string | null>(null)
    const { confirm, dialog } = useConfirm()

    const load = useCallback(async () => {
        try {
            setError(null)
            setOrders(await adminFetch<AdminOrderRow[]>('/api/admin/orders'))
        } catch (e: any) {
            setError(e.message)
        }
    }, [])

    useEffect(() => { load() }, [load])

    const products = useMemo(() => {
        const set = new Set<string>()
        orders?.forEach(o => o.items.forEach(i => set.add(i.name)))
        return Array.from(set).filter(n => !n.includes('(silindi)')).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }))
    }, [orders])

    const searched = useMemo(() => {
        if (!orders) return []
        const q = normalize(query.trim())
        return orders.filter(o => {
            if (product && !o.items.some(i => i.name === product)) return false
            if (!q) return true
            const hay = normalize([o.orderNumber, o.customer.name, o.customer.email, o.customer.phone, ...o.students, ...o.items.map(i => i.name)].join(' '))
            return q.split(/\s+/).every(part => hay.includes(part))
        })
    }, [orders, query, product])

    const counts = useMemo(() => {
        const c: Record<OrderFilter, number> = { active: 0, paid: 0, unpaid: 0, review: 0, archive: 0 }
        for (const o of searched) for (const f of FILTERS) if (matchesFilter(o.view.state, f.value)) c[f.value]++
        return c
    }, [searched])

    const filtered = useMemo(() => searched.filter(o => matchesFilter(o.view.state, filter)), [searched, filter])
    const { visible, hasMore, more, remaining } = useIncremental(filtered, 50)

    const stats = useMemo(() => {
        const all = orders || []
        const paid = all.filter(o => o.paymentStatus === 'COMPLETED' && o.status !== 'CANCELLED')
        const today = new Date().toDateString()
        const paidToday = paid.filter(o => o.paidAt && new Date(o.paidAt).toDateString() === today)
        return {
            revenue: paid.reduce((s, o) => s + o.amount, 0),
            paidCount: paid.length,
            todayRevenue: paidToday.reduce((s, o) => s + o.amount, 0),
            todayCount: paidToday.length,
            unpaid: all.filter(o => matchesFilter(o.view.state, 'unpaid')).length,
            review: all.filter(o => matchesFilter(o.view.state, 'review')).length
        }
    }, [orders])

    const openOrder = orders?.find(o => o.id === openId) || null

    const openByNumber = (n: string) => {
        const o = orders?.find(x => x.orderNumber === n)
        if (o) setOpenId(o.id)
    }

    const bankSync = async () => {
        const ok = await confirm({
            title: 'Ödenmemiş siparişler bankaya sorulsun mu?',
            message: 'Son 60 gündeki "Ödenmedi" ve "Kontrol gerekli" siparişler tek tek Ziraat Bankası\'na sorulur. Bankanın ödendi dediği siparişler otomatik olarak "Ödendi" yapılır. Bu işlem birkaç dakika sürebilir.',
            confirmLabel: 'Başlat'
        })
        if (!ok) return
        let offset = 0
        let fixed = 0
        try {
            for (let i = 0; i < 50; i++) {
                setSyncing(offset ? `${offset} sipariş kontrol edildi…` : 'Bankaya bağlanılıyor…')
                const r = await adminFetch<any>('/api/admin/orders/bank-sync', { method: 'POST', body: JSON.stringify({ days: 60, offset }) })
                if (r.error) { toast(r.error, 'error'); break }
                fixed += r.fixed || 0
                if (!r.remaining || r.nextOffset == null) {
                    toast(fixed ? `${fixed} siparişin ödemesi bankada bulundu ve güncellendi.` : `${r.total} sipariş kontrol edildi. Bankada ödenmiş görünen sipariş yok.`, fixed ? 'success' : 'info')
                    break
                }
                offset = r.nextOffset
            }
        } catch (e: any) {
            toast(e.message, 'error')
        } finally {
            setSyncing(null)
            load()
        }
    }

    const exportCsv = () => {
        downloadCsv(`siparisler-${new Date().toISOString().slice(0, 10)}.csv`, [
            ['Sipariş No', 'Tarih', 'Öğrenci', 'Veli', 'E-posta', 'Telefon', 'Ürün', 'Tutar', 'Ödeme durumu', 'Açıklama'],
            ...filtered.map(o => [
                o.orderNumber, formatDate(o.createdAt), o.students.join(', '), o.customer.name, o.customer.email, o.customer.phone || '',
                o.items.map(i => i.name + (i.variant ? ` (${i.variant})` : '')).join(', '), o.amount.toFixed(2).replace('.', ','),
                o.view.label, o.view.detail || ''
            ])
        ])
    }

    return (
        <div className="mx-auto max-w-7xl">
            <PageHeader
                title="Siparişler"
                description="Her siparişin gerçek ödeme durumu. Bir satıra tıklayarak ayrıntıları ve ödeme geçmişini görün."
                actions={<>
                    <Button variant="ghost" icon={<RefreshCw className="h-4 w-4" />} onClick={() => { setOrders(null); load() }}>Yenile</Button>
                    <Button icon={<Download className="h-4 w-4" />} onClick={exportCsv} disabled={!filtered.length}>Excel&apos;e aktar</Button>
                    <Button variant="primary" icon={<Landmark className="h-4 w-4" />} loading={!!syncing} onClick={bankSync}>
                        {syncing || 'Bankadan doğrula'}
                    </Button>
                </>}
            />

            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Toplam tahsilat" value={formatTRY(Math.round(stats.revenue))} hint={`${stats.paidCount} ödenmiş sipariş`} icon={<Wallet className="h-4 w-4" />} tone="green" />
                <StatCard label="Bugün" value={formatTRY(Math.round(stats.todayRevenue))} hint={`${stats.todayCount} ödeme`} icon={<CheckCircle2 className="h-4 w-4" />} tone="blue" />
                <StatCard label="Ödenmedi" value={stats.unpaid} hint="Veliyle iletişim gerekebilir" icon={<ShoppingBag className="h-4 w-4" />} tone="amber"
                    onClick={() => setFilter('unpaid')} active={filter === 'unpaid'} />
                <StatCard label="Kontrol gerekli" value={stats.review} hint="Mükerrer veya onaysız ödeme" icon={<AlertTriangle className="h-4 w-4" />} tone={stats.review ? 'red' : 'gray'}
                    onClick={() => setFilter('review')} active={filter === 'review'} />
            </div>

            <Card padded={false}>
                <div className="flex flex-col gap-3 border-b border-slate-100 p-4 2xl:flex-row 2xl:items-center 2xl:justify-between">
                    <Segmented options={FILTERS.map(f => ({ ...f, count: counts[f.value] }))} value={filter} onChange={setFilter} />
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <select
                            value={product}
                            onChange={e => setProduct(e.target.value)}
                            className="h-10 rounded-lg border-0 bg-white pl-3 pr-8 text-sm text-slate-700 ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-slate-900/20 sm:w-56"
                        >
                            <option value="">Tüm ürünler</option>
                            {products.map(p => <option key={p} value={p}>{p}</option>)}
                        </select>
                        <SearchInput value={query} onChange={setQuery} placeholder="Öğrenci, veli, telefon, sipariş no…" className="sm:w-72 xl:w-64" />
                    </div>
                </div>
                <p className="border-b border-slate-100 bg-slate-50/50 px-5 py-2.5 text-xs text-slate-500">{FILTER_HINT[filter]}</p>

                {error ? (
                    <EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="Siparişler yüklenemedi" description={error} action={<Button onClick={load}>Tekrar dene</Button>} />
                ) : !orders ? (
                    <TableSkeleton />
                ) : filtered.length === 0 ? (
                    <EmptyState icon={<ShoppingBag className="h-6 w-6" />} title="Bu görünümde sipariş yok" description={query ? 'Aramanızla eşleşen sipariş bulunamadı.' : undefined} />
                ) : (
                    <>
                        {/* Masaüstü tablo */}
                        <div className="hidden md:block">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-left text-xs font-medium uppercase tracking-wide text-slate-400">
                                        <th className="px-5 py-3 font-medium">Öğrenci / Ürün</th>
                                        <th className="px-3 py-3 font-medium">Veli</th>
                                        <th className="px-3 py-3 text-right font-medium">Tutar</th>
                                        <th className="px-3 py-3 font-medium">Ödeme</th>
                                        <th className="px-3 py-3 font-medium">Tarih</th>
                                        <th className="w-10" />
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {visible.map(o => (
                                        <tr key={o.id} onClick={() => setOpenId(o.id)} className={cx('group cursor-pointer transition-colors hover:bg-slate-50', o.view.state === 'PAID_IN_OTHER_ORDER' && 'opacity-60')}>
                                            <td className="max-w-[320px] px-5 py-3.5">
                                                <p className="truncate font-medium text-slate-900">{o.students.join(', ') || o.items[0]?.variant || '—'}</p>
                                                <p className="truncate text-xs text-slate-500">{o.items.map(i => i.name).join(', ')}</p>
                                            </td>
                                            <td className="max-w-[220px] px-3 py-3.5">
                                                <p className="truncate text-slate-700">{o.customer.name}</p>
                                                <p className="truncate text-xs text-slate-400">{o.customer.phone || o.customer.email}</p>
                                            </td>
                                            <td className="whitespace-nowrap px-3 py-3.5 text-right font-medium tabular-nums text-slate-900">{formatTRY(o.amount)}</td>
                                            <td className="px-3 py-3.5">
                                                <PaymentStateBadge state={o.view.state} label={o.view.label} />
                                                {o.view.state === 'DECLINED' && o.view.detail && (
                                                    <p className="mt-1 max-w-[220px] truncate text-xs text-slate-500" title={o.view.detail}>{friendlyReason(o.view.detail)}</p>
                                                )}
                                                {o.view.state === 'PAID_IN_OTHER_ORDER' && o.view.relatedOrderNumbers?.[0] && (
                                                    <p className="mt-1 font-mono text-[11px] text-slate-400">→ {o.view.relatedOrderNumbers[0]}</p>
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap px-3 py-3.5 text-slate-500" title={formatDate(o.createdAt)}>{relativeTime(o.createdAt)}</td>
                                            <td className="pr-4"><ChevronRight className="h-4 w-4 text-slate-300 group-hover:text-slate-500" /></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobil liste */}
                        <ul className="divide-y divide-slate-100 md:hidden">
                            {visible.map(o => (
                                <li key={o.id}>
                                    <button onClick={() => setOpenId(o.id)} className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left active:bg-slate-50">
                                        <div className="min-w-0">
                                            <p className="truncate font-medium text-slate-900">{o.students.join(', ') || o.customer.name}</p>
                                            <p className="truncate text-xs text-slate-500">{o.items.map(i => i.name).join(', ')}</p>
                                            <div className="mt-2"><PaymentStateBadge state={o.view.state} label={o.view.label} /></div>
                                        </div>
                                        <div className="shrink-0 text-right">
                                            <p className="font-medium tabular-nums text-slate-900">{formatTRY(o.amount)}</p>
                                            <p className="mt-1 text-xs text-slate-400">{relativeTime(o.createdAt)}</p>
                                        </div>
                                    </button>
                                </li>
                            ))}
                        </ul>

                        {hasMore && (
                            <div className="border-t border-slate-100 p-3 text-center">
                                <Button variant="ghost" onClick={more}>Daha fazla göster ({remaining})</Button>
                            </div>
                        )}
                    </>
                )}
            </Card>

            <OrderDrawer order={openOrder} onClose={() => setOpenId(null)} onOpenOrderNumber={openByNumber} onChanged={load} />
            {dialog}
        </div>
    )
}
