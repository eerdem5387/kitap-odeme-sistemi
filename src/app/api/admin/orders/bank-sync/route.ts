import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { reconcileOrderWithBank } from '@/lib/order-payment'
import { loadAdminOrders } from '@/lib/admin-orders'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const BATCH_SIZE = 40
const CONCURRENCY = 4

/**
 * Ödemesi görünmeyen siparişleri toplu olarak bankaya sorar.
 * Bir çağrıda en fazla BATCH_SIZE sipariş işlenir; admin ekranı "remaining" 0 olana kadar tekrar çağırır.
 * Body: { days?: number, offset?: number }
 */
export async function POST(request: NextRequest) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const body = await request.json().catch(() => ({}))
        const days = Math.min(Math.max(Number(body.days) || 60, 1), 365)
        const offset = Math.max(Number(body.offset) || 0, 0)

        const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
        const { rows } = await loadAdminOrders()

        // Sadece "ödenmemiş" görünen ve başka siparişte ödenmemiş olanları sor
        const candidates = rows.filter(o =>
            o.createdAt >= since &&
            (o.view.state === 'DECLINED' || o.view.state === 'ABANDONED' || o.view.state === 'NEEDS_REVIEW')
        )

        const batch = candidates.slice(offset, offset + BATCH_SIZE)
        const results: any[] = []

        // İlk sorgu yetki hatası verirse hepsini boşuna sormayalım
        if (batch.length > 0) {
            const first = await reconcileOrderWithBank(batch[0].id)
            results.push(first)
            if (first.state === 'ERROR') {
                return NextResponse.json({
                    total: candidates.length,
                    processed: 1,
                    remaining: 0,
                    nextOffset: null,
                    fixed: 0,
                    error: (first as any).bankMessage || (first as any).message || 'Banka sorgusu yapılamadı',
                    results
                })
            }
        }

        let index = 1
        async function worker() {
            while (index < batch.length) {
                const order = batch[index++]
                try {
                    results.push(await reconcileOrderWithBank(order.id))
                } catch (e: any) {
                    results.push({ orderId: order.id, orderNumber: order.orderNumber, state: 'ERROR', message: e?.message })
                }
            }
        }
        await Promise.all(Array.from({ length: CONCURRENCY }, worker))

        const nextOffset = offset + batch.length
        return NextResponse.json({
            total: candidates.length,
            processed: batch.length,
            remaining: Math.max(candidates.length - nextOffset, 0),
            nextOffset: nextOffset < candidates.length ? nextOffset : null,
            fixed: results.filter(r => r.changed).length,
            results
        })
    } catch (error) {
        return handleApiError(error)
    }
}
