import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { loadAdminOrders } from '@/lib/admin-orders'

export const dynamic = 'force-dynamic'

// Admin sipariş listesi: her sipariş için gerçek ödeme durumu (başka siparişte ödendi, banka reddetti vb.)
export async function GET(request: NextRequest) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const { rows } = await loadAdminOrders()
        return NextResponse.json(rows, { headers: { 'Cache-Control': 'private, no-store' } })
    } catch (error) {
        return handleApiError(error)
    }
}
