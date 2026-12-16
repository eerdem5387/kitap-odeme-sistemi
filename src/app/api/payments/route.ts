import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { loadAdminOrders } from '@/lib/admin-orders'

export const dynamic = 'force-dynamic'

// Ödeme hareketleri (başarılı tahsilatlar + banka redleri) ve ilgili siparişler. Sadece admin.
export async function GET(request: NextRequest) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const { rows, events } = await loadAdminOrders()
        const used = new Set(events.map(e => e.orderId))
        return NextResponse.json(
            { events, orders: rows.filter(r => used.has(r.id)) },
            { headers: { 'Cache-Control': 'private, no-store' } }
        )
    } catch (error) {
        return handleApiError(error)
    }
}
