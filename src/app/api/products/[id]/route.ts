import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { updateProduct } from '@/lib/product-save'
import { handleApiError, NotFoundError, ConflictError, ValidationError, requireAdmin } from '@/lib/error-handler'
import { revalidatePath } from 'next/cache'

export async function DELETE(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        // Admin yetkisi kontrolü
        const authHeader = request.headers.get('authorization')
        requireAdmin(authHeader)

        const resolvedParams = await params
        const productId = resolvedParams.id

        // ID formatını kontrol et
        if (!productId || typeof productId !== 'string') {
            throw new ValidationError('Geçersiz ürün ID')
        }

        // Ürünü bul
        const product = await prisma.product.findUnique({
            where: { id: productId },
            include: {
                variations: true,
                orderItems: true
            }
        })

        if (!product) {
            throw new NotFoundError('Ürün bulunamadı')
        }

        // Ürünün siparişlerde kullanılıp kullanılmadığını kontrol et
        if (product.orderItems.length > 0) {
            // Fiziksel silme yerine güvenli "katalogdan kaldırma" işlemi yap
            const updated = await prisma.product.update({
                where: { id: productId },
                data: {
                    isActive: false,
                    isFeatured: false,
                    stock: 0,
                    images: [],
                    name: product.name.includes('(silindi)')
                        ? product.name
                        : `${product.name} (silindi)`,
                },
            })

            return NextResponse.json(
                {
                    message:
                        'Ürün geçmiş siparişlerde kullanıldığı için tamamen silinemedi, ancak katalogdan kaldırıldı.',
                    product: updated,
                    softDeleted: true,
                },
                { status: 200 },
            )
        }

        // Ürünü sil (varyasyonlar cascade ile silinecek)
        await prisma.product.delete({
            where: { id: productId },
        })

        return NextResponse.json(
            { message: 'Ürün başarıyla silindi', softDeleted: false },
            { status: 200 },
        )

    } catch (error) {
        return handleApiError(error)
    }
}

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const resolvedParams = await params
        const productId = resolvedParams.id

        // ID formatını kontrol et
        if (!productId || typeof productId !== 'string') {
            throw new ValidationError('Geçersiz ürün ID')
        }

        const product = await prisma.product.findUnique({
            where: { id: productId },
            include: {
                category: true,
                variations: {
                    include: {
                        attributes: {
                            include: {
                                attributeValue: {
                                    include: {
                                        attribute: true
                                    }
                                }
                            }
                        }
                    }
                }
            }
        })

        if (!product) {
            throw new NotFoundError('Ürün bulunamadı')
        }

        return NextResponse.json(product)

    } catch (error) {
        return handleApiError(error)
    }
}

export async function PUT(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        requireAdmin(request.headers.get('authorization'))
        const { id: productId } = await params
        if (!productId || typeof productId !== 'string') {
            throw new ValidationError('Geçersiz ürün ID')
        }
        const body = await request.json()
        const summary = await updateProduct(productId, body)

        const product = await prisma.product.findUnique({
            where: { id: productId },
            include: {
                category: true,
                variations: {
                    include: { attributes: { include: { attributeValue: { include: { attribute: true } } } } }
                }
            }
        })
        revalidatePath('/products')
        if (product?.slug) revalidatePath(`/products/${product.slug}`)
        revalidatePath('/')

        return NextResponse.json({ ...product, _summary: summary })
    } catch (error) {
        return handleApiError(error)
    }
}
