import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin, handleApiError } from '@/lib/error-handler'

export async function PUT(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const resolvedParams = await params
        const body = await request.json()
        const { isFeatured } = body

        const product = await prisma.product.update({
            where: { id: resolvedParams.id },
            data: { isFeatured }
        })

        return NextResponse.json({
            message: isFeatured ? 'Ürün öne çıkarıldı' : 'Ürün öne çıkarılmaktan çıkarıldı',
            product
        })
    } catch (error) {
        return handleApiError(error)
    }
}
