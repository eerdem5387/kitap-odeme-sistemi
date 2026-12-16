import { prisma } from './prisma'
import { computePaymentViews, paymentErrorText, type PaymentView } from './payment-view'

/**
 * Admin sipariş/ödeme ekranlarının kullandığı sade veri katmanı.
 * Her iki sitede (servis ve kitap) aynı dosya kullanılır; tek fark aşağıdaki bayraklardır.
 */

// Kitap sitesinde sipariş üzerinde öğrenci adı alanı ve ödeme hata kayıtları tablosu vardır.
const ORDER_HAS_STUDENT_NAME = true
const HAS_FAILURE_LOG_TABLE = true

export interface AdminOrderItem {
    name: string
    variant?: string
    quantity: number
    unitPrice: number
}

export interface AdminOrderRow {
    id: string
    orderNumber: string
    createdAt: string
    status: string
    paymentStatus: string
    amount: number
    customer: { name: string; email: string; phone?: string }
    students: string[]
    items: AdminOrderItem[]
    notes?: string
    attempts: number
    paidAt?: string
    view: PaymentView
}

export interface AdminPaymentEvent {
    id: string
    kind: 'PAID' | 'FAILED'
    amount: number
    createdAt: string
    reason?: string
    installments?: string
    transactionId?: string
    source?: string
    orderId: string
}

const isStudentAttribute = (name: string) => /öğrenci|ogrenci|student/i.test(name)

function parseGateway(raw: string | null): Record<string, any> {
    if (!raw) return {}
    try {
        const g = JSON.parse(raw)
        return g && typeof g === 'object' ? g : {}
    } catch {
        return {}
    }
}

function installmentsOf(g: Record<string, any>) {
    const t = String(g.Instalment || g.taksit || g.installment || '').trim()
    return t && t !== '0' && t !== '1' ? t : undefined
}

function sourceOf(g: Record<string, any>) {
    const s = String(g.source || '')
    if (s === 'admin_mark_paid' || s === 'admin' || s === 'manual_reconciliation') return 'Admin onayı'
    if (s.includes('excel') || s.includes('reconcile') || s === 'bank-inquiry' || s.includes('order_status')) return 'Banka mutabakatı'
    if (s === 'backfill_missing_payment') return 'Sistem düzeltmesi'
    return 'Ziraat POS'
}

async function loadFailureLogs(orderIds?: string[]) {
    if (!HAS_FAILURE_LOG_TABLE) return [] as { id: string; orderId: string; reason: string; source: string; createdAt: Date }[]
    const where = orderIds ? `WHERE "orderId" = ANY($1::text[])` : ''
    return prisma.$queryRawUnsafe<{ id: string; orderId: string; reason: string; source: string; createdAt: Date }[]>(
        `SELECT id, "orderId", reason, source, "createdAt" FROM payment_failure_logs ${where} ORDER BY "createdAt" DESC`,
        ...(orderIds ? [orderIds] : [])
    ).catch(() => [])
}

/** Tüm siparişleri admin listesi için hazırlar (ödeme durumu dahil). */
export async function loadAdminOrders(): Promise<{ rows: AdminOrderRow[]; events: AdminPaymentEvent[] }> {
    const orders: any[] = await prisma.order.findMany({
        select: {
            id: true,
            orderNumber: true,
            userId: true,
            status: true,
            paymentStatus: true,
            finalAmount: true,
            notes: true,
            createdAt: true,
            ...(ORDER_HAS_STUDENT_NAME ? { studentName: true } : {}),
            user: { select: { name: true, email: true, phone: true } },
            shippingAddress: { select: { firstName: true, lastName: true, phone: true } },
            items: {
                select: {
                    productId: true,
                    variationId: true,
                    quantity: true,
                    unitPrice: true,
                    product: { select: { name: true } },
                    variation: {
                        select: {
                            attributes: {
                                select: { attributeValue: { select: { value: true, attribute: { select: { name: true } } } } }
                            }
                        }
                    }
                }
            },
            payments: {
                select: { id: true, status: true, amount: true, transactionId: true, gatewayResponse: true, createdAt: true },
                orderBy: { createdAt: 'desc' }
            }
        } as any,
        orderBy: { createdAt: 'desc' }
    })

    const logs = await loadFailureLogs()
    const lastBankFailure = new Map<string, string>()
    for (const l of logs) {
        if (l.source === 'abandoned') continue
        if (!lastBankFailure.has(l.orderId)) lastBankFailure.set(l.orderId, l.reason)
    }

    const views = computePaymentViews(
        orders.map(o => ({ ...o, failureReason: lastBankFailure.get(o.id) || null }))
    )

    const rows: AdminOrderRow[] = orders.map(o => {
        const students = new Set<string>()
        if (o.studentName && String(o.studentName).trim()) students.add(String(o.studentName).trim())
        const items: AdminOrderItem[] = o.items.map((it: any) => {
            const attrs = (it.variation?.attributes || []).map((a: any) => a.attributeValue)
            attrs.filter((a: any) => isStudentAttribute(a.attribute.name)).forEach((a: any) => students.add(a.value))
            const variant = attrs.filter((a: any) => !isStudentAttribute(a.attribute.name)).map((a: any) => a.value).join(' / ')
            return {
                name: it.product?.name || 'Ürün',
                variant: variant || undefined,
                quantity: it.quantity,
                unitPrice: Number(it.unitPrice)
            }
        })
        const addr = o.shippingAddress
        const paid = o.payments.find((p: any) => p.status === 'COMPLETED')
        const bankAttempts = o.payments.length + logs.filter(l => l.orderId === o.id && l.source !== 'abandoned').length
        return {
            id: o.id,
            orderNumber: o.orderNumber,
            createdAt: o.createdAt.toISOString(),
            status: o.status,
            paymentStatus: o.paymentStatus,
            amount: Number(o.finalAmount),
            customer: {
                name: (addr ? `${addr.firstName} ${addr.lastName}`.trim() : '') || o.user?.name || 'Müşteri',
                email: o.user?.email || '',
                phone: addr?.phone || o.user?.phone || undefined
            },
            students: Array.from(students),
            items,
            notes: o.notes || undefined,
            attempts: bankAttempts,
            paidAt: paid ? paid.createdAt.toISOString() : undefined,
            view: views.get(o.id)!
        }
    })

    const events: AdminPaymentEvent[] = []
    for (const o of orders) {
        for (const p of o.payments) {
            const g = parseGateway(p.gatewayResponse)
            events.push({
                id: p.id,
                kind: p.status === 'COMPLETED' ? 'PAID' : 'FAILED',
                amount: Number(p.amount),
                createdAt: p.createdAt.toISOString(),
                reason: p.status === 'COMPLETED' ? undefined : (paymentErrorText(p.gatewayResponse) || 'Ödeme reddedildi'),
                installments: installmentsOf(g),
                transactionId: p.transactionId || undefined,
                source: p.status === 'COMPLETED' ? sourceOf(g) : undefined,
                orderId: o.id
            })
        }
    }
    // Banka reddi kayıtları (ödeme kaydı oluşturulmadan tutulmuş olanlar)
    const failedPaymentOrders = new Set(events.filter(e => e.kind === 'FAILED').map(e => `${e.orderId}:${e.createdAt.slice(0, 16)}`))
    const orderAmount = new Map(rows.map(r => [r.id, r.amount]))
    for (const l of logs) {
        if (l.source === 'abandoned' || !orderAmount.has(l.orderId)) continue
        const at = new Date(l.createdAt).toISOString()
        if (failedPaymentOrders.has(`${l.orderId}:${at.slice(0, 16)}`)) continue
        events.push({
            id: `log_${l.id}`,
            kind: 'FAILED',
            amount: orderAmount.get(l.orderId) || 0,
            createdAt: at,
            reason: l.reason,
            orderId: l.orderId
        })
    }
    events.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

    return { rows, events }
}

export interface TimelineEntry {
    at: string
    kind: 'CREATED' | 'PAID' | 'FAILED' | 'ABANDONED' | 'NOTE'
    title: string
    detail?: string
}

/** Tek siparişin ödeme geçmişi (çekmece görünümü için). */
export async function loadOrderTimeline(orderId: string): Promise<TimelineEntry[]> {
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
            createdAt: true,
            payments: { select: { status: true, amount: true, gatewayResponse: true, transactionId: true, createdAt: true } }
        }
    })
    if (!order) return []
    const entries: TimelineEntry[] = [{ at: order.createdAt.toISOString(), kind: 'CREATED', title: 'Sipariş oluşturuldu' }]
    for (const p of order.payments) {
        const g = parseGateway(p.gatewayResponse)
        if (p.status === 'COMPLETED') {
            const inst = installmentsOf(g)
            entries.push({
                at: p.createdAt.toISOString(),
                kind: 'PAID',
                title: `Ödeme alındı · ${Number(p.amount).toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' })}`,
                detail: [sourceOf(g), inst ? `${inst} taksit` : null, g.AuthCode ? `Onay kodu ${g.AuthCode}` : null].filter(Boolean).join(' · ')
            })
        } else {
            entries.push({
                at: p.createdAt.toISOString(),
                kind: 'FAILED',
                title: g.unverified ? 'Doğrulanamayan banka cevabı' : 'Banka reddetti',
                detail: paymentErrorText(p.gatewayResponse)
            })
        }
    }
    const logs = await loadFailureLogs([orderId])
    for (const l of logs) {
        const at = new Date(l.createdAt).toISOString()
        if (l.source !== 'abandoned' && entries.some(e => e.kind === 'FAILED' && e.at.slice(0, 16) === at.slice(0, 16))) continue
        entries.push({
            at,
            kind: l.source === 'abandoned' ? 'ABANDONED' : 'FAILED',
            title: l.source === 'abandoned' ? 'Ödeme tamamlanmadı' : 'Banka reddetti',
            detail: l.reason
        })
    }
    return entries.sort((a, b) => a.at.localeCompare(b.at))
}
