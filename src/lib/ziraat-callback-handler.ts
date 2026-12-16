import { ziraatPaymentService } from '@/lib/ziraat-payment'
import { prisma } from '@/lib/prisma'
import { emailService } from '@/lib/email'
import { extractFailureReason, logPaymentFailure } from '@/lib/payment-failure-log'
import { markOrderPaid, markOrderPaymentFailed } from '@/lib/order-payment'

function pick(data: Record<string, any>, keys: string[]): string {
    for (const key of keys) {
        const value = data[key]
        if (value !== undefined && value !== null && String(value).trim() !== '') {
            return String(value).trim()
        }
    }
    return ''
}

export type ZiraatCallbackResult = {
    success: boolean
    /** NestPay, gövde tam olarak "Approved" olana kadar 5 dakikada bir yeniden dener. Yalnızca kalıcı yazımdan sonra true. */
    acknowledge: boolean
    declined: boolean
    redirectUrl: string
    orderId?: string
}

export function nestpayAckResponse() {
    return new Response('Approved', {
        status: 200,
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store'
        }
    })
}

export function nestpayRetryResponse() {
    return new Response('Retry', {
        status: 200,
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store'
        }
    })
}

export async function readCallbackData(request: Request): Promise<Record<string, string>> {
    const contentType = (request.headers.get('content-type') || '').toLowerCase()

    try {
        const form = await request.clone().formData()
        const parsed = parseCallbackBody(form)
        if (Object.keys(parsed).length > 0) return parsed
    } catch {
        // multipart değilse veya gövde form değilse aşağıda metin olarak okunur
    }

    let raw = ''
    try {
        raw = await request.text()
    } catch {
        raw = ''
    }

    const trimmed = raw.trim()
    let data: Record<string, string> = {}
    if (!trimmed) {
        data = {}
    } else if (trimmed.startsWith('{') || contentType.includes('json')) {
        try {
            const json = JSON.parse(trimmed)
            if (json && typeof json === 'object' && !Array.isArray(json)) {
                for (const [key, value] of Object.entries(json)) {
                    if (value !== undefined && value !== null) data[key] = String(value)
                }
            }
        } catch {
            data = parseCallbackBody(new URLSearchParams(trimmed))
        }
    } else {
        data = parseCallbackBody(new URLSearchParams(trimmed))
    }

    try {
        const url = new URL(request.url)
        url.searchParams.forEach((value, key) => {
            if (!data[key]) data[key] = value
        })
    } catch {
        // url okunamazsa yalnızca gövde kullanılır
    }

    return data
}

export async function processZiraatCallback(
    data: Record<string, any>,
    baseUrl: string
): Promise<ZiraatCallbackResult> {
    const orderRef = pick(data, ['oid', 'OID', 'ReturnOid', 'returnOid', 'OrderId', 'orderId'])
    const transId = pick(data, ['TransId', 'transId', 'TRANSID', 'HostRefNum', 'hostRefNum'])
    const amountRaw = pick(data, ['amount', 'Amount', 'AMOUNT']).replace(',', '.')
    const amount = Number(amountRaw || 0)

    if (!orderRef) {
        return { success: false, acknowledge: false, declined: false, redirectUrl: `${baseUrl}/payment/fail?error=SiparisNoBulunamadi` }
    }

    const existingOrder = await prisma.order.findFirst({
        where: { OR: [{ id: orderRef }, { orderNumber: orderRef }] },
        select: { id: true, paymentStatus: true, finalAmount: true, user: { select: { email: true } } }
    })
    if (!existingOrder) {
        return { success: false, acknowledge: false, declined: false, orderId: orderRef, redirectUrl: `${baseUrl}/payment/fail?error=SiparisBulunamadi` }
    }
    const orderId = existingOrder.id
    const orderAmount = Number(existingOrder.finalAmount)
    const safeData = redactCallback(data)

    const result = await ziraatPaymentService.verifyCallback(data)

    // İmzası doğrulanamayan cevap: siparişe dokunma, sadece kayıt düş
    if (result.unverified) {
        await logPaymentFailure({
            orderId,
            reason: 'Doğrulanamayan banka cevabı (imza uyuşmadı) — sipariş değiştirilmedi',
            errorCode: 'UNVERIFIED',
            source: 'ziraat_callback',
            rawPayload: safeData
        }).catch(() => null)
        return {
            success: false,
            acknowledge: false,
            declined: false,
            orderId,
            redirectUrl: existingOrder.paymentStatus === 'COMPLETED'
                ? `${baseUrl}/payment/success?orderId=${orderId}`
                : `${baseUrl}/payment/fail?orderId=${orderId}&error=${encodeURIComponent('Ödeme sonucu doğrulanamadı. Kartınızdan çekim yapıldıysa bizimle iletişime geçin.')}`
        }
    }

    if (result.success) {
        const paid = await markOrderPaid({
            orderId,
            amount: amount || orderAmount,
            transactionId: transId || null,
            gatewayResponse: data,
            source: 'Ziraat POS'
        })

        if (paid.status === 'AMOUNT_MISMATCH') {
            return {
                success: false,
                acknowledge: true,
                declined: false,
                orderId,
                redirectUrl: `${baseUrl}/payment/fail?orderId=${orderId}&error=${encodeURIComponent('Ödeme tutarı sipariş tutarıyla uyuşmuyor. Lütfen bizimle iletişime geçin.')}`
            }
        }

        if (paid.status === 'PAID') {
            emailService.sendOrderStatusUpdate(
                { id: orderId, user: existingOrder.user } as any,
                existingOrder.user.email,
                'CONFIRMED'
            ).catch((e) => console.error('Email send error:', e))
        }

        return { success: true, acknowledge: true, declined: false, orderId, redirectUrl: `${baseUrl}/payment/success?orderId=${orderId}` }
    }

    if (existingOrder.paymentStatus === 'COMPLETED') {
        // Ödenmiş sipariş başarısız bir denemeyle bozulmaz
        return { success: true, acknowledge: true, declined: false, orderId, redirectUrl: `${baseUrl}/payment/success?orderId=${orderId}` }
    }

    // Eksik bildirim başarı da değildir başarısızlık da; NestPay yeniden gönderir.
    if (!result.bankDeclined) {
        return { success: false, acknowledge: false, declined: false, orderId, redirectUrl: `${baseUrl}/payment/success?orderId=${orderId}&pending=1` }
    }

    const extracted = extractFailureReason({ ...data, error: result.error })
    const failureReason = extracted.reason || result.error || 'Ödeme işlemi başarısız oldu'

    const failed = await markOrderPaymentFailed({
        orderId,
        amount: amount || orderAmount,
        transactionId: transId || null,
        gatewayResponse: { ...data, error: failureReason }
    })
    if (failed === 'IGNORED_ALREADY_PAID') {
        return { success: true, acknowledge: true, declined: false, orderId, redirectUrl: `${baseUrl}/payment/success?orderId=${orderId}` }
    }

    await logPaymentFailure({
        orderId,
        reason: failureReason,
        errorCode: extracted.errorCode,
        source: 'ziraat_callback',
        rawPayload: safeData
    }).catch(() => null)

    return {
        success: false,
        acknowledge: true,
        declined: true,
        orderId,
        redirectUrl: `${baseUrl}/payment/fail?orderId=${orderId}&error=${encodeURIComponent(failureReason)}`
    }
}

const SENSITIVE_KEYS = /^(hash|cavv|md|xid|digest|cardholdername|eci)$/i
function redactCallback(data: Record<string, any>): Record<string, any> {
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(data)) out[k] = SENSITIVE_KEYS.test(k) ? '***' : v
    return out
}

export function parseCallbackBody(input: FormData | URLSearchParams): Record<string, string> {
    const data: Record<string, string> = {}
    input.forEach((value, key) => {
        data[key] = value.toString()
    })
    return data
}
