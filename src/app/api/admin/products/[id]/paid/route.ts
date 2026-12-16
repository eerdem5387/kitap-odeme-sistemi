import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { paidVariationIds } from '@/lib/product-save'

export const dynamic = 'force-dynamic'

/** Ürünün ödemesi alınmış seçenekleri (ör. ödeme yapmış öğrenciler). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const { id } = await params
        return NextResponse.json({ paidVariationIds: Array.from(await paidVariationIds(id)) })
    } catch (error) {
        return handleApiError(error)
    }
}
