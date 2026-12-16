'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Mail, Phone, Landmark, CheckCircle2, XCircle, Clock, CircleDot, ExternalLink, Copy, StickyNote, ArrowRight } from 'lucide-react'
import type { AdminOrderRow, TimelineEntry } from '@/lib/admin-orders'
import { Button, Drawer, adminFetch, formatTRY, formatDate, toast, cx, useConfirm, inputClass, Skeleton } from './ui'
import { STATE_META, PaymentStateBadge, ORDER_STATUS_LABEL } from './payment-status'

interface Props {
    order: AdminOrderRow | null
    onClose: () => void
    /** İlgili başka siparişi açmak için (sipariş numarasıyla) */
    onOpenOrderNumber?: (orderNumber: string) => void
    /** Sipariş değiştiğinde listeyi yenilemek için */
    onChanged?: () => void
}

const toneBox: Record<string, string> = {
    green: 'bg-emerald-50 border-emerald-200/70',
    amber: 'bg-amber-50 border-amber-200/70',
    red: 'bg-rose-50 border-rose-200/70',
    blue: 'bg-sky-50 border-sky-200/70',
    gray: 'bg-slate-50 border-slate-200',
    violet: 'bg-violet-50 border-violet-200/70'
}

export default function OrderDrawer({ order, onClose, onOpenOrderNumber, onChanged }: Props) {
    const [timeline, setTimeline] = useState<TimelineEntry[] | null>(null)
    const [busy, setBusy] = useState<string | null>(null)
    const [markOpen, setMarkOpen] = useState(false)
    const [authCode, setAuthCode] = useState('')
    const { confirm, dialog } = useConfirm()

    useEffect(() => {
        setTimeline(null)
        setMarkOpen(false)
        setAuthCode('')
        if (!order) return
        adminFetch<TimelineEntry[]>(`/api/admin/orders/${order.id}/timeline`).then(setTimeline).catch(() => setTimeline([]))
    }, [order?.id])

    if (!order) return null
    const meta = STATE_META[order.view.state]
    const unpaid = !['PAID', 'PAID_DUPLICATE', 'PAID_IN_OTHER_ORDER'].includes(order.view.state) && order.paymentStatus !== 'COMPLETED'
    const title = order.students.length ? order.students.join(', ') : order.customer.name

    const verifyWithBank = async () => {
        setBusy('bank')
        try {
            const r = await adminFetch<any>(`/api/admin/orders/${order.id}/bank-status`, { method: 'POST' })
            if (r.changed) { toast('Banka ödemeyi onayladı. Sipariş "Ödendi" olarak güncellendi.'); onChanged?.() }
            else if (r.bankState === 'PAID') toast('Banka: ödeme alınmış. Sipariş zaten güncel.', 'info')
            else if (r.bankState === 'NOT_PAID' || r.bankState === 'NOT_FOUND') toast('Banka: bu sipariş için ödeme alınmamış.', 'info')
            else toast(r.bankMessage || 'Banka sorgusu yapılamadı', 'error')
        } catch (e: any) {
            toast(e.message, 'error')
        } finally { setBusy(null) }
    }

    const markPaid = async () => {
        setBusy('mark')
        try {
            const r = await adminFetch<any>(`/api/admin/orders/${order.id}/mark-paid`, { method: 'POST', body: JSON.stringify({ authCode }) })
            if (r.status === 'AMOUNT_MISMATCH') toast('Tutar uyuşmazlığı nedeniyle işaretlenemedi', 'error')
            else { toast('Sipariş "Ödendi" olarak işaretlendi'); setMarkOpen(false); onChanged?.() }
        } catch (e: any) {
            toast(e.message, 'error')
        } finally { setBusy(null) }
    }

    const changeStatus = async (status: string) => {
        if (status === order.status) return
        if (status === 'CANCELLED' && !(await confirm({
            title: 'Sipariş iptal edilsin mi?',
            message: order.paymentStatus === 'COMPLETED'
                ? 'Bu siparişin ödemesi alınmış. İptal etmek parayı iade etmez; iadeyi Ziraat Sanal POS panelinden ayrıca yapmanız gerekir.'
                : 'Sipariş iptal edildi olarak işaretlenecek.',
            confirmLabel: 'İptal et',
            tone: 'danger'
        }))) return
        setBusy('status')
        try {
            await adminFetch(`/api/admin/orders/${order.id}`, { method: 'PUT', body: JSON.stringify({ status }) })
            toast('Sipariş durumu güncellendi')
            onChanged?.()
        } catch (e: any) {
            toast(e.message, 'error')
        } finally { setBusy(null) }
    }

    // Veli notu ile sistemin eklediği notları ayır (eski kayıtlarda sistem notları " | " ile eklenmiş olabilir)
    const SYSTEM_NOTE = /^(\[SİSTEM\]|Ziraat |Otomatik:|Manuel mutabakat|Mock |UYARI:|Tutar uyuşmazlığı|Mükerrer ödeme)/
    const notes = (order.notes || '').split(/\n| \| /).map(s => s.trim()).filter(Boolean)
    const userNotes = notes.filter(n => !SYSTEM_NOTE.test(n))
    const systemNotes = notes.filter(n => SYSTEM_NOTE.test(n)).map(n => n.replace('[SİSTEM]', '').trim())

    return (
        <>
            <Drawer
                open={!!order}
                onClose={onClose}
                title={<span className="block truncate">{title}</span>}
                subtitle={
                    <span className="flex flex-wrap items-center gap-x-2">
                        <button
                            className="inline-flex items-center gap-1 font-mono text-[13px] hover:text-slate-800"
                            onClick={() => { navigator.clipboard?.writeText(order.orderNumber); toast('Sipariş numarası kopyalandı', 'info') }}
                            title="Kopyala"
                        >
                            {order.orderNumber}<Copy className="h-3 w-3" />
                        </button>
                        <span>·</span>
                        <span>{formatDate(order.createdAt)}</span>
                    </span>
                }
                footer={
                    <div className="flex flex-col gap-3">
                        {unpaid && !markOpen && (
                            <div className="flex flex-wrap gap-2">
                                <Button variant="secondary" icon={<Landmark className="h-4 w-4" />} loading={busy === 'bank'} onClick={verifyWithBank}>
                                    Bankadan doğrula
                                </Button>
                                <Button variant="success" icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => setMarkOpen(true)}>
                                    Ödendi olarak işaretle
                                </Button>
                            </div>
                        )}
                        {markOpen && (
                            <div className="rounded-xl border border-emerald-200 bg-white p-4">
                                <p className="text-sm font-medium text-slate-900">Ödemeyi Ziraat panelinde gördünüz mü?</p>
                                <p className="mt-1 text-sm text-slate-500">
                                    Sipariş {formatTRY(order.amount)} tutarıyla &quot;Ödendi&quot; olarak işaretlenecek. Kim tarafından yapıldığı kayda geçer.
                                </p>
                                <input
                                    value={authCode}
                                    onChange={e => setAuthCode(e.target.value)}
                                    placeholder="Onay kodu (isteğe bağlı)"
                                    className={cx(inputClass, 'mt-3')}
                                />
                                <div className="mt-3 flex justify-end gap-2">
                                    <Button size="sm" onClick={() => setMarkOpen(false)}>Vazgeç</Button>
                                    <Button size="sm" variant="success" loading={busy === 'mark'} onClick={markPaid}>Evet, ödendi</Button>
                                </div>
                            </div>
                        )}
                        <div className="flex items-center justify-between gap-3">
                            <label className="flex items-center gap-2 text-sm text-slate-500">
                                Sipariş durumu
                                <select
                                    value={order.status}
                                    disabled={busy === 'status'}
                                    onChange={e => changeStatus(e.target.value)}
                                    className="h-8 rounded-lg border-0 bg-white py-0 pl-2 pr-8 text-sm text-slate-800 ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-slate-900/20"
                                >
                                    {Object.entries(ORDER_STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                                </select>
                            </label>
                            <Link href={`/admin/orders/${order.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900">
                                Tüm detaylar <ExternalLink className="h-3.5 w-3.5" />
                            </Link>
                        </div>
                    </div>
                }
            >
                {/* Durum */}
                <div className={cx('rounded-2xl border p-4', toneBox[meta.tone])}>
                    <div className="flex items-center justify-between gap-3">
                        <PaymentStateBadge state={order.view.state} label={order.view.label} />
                        <span className="text-xl font-semibold tabular-nums text-slate-900">{formatTRY(order.amount)}</span>
                    </div>
                    {order.view.detail && <p className="mt-3 text-sm text-slate-700">{order.view.detail}</p>}
                    {meta.action && order.view.state !== 'PAID' && <p className="mt-2 text-sm font-medium text-slate-800">{meta.action}</p>}
                    {order.view.relatedOrderNumbers && order.view.relatedOrderNumbers.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                            {order.view.relatedOrderNumbers.map(n => (
                                <button
                                    key={n}
                                    onClick={() => onOpenOrderNumber?.(n)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-white/80 px-2.5 py-1 font-mono text-xs text-slate-700 ring-1 ring-slate-200 hover:bg-white"
                                >
                                    {n} <ArrowRight className="h-3 w-3" />
                                </button>
                            ))}
                        </div>
                    )}
                    {order.paidAt && <p className="mt-3 text-xs text-slate-500">Ödeme tarihi: {formatDate(order.paidAt)}</p>}
                </div>

                {/* Kalemler */}
                <section className="mt-6">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Sipariş</h3>
                    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200/80">
                        {order.items.map((it, i) => (
                            <li key={i} className="flex items-center justify-between gap-4 px-4 py-3">
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-medium text-slate-900">{it.name}</p>
                                    {it.variant && <p className="text-xs text-slate-500">{it.variant}</p>}
                                </div>
                                <p className="shrink-0 text-sm tabular-nums text-slate-700">
                                    {it.quantity > 1 && <span className="text-slate-400">{it.quantity} × </span>}{formatTRY(it.unitPrice)}
                                </p>
                            </li>
                        ))}
                    </ul>
                </section>

                {/* Veli */}
                <section className="mt-6">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Veli</h3>
                    <div className="rounded-xl border border-slate-200/80 p-4">
                        <p className="font-medium text-slate-900">{order.customer.name}</p>
                        <div className="mt-2 flex flex-col gap-1.5 text-sm">
                            {order.customer.email && (
                                <a href={`mailto:${order.customer.email}`} className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900">
                                    <Mail className="h-4 w-4 text-slate-400" />{order.customer.email}
                                </a>
                            )}
                            {order.customer.phone && (
                                <a href={`tel:${order.customer.phone}`} className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900">
                                    <Phone className="h-4 w-4 text-slate-400" />{order.customer.phone}
                                </a>
                            )}
                        </div>
                    </div>
                </section>

                {/* Not */}
                {userNotes.length > 0 && (
                    <section className="mt-6">
                        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Veli notu</h3>
                        <div className="flex gap-2 rounded-xl bg-amber-50/60 p-3 text-sm text-slate-700">
                            <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                            <p className="whitespace-pre-line">{userNotes.join('\n')}</p>
                        </div>
                    </section>
                )}

                {/* Ödeme geçmişi */}
                <section className="mt-6">
                    <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Ödeme geçmişi</h3>
                    {!timeline ? (
                        <div className="space-y-3"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
                    ) : (
                        <ol className="relative ml-2 border-l border-slate-200">
                            {timeline.map((t, i) => (
                                <li key={i} className="relative pb-5 pl-6 last:pb-0">
                                    <span className="absolute -left-[11px] top-0 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-white">
                                        {t.kind === 'PAID' && <CheckCircle2 className="h-5 w-5 text-emerald-500" />}
                                        {t.kind === 'FAILED' && <XCircle className="h-5 w-5 text-rose-500" />}
                                        {t.kind === 'ABANDONED' && <Clock className="h-5 w-5 text-amber-500" />}
                                        {(t.kind === 'CREATED' || t.kind === 'NOTE') && <CircleDot className="h-5 w-5 text-slate-400" />}
                                    </span>
                                    <p className="text-sm font-medium text-slate-900">{t.title}</p>
                                    {t.detail && <p className="text-sm text-slate-500">{t.detail}</p>}
                                    <p className="mt-0.5 text-xs text-slate-400">{formatDate(t.at)}</p>
                                </li>
                            ))}
                        </ol>
                    )}
                    {systemNotes.length > 0 && (
                        <details className="mt-4 text-sm">
                            <summary className="cursor-pointer text-slate-500 hover:text-slate-700">Sistem notları ({systemNotes.length})</summary>
                            <ul className="mt-2 space-y-1 text-slate-600">
                                {systemNotes.map((n, i) => <li key={i} className="rounded-lg bg-slate-50 px-3 py-2">{n}</li>)}
                            </ul>
                        </details>
                    )}
                </section>
            </Drawer>
            {dialog}
        </>
    )
}
