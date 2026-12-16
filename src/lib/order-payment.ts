import { prisma } from './prisma'

/**
 * Siparişin ödeme sonucunu veritabanına işleyen tek nokta.
 * Banka callback'i ve admin "bankadan doğrula" işlemi bunu kullanır.
 *
 * Kurallar:
 * - Ödenmiş (COMPLETED) bir sipariş asla geri "FAILED/PENDING" yapılmaz.
 * - Aynı işlem iki kez gelirse (tarayıcı + banka sunucu bildirimi) ikinci çağrı hiçbir şeyi değiştirmez.
 * - Bankadan gelen tutar sipariş tutarıyla uyuşmazsa sipariş onaylanmaz, admin kontrolü için işaretlenir.
 * - Ödeme onaylanınca öğrencinin (varyasyonun) stoğu düşürülür; böylece aynı öğrenci için tekrar ödeme alınmaz.
 */

const SYSTEM_TAG = '[SİSTEM]'
const TX_OPTIONS = { maxWait: 10000, timeout: 20000 }

function appendSystemNote(existing: string | null | undefined, message: string): string {
    const line = `${SYSTEM_TAG} ${message}`
    return existing ? `${existing}\n${line}` : line
}

export function amountsMatch(a: number, b: number): boolean {
    return Math.abs(Math.round(a * 100) - Math.round(b * 100)) <= 1
}

export interface MarkPaidInput {
    orderId: string
    amount: number
    transactionId?: string | null
    gatewayResponse?: unknown
    source: string
}

export type MarkPaidResult =
    | { status: 'PAID'; orderId: string; duplicateStudents: number }
    | { status: 'ALREADY_PAID'; orderId: string }
    | { status: 'AMOUNT_MISMATCH'; orderId: string; expected: number; received: number }

async function recordPayment(
    tx: any,
    data: { orderId: string; amount: number; status: 'COMPLETED' | 'FAILED'; transactionId?: string | null; gatewayResponse?: unknown }
) {
    const transactionId = data.transactionId || null
    if (transactionId) {
        const existing = await tx.payment.findUnique({ where: { transactionId } })
        if (existing) return existing
    }
    return tx.payment.create({
        data: {
            orderId: data.orderId,
            amount: data.amount,
            method: 'CREDIT_CARD',
            status: data.status,
            transactionId,
            gatewayResponse: data.gatewayResponse === undefined ? null : JSON.stringify(data.gatewayResponse)
        }
    })
}

export async function markOrderPaid(input: MarkPaidInput): Promise<MarkPaidResult> {
    return prisma.$transaction(async (tx) => {
        const order = await tx.order.findUnique({
            where: { id: input.orderId },
            include: { items: true }
        })
        if (!order) throw new Error(`Sipariş bulunamadı: ${input.orderId}`)

        // Para çekildiği için ödeme kaydı her durumda tutulur
        await recordPayment(tx, {
            orderId: order.id,
            amount: input.amount,
            status: 'COMPLETED',
            transactionId: input.transactionId,
            gatewayResponse: input.gatewayResponse
        })

        if (order.paymentStatus === 'COMPLETED') {
            return { status: 'ALREADY_PAID' as const, orderId: order.id }
        }

        const expected = Number(order.finalAmount)
        if (!amountsMatch(expected, input.amount)) {
            await tx.order.update({
                where: { id: order.id },
                data: {
                    notes: appendSystemNote(
                        order.notes,
                        `Tutar uyuşmazlığı (${input.source}): bankadan ${input.amount.toFixed(2)} TL çekildi, sipariş tutarı ${expected.toFixed(2)} TL. Sipariş onaylanmadı, kontrol edin.`
                    )
                }
            })
            return { status: 'AMOUNT_MISMATCH' as const, orderId: order.id, expected, received: input.amount }
        }

        // Yarış durumuna karşı: sadece henüz ödenmemişse güncelle
        const updated = await tx.order.updateMany({
            where: { id: order.id, paymentStatus: { not: 'COMPLETED' } },
            data: { paymentStatus: 'COMPLETED', status: 'CONFIRMED' }
        })
        if (updated.count === 0) {
            return { status: 'ALREADY_PAID' as const, orderId: order.id }
        }

        // Stok düş: öğrenci (varyasyon) bir kez ödendikten sonra tekrar ödenemez
        let duplicateStudents = 0
        for (const item of order.items) {
            if (item.variationId) {
                const v = await tx.productVariation.findUnique({ where: { id: item.variationId }, select: { stock: true } })
                if (v && v.stock !== -1) {
                    if (v.stock < item.quantity) duplicateStudents++
                    await tx.productVariation.update({
                        where: { id: item.variationId },
                        data: { stock: Math.max(v.stock - item.quantity, 0) }
                    })
                }
            } else {
                const p = await tx.product.findUnique({ where: { id: item.productId }, select: { stock: true } })
                if (p && p.stock !== -1) {
                    await tx.product.update({
                        where: { id: item.productId },
                        data: { stock: Math.max(p.stock - item.quantity, 0) }
                    })
                }
            }
        }

        if (duplicateStudents > 0) {
            await tx.order.update({
                where: { id: order.id },
                data: {
                    notes: appendSystemNote(
                        order.notes,
                        'Mükerrer ödeme olabilir: bu öğrenci için daha önce ödeme alınmış. Kontrol edip gerekirse iade edin.'
                    )
                }
            })
        }

        return { status: 'PAID' as const, orderId: order.id, duplicateStudents }
    }, TX_OPTIONS)
}

export async function markOrderPaymentFailed(input: {
    orderId: string
    amount: number
    transactionId?: string | null
    gatewayResponse?: unknown
}): Promise<'FAILED' | 'IGNORED_ALREADY_PAID'> {
    return prisma.$transaction(async (tx) => {
        const order = await tx.order.findUnique({ where: { id: input.orderId }, select: { id: true, paymentStatus: true } })
        if (!order) throw new Error(`Sipariş bulunamadı: ${input.orderId}`)

        await recordPayment(tx, {
            orderId: order.id,
            amount: input.amount,
            status: 'FAILED',
            transactionId: input.transactionId,
            gatewayResponse: input.gatewayResponse
        })

        // Ödenmiş siparişi başarısız bir denemeyle bozma
        if (order.paymentStatus === 'COMPLETED') return 'IGNORED_ALREADY_PAID'

        await tx.order.update({
            where: { id: order.id },
            data: { paymentStatus: 'FAILED' }
        })
        return 'FAILED'
    }, TX_OPTIONS)
}

/**
 * Hash doğrulaması tutmayan banka cevabı: siparişin durumuna dokunulmaz,
 * sadece admin incelemesi için kayıt düşülür.
 */
export async function recordUnverifiedCallback(orderId: string, data: Record<string, unknown>) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } })
    if (!order) return
    const amount = Number(data.amount || 0)
    await prisma.payment.create({
        data: {
            orderId: order.id,
            amount: Number.isFinite(amount) ? amount : 0,
            method: 'CREDIT_CARD',
            status: 'FAILED',
            transactionId: null,
            gatewayResponse: JSON.stringify({ ...data, unverified: true, error: 'Banka cevabı doğrulanamadı (hash uyuşmadı)' })
        }
    })
}

/**
 * Siparişi bankaya sorar; banka ödemeyi onaylamışsa ve tutar tutuyorsa siparişi "Ödendi" yapar.
 * Admin ekranındaki "Bankadan doğrula" işlemi bunu kullanır.
 */
export async function reconcileOrderWithBank(orderId: string) {
    const { ziraatPaymentService } = await import('./ziraat-payment')
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, orderNumber: true, finalAmount: true, paymentStatus: true }
    })
    if (!order) return { orderId, state: 'ERROR' as const, message: 'Sipariş bulunamadı' }

    const bank = await ziraatPaymentService.queryOrderStatus(order.id)
    const base = {
        orderId: order.id,
        orderNumber: order.orderNumber,
        bankState: bank.state,
        bankMessage: bank.message,
        transStat: bank.transStat,
        dbPaymentStatus: order.paymentStatus
    }

    if (bank.state !== 'PAID') {
        return { ...base, state: bank.state, changed: false }
    }

    // Banka tutarı kuruş cinsinden de dönebilir; ikisini de dene
    const expected = Number(order.finalAmount)
    let amount = bank.amount
    if (amount !== undefined && !amountsMatch(amount, expected) && amountsMatch(amount / 100, expected)) amount = amount / 100
    if (amount === undefined) amount = expected

    if (order.paymentStatus === 'COMPLETED') {
        return { ...base, state: 'PAID' as const, changed: false }
    }

    const result = await markOrderPaid({
        orderId: order.id,
        amount,
        transactionId: bank.transactionId || null,
        gatewayResponse: { source: 'bank-inquiry', TRANS_STAT: bank.transStat, AUTH_CODE: bank.authCode, amount },
        source: 'Banka sorgusu'
    })
    return { ...base, state: 'PAID' as const, changed: result.status === 'PAID', result: result.status }
}
