import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { SHOPPING_ENABLED, SHOPPING_CLOSED_MESSAGE } from '@/lib/shop-status'
import { verifyToken } from '@/lib/auth'
import { emailService } from '@/lib/email'
import { handleApiError, UnauthorizedError, NotFoundError, ValidationError, requireAuth, validateRequest } from '@/lib/error-handler'
import { z } from 'zod'

const orderItemSchema = z.object({
    productId: z.coerce.string().min(1, 'Ürün ID gerekli'),
    variationId: z.preprocess((v) => (v === null || v === '' ? undefined : v), z.string().optional()),
    quantity: z.coerce.number().min(1, 'Miktar en az 1 olmalı')
})

const addressSchema = z.object({
    title: z.string().trim().min(1, 'Adres başlığı gerekli'),
    firstName: z.string().trim().min(1, 'Ad gerekli'),
    lastName: z.string().trim().min(1, 'Soyad gerekli'),
    phone: z.string().trim().min(1, 'Telefon gerekli'),
    city: z.string().trim().min(1, 'Şehir gerekli'),
    district: z.string().trim().min(1, 'İlçe gerekli'),
    fullAddress: z.string().trim().min(1, 'Adres gerekli')
})

const createOrderSchema = z.object({
    items: z.array(orderItemSchema).min(1, 'En az bir ürün gerekli'),
    shippingAddress: addressSchema,
    billingAddress: addressSchema.optional(),
    notes: z.string().optional(),
    studentName: z.string().trim().min(1, 'Öğrenci adı gereklidir')
})

export async function GET(request: NextRequest) {
    try {
        // Authorization kontrolü
        const authHeader = request.headers.get('authorization')
        const user = requireAuth(authHeader)

        // Kullanıcıya ait siparişleri getir (guestCustomer* seçilmez; migration yoksa 500 önlenir)
        const orders = await prisma.order.findMany({
            where: { userId: user.userId },
            select: {
                id: true,
                orderNumber: true,
                userId: true,
                status: true,
                totalAmount: true,
                shippingFee: true,
                taxAmount: true,
                discountAmount: true,
                finalAmount: true,
                paymentMethod: true,
                paymentStatus: true,
                shippingAddressId: true,
                billingAddressId: true,
                notes: true,
                createdAt: true,
                updatedAt: true,
                user: {
                    select: { name: true, email: true }
                },
                items: {
                    include: {
                        product: {
                            select: { id: true, name: true, images: true },
                            include: {
                                category: {
                                    select: { id: true, name: true }
                                }
                            }
                        }
                    }
                },
                shippingAddress: true,
                billingAddress: true
            },
            orderBy: { createdAt: 'desc' }
        })

        return NextResponse.json(orders)
    } catch (error) {
        return handleApiError(error)
    }
}

export async function POST(request: NextRequest) {
    if (!SHOPPING_ENABLED) {
        return NextResponse.json({ error: SHOPPING_CLOSED_MESSAGE }, { status: 403 })
    }

    try {
        const authHeader = request.headers.get('authorization')

        // Try to authenticate; if fails, continue as guest
        let authenticatedUserId: string | null = null
        try {
            if (authHeader) {
                const user = requireAuth(authHeader)
                authenticatedUserId = user.userId
            }
        } catch {
            authenticatedUserId = null
        }

        let userId: string | null = authenticatedUserId

        const body = await request.json()

        // Extend schema at runtime for guest email
        const guestOrderSchema = createOrderSchema.extend({
            customerEmail: z.string().email('Geçerli bir e-posta giriniz').optional(),
            customerName: z.string().optional(),
            customerPhone: z.string().optional()
        })

        const { items, shippingAddress, billingAddress, notes, studentName, customerEmail, customerName, customerPhone } = validateRequest(guestOrderSchema, body)

        // If no auth user, require customerEmail for guest checkout
        if (!userId) {
            if (!customerEmail) {
                throw new ValidationError('Misafir sipariş için e-posta gereklidir')
            }
            // Upsert guest user by email
            const nameParts = (customerName || `${shippingAddress.firstName} ${shippingAddress.lastName}`).trim()
            const displayName = nameParts || 'Müşteri'

            // Aynı e-posta farklı kişiler için kullanılsa bile User kaydını güncelleme;
            // sipariş bazlı müşteri bilgisi guestCustomerEmail/guestCustomerName ile saklanır.
            const upserted = await prisma.user.upsert({
                where: { email: customerEmail.toLowerCase() },
                update: {},
                create: {
                    email: customerEmail.toLowerCase(),
                    password: 'guest',
                    name: displayName,
                    phone: customerPhone || shippingAddress.phone,
                    role: 'CUSTOMER'
                }
            })
            userId = upserted.id
        }

        // billingAddress undefined ise shippingAddress'i kullan
        const finalBillingAddress = billingAddress || shippingAddress

        // Kullanıcıyı veritabanından al
        const dbUser = await prisma.user.findUnique({ where: { id: userId! } })
        if (!dbUser) {
            throw new NotFoundError('Kullanıcı bulunamadı')
        }

        // Miktar kontrolü
        for (const item of items) {
            if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
                throw new ValidationError('Geçersiz adet')
            }
        }

        // Toplam tutarı hesapla
        let subtotal = 0
        const pricedItems: { productId: string; variationId: string | null; quantity: number; unitPrice: number }[] = []
        for (const item of items) {
            if (item.variationId) {
                const variation = await prisma.productVariation.findUnique({
                    where: { id: item.variationId },
                    select: { price: true, stock: true, product: { select: { isActive: true } } }
                })
                if (!variation) throw new NotFoundError(`Varyasyon bulunamadı: ${item.variationId}`)
                if (!variation.product.isActive) throw new ValidationError('Ürün aktif değil')
                if (variation.stock !== -1 && variation.stock < item.quantity) {
                    throw new ValidationError('Yetersiz stok (varyasyon)')
                }
                if (Number(variation.price) <= 0) throw new ValidationError('Ürün fiyatı tanımlı değil')
                subtotal += Number(variation.price) * item.quantity
                pricedItems.push({ productId: item.productId, variationId: item.variationId, quantity: item.quantity, unitPrice: Number(variation.price) })
            } else {
                const product = await prisma.product.findUnique({
                    where: { id: item.productId },
                    select: { price: true, stock: true, isActive: true }
                })
                if (!product) throw new NotFoundError(`Ürün bulunamadı: ${item.productId}`)
                if (!product.isActive) throw new ValidationError('Ürün aktif değil')
                if (product.stock !== -1 && product.stock < item.quantity) {
                    throw new ValidationError('Yetersiz stok')
                }
                if (Number(product.price) <= 0) throw new ValidationError('Ürün fiyatı tanımlı değil')
                subtotal += Number(product.price) * item.quantity
                pricedItems.push({ productId: item.productId, variationId: null, quantity: item.quantity, unitPrice: Number(product.price) })
            }
        }

        // Kargo ayarlarını Settings tablosundan oku
        let shippingFee = 0
        try {
            const [shippingCostSetting, freeThresholdSetting] = await Promise.all([
                prisma.settings.findUnique({ where: { key: 'shipping.defaultShippingCost' } }),
                prisma.settings.findUnique({ where: { key: 'shipping.freeShippingThreshold' } })
            ])

            const defaultShippingCost = shippingCostSetting ? parseFloat(shippingCostSetting.value) : 0
            const freeShippingThreshold = freeThresholdSetting ? parseFloat(freeThresholdSetting.value) : 500

            // Eğer eşik 0 veya NaN ise her zaman defaultShippingCost kullan
            if (!isFinite(freeShippingThreshold) || freeShippingThreshold <= 0) {
                shippingFee = defaultShippingCost
            } else {
                shippingFee = subtotal >= freeShippingThreshold ? 0 : defaultShippingCost
            }
        } catch (e) {
            // Herhangi bir ayar okunamazsa eski davranışa geri dön
            console.error('Shipping settings read error, falling back to defaults:', e)
            shippingFee = 0
        }

        const taxAmount = 0
        const discountAmount = 0
        const finalAmount = subtotal + shippingFee - discountAmount

        // Adresleri kontrol et veya oluştur
        const findOrCreateAddress = async (addressData: any) => {
            const existingAddress = await prisma.address.findFirst({
                where: {
                    userId: dbUser.id,
                    title: addressData.title,
                    firstName: addressData.firstName,
                    lastName: addressData.lastName,
                    phone: addressData.phone,
                    city: addressData.city,
                    district: addressData.district,
                    fullAddress: addressData.fullAddress
                }
            })

            if (existingAddress) {
                return existingAddress
            }
            return await prisma.address.create({
                data: {
                    userId: dbUser.id,
                    title: addressData.title,
                    firstName: addressData.firstName,
                    lastName: addressData.lastName,
                    phone: addressData.phone,
                    country: 'Türkiye',
                    city: addressData.city,
                    district: addressData.district,
                    fullAddress: addressData.fullAddress
                }
            })
        }

        const shippingAddressRecord = await findOrCreateAddress(shippingAddress)
        const billingAddressRecord = await findOrCreateAddress(finalBillingAddress)

        const isGuestOrder = !authenticatedUserId && !!customerEmail
        const guestData = isGuestOrder ? {
            guestCustomerEmail: customerEmail,
            guestCustomerName: (customerName || `${shippingAddress.firstName} ${shippingAddress.lastName}`).trim()
        } : {}
        const baseData = {
            userId: dbUser.id,
            orderNumber: `ORD-${Date.now()}${Math.floor(Math.random() * 90 + 10)}`,
            status: 'PENDING' as const,
            paymentStatus: 'PENDING' as const,
            totalAmount: subtotal,
            shippingFee: shippingFee,
            taxAmount: taxAmount,
            discountAmount: discountAmount,
            finalAmount: finalAmount,
            shippingAddressId: shippingAddressRecord.id,
            billingAddressId: billingAddressRecord.id,
            paymentMethod: 'CREDIT_CARD' as const,
            notes: notes || '',
            studentName: studentName.trim()
        }
        // Dönüşte select kullan: guestCustomer* kolonları DB'de yoksa SELECT 500 verir
        const orderSelect = {
            id: true,
            orderNumber: true,
            userId: true,
            status: true,
            totalAmount: true,
            shippingFee: true,
            taxAmount: true,
            discountAmount: true,
            finalAmount: true,
            paymentMethod: true,
            paymentStatus: true,
            shippingAddressId: true,
            billingAddressId: true,
            notes: true,
            studentName: true,
            createdAt: true,
            updatedAt: true,
            user: true,
            items: { include: { product: true } }
        } as const
        const itemsCreate = pricedItems.map(it => ({
            productId: it.productId,
            variationId: it.variationId,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            totalPrice: it.unitPrice * it.quantity
        }))
        const signature = (list: { productId: string; variationId: string | null; quantity: number }[]) =>
            list.map(i => `${i.productId}:${i.variationId || ''}:${i.quantity}`).sort().join('|')

        // Kart reddedilip tekrar denendiğinde yeni sipariş açmak yerine aynı ödenmemiş siparişi kullan.
        // Böylece admin panelinde aynı öğrenci için onlarca "bekliyor" kaydı oluşmaz.
        const recentUnpaid = await prisma.order.findMany({
            where: {
                userId: dbUser.id,
                paymentStatus: { in: ['PENDING', 'FAILED'] },
                status: 'PENDING',
                createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
            },
            select: { id: true, studentName: true, items: { select: { productId: true, variationId: true, quantity: true } } },
            orderBy: { createdAt: 'desc' },
            take: 10
        })
        const normalizedStudent = studentName.trim().toLocaleLowerCase('tr-TR')
        const reusable = recentUnpaid.find(o =>
            (o.studentName || '').trim().toLocaleLowerCase('tr-TR') === normalizedStudent &&
            signature(o.items) === signature(pricedItems)
        )
        if (reusable) {
            const { orderNumber: _keep, ...updatable } = baseData
            const reused = await prisma.$transaction(async (tx) => {
                await tx.orderItem.deleteMany({ where: { orderId: reusable.id } })
                return tx.order.update({
                    where: { id: reusable.id },
                    data: { ...updatable, items: { create: itemsCreate } },
                    select: orderSelect
                })
            })
            return NextResponse.json(reused, { status: 200 })
        }

        let order: { id: string; orderNumber: string; user: unknown; items: unknown; [key: string]: unknown }
        try {
            order = await prisma.order.create({
                data: { ...baseData, ...guestData, items: { create: itemsCreate } },
                select: orderSelect
            })
        } catch (createError: unknown) {
            const msg = String(createError instanceof Error ? createError.message : '')
            if (Object.keys(guestData).length > 0 && (msg.includes('column') || msg.includes('guestCustomer') || msg.includes('does not exist'))) {
                order = await prisma.order.create({
                    data: { ...baseData, items: { create: itemsCreate } },
                    select: orderSelect
                })
            } else {
                throw createError
            }
        }

        // E-posta bildirimleri gönder (asenkron)
        try {
            await emailService.sendOrderConfirmation(order, dbUser.email)
            await emailService.sendOrderNotificationToAdmin(order)
        } catch { }

        return NextResponse.json(order, { status: 201 })
    } catch (error) {
        return handleApiError(error)
    }
} 