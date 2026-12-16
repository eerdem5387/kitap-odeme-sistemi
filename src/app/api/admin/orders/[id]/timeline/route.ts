import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { loadOrderTimeline } from '@/lib/admin-orders'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const { id } = await params
        return NextResponse.json(await loadOrderTimeline(id))
    } catch (error) {
        return handleApiError(error)
    }
}
