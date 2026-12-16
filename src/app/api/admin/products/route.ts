import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin, handleApiError } from '@/lib/error-handler'

export const dynamic = 'force-dynamic'

/** Admin ürün listesi: fiyat aralığı, seçenek sayısı, ödeme alınan seçenek/sipariş sayısı ve tahsilat. */
export async function GET(request: NextRequest) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const [products, paidItems] = await Promise.all([
            prisma.product.findMany({
                select: {
                    id: true, name: true, slug: true, images: true, price: true, stock: true,
                    productType: true, isActive: true, isFeatured: true, sortOrder: true, createdAt: true,
                    category: { select: { id: true, name: true } },
                    variations: { select: { id: true, price: true } }
                },
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }]
            }),
            prisma.orderItem.findMany({
                where: { order: { paymentStatus: 'COMPLETED' } },
                select: { productId: true, variationId: true, quantity: true, totalPrice: true }
            })
        ])

        const stats = new Map<string, { variations: Set<string>; orders: number; revenue: number }>()
        for (const it of paidItems) {
            const s = stats.get(it.productId) || { variations: new Set<string>(), orders: 0, revenue: 0 }
            if (it.variationId) s.variations.add(it.variationId)
            s.orders += it.quantity
            s.revenue += Number(it.totalPrice)
            stats.set(it.productId, s)
        }

        return NextResponse.json(products.map(p => {
            const prices = p.variations.map(v => Number(p.productType === 'VARIABLE' ? v.price : p.price))
            const s = stats.get(p.id)
            const ids = new Set(p.variations.map(v => v.id))
            return {
                id: p.id,
                name: p.name,
                slug: p.slug,
                image: p.images?.[0] || null,
                category: p.category,
                productType: p.productType,
                isActive: p.isActive,
                isFeatured: p.isFeatured,
                sortOrder: p.sortOrder,
                stock: p.stock,
                price: Number(p.price),
                minPrice: prices.length ? Math.min(...prices) : Number(p.price),
                maxPrice: prices.length ? Math.max(...prices) : Number(p.price),
                variationCount: p.variations.length,
                paidVariationCount: s ? Array.from(s.variations).filter(id => ids.has(id)).length : 0,
                paidCount: s?.orders || 0,
                revenue: s?.revenue || 0,
                deleted: p.name.includes('(silindi)')
            }
        }), { headers: { 'Cache-Control': 'private, no-store' } })
    } catch (error) {
        return handleApiError(error)
    }
}
