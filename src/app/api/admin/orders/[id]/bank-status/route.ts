import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { reconcileOrderWithBank } from '@/lib/order-payment'

export const dynamic = 'force-dynamic'

// Tek bir siparişin ödeme durumunu Ziraat Bankası'ndan sorgular ve gerekirse düzeltir
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const { id } = await params
        const result = await reconcileOrderWithBank(id)
        return NextResponse.json(result)
    } catch (error) {
        return handleApiError(error)
    }
}
