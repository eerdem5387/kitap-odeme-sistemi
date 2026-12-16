import { prisma } from './prisma'
import { ValidationError, NotFoundError } from './error-handler'

/**
 * Ürün güncelleme (admin). Her iki sitede aynı dosya kullanılır.
 *
 * - Sadece değişen varyasyonlar güncellenir (300 öğrencili üründe bile hızlı kaydeder).
 * - Ödemesi alınmış bir varyasyon (öğrenci) asla silinmez; aksi halde ödeme geçmişi öğrenciden kopar.
 */

export interface VariationInput {
    id?: string
    sku?: string | null
    price: number | string
    stock: number | string
    attributes?: { name: string; value: string }[]
}

export interface ProductInput {
    name: string
    description?: string
    price?: number | string
    comparePrice?: number | string | null
    stock?: number | string
    sku?: string | null
    categoryId: string
    productType?: 'SIMPLE' | 'VARIABLE'
    isActive?: boolean
    isFeatured?: boolean
    images?: string[]
    variations?: VariationInput[]
}

const num = (v: unknown, fallback = 0) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'))
    return Number.isFinite(n) ? n : fallback
}
const int = (v: unknown, fallback = 0) => {
    const n = typeof v === 'number' ? Math.trunc(v) : parseInt(String(v ?? ''), 10)
    return Number.isFinite(n) ? n : fallback
}

/** Ödemesi alınmış (COMPLETED siparişte geçen) varyasyon id'leri */
export async function paidVariationIds(productId: string): Promise<Set<string>> {
    const rows = await prisma.orderItem.findMany({
        where: { productId, variationId: { not: null }, order: { paymentStatus: 'COMPLETED' } },
        select: { variationId: true },
        distinct: ['variationId']
    })
    return new Set(rows.map(r => r.variationId as string))
}

async function autoSku(categoryId: string, name: string) {
    const category = await prisma.category.findUnique({ where: { id: categoryId }, select: { name: true } })
    const prefix = category?.name?.toUpperCase().replace(/[^A-Z]/g, '') || 'GENEL'
    return `${prefix}-${name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20)}-${Date.now().toString().slice(-6)}`
}

export async function updateProduct(productId: string, body: ProductInput) {
    if (!body.name?.trim()) throw new ValidationError('Ürün adı gerekli')
    if (!body.categoryId) throw new ValidationError('Kategori seçin')

    const existing = await prisma.product.findUnique({
        where: { id: productId },
        include: {
            variations: {
                include: { attributes: { include: { attributeValue: { include: { attribute: true } } } } }
            }
        }
    })
    if (!existing) throw new NotFoundError('Ürün bulunamadı')

    const productType = body.productType || existing.productType
    const incoming = productType === 'VARIABLE' ? (body.variations || []) : []
    if (productType === 'VARIABLE' && incoming.length === 0) {
        throw new ValidationError('Seçenekli ürün için en az bir seçenek ekleyin')
    }
    for (const v of incoming) {
        if (num(v.price, -1) < 0) throw new ValidationError('Seçenek fiyatları geçerli olmalı')
        if (int(v.stock, -2) < -1) throw new ValidationError('Stok -1 (sınırsız) veya 0 ve üzeri olmalı')
    }

    const paid = existing.variations.length ? await paidVariationIds(productId) : new Set<string>()
    const existingById = new Map(existing.variations.map(v => [v.id, v]))
    const keepIds = new Set(incoming.map(v => v.id).filter((id): id is string => !!id && existingById.has(id)))
    const toDelete = existing.variations.filter(v => !keepIds.has(v.id))
    const protectedIds = toDelete.filter(v => paid.has(v.id)).map(v => v.id)
    if (productType === 'SIMPLE' && protectedIds.length > 0) {
        throw new ValidationError(`Bu üründe ödemesi alınmış ${protectedIds.length} seçenek var; basit ürüne çevrilemez.`)
    }

    const variablePrices = incoming.map(v => num(v.price))
    const price = productType === 'VARIABLE' ? (variablePrices.length ? Math.min(...variablePrices) : 0) : num(body.price)
    if (productType === 'SIMPLE' && price <= 0) throw new ValidationError('Fiyat girin')

    const sku = body.sku && String(body.sku).trim() ? String(body.sku).trim() : (existing.sku || await autoSku(body.categoryId, body.name))

    await prisma.product.update({
        where: { id: productId },
        data: {
            name: body.name.trim(),
            description: body.description ?? existing.description,
            price,
            comparePrice: body.comparePrice === undefined ? undefined : (body.comparePrice === null || body.comparePrice === '' ? null : num(body.comparePrice)),
            stock: productType === 'VARIABLE' ? existing.stock : int(body.stock, existing.stock),
            sku,
            categoryId: body.categoryId,
            productType,
            isActive: body.isActive ?? existing.isActive,
            isFeatured: body.isFeatured ?? existing.isFeatured,
            images: Array.isArray(body.images) ? body.images : existing.images
        }
    })

    // Özellik değerlerini önbellekle (ad + değer -> id)
    const valueCache = new Map<string, string>()
    const attributeCache = new Map<string, string>()
    const valueId = async (name: string, value: string) => {
        const key = `${name}\u0000${value}`
        const cached = valueCache.get(key)
        if (cached) return cached
        let attributeId = attributeCache.get(name)
        if (!attributeId) {
            const attr = await prisma.productAttribute.upsert({
                where: { name },
                update: {},
                create: { name, type: 'SELECT' }
            })
            attributeId = attr.id
            attributeCache.set(name, attributeId)
        }
        const found = await prisma.productAttributeValue.findFirst({ where: { attributeId, value }, select: { id: true } })
        const id = found?.id || (await prisma.productAttributeValue.create({ data: { attributeId, value }, select: { id: true } })).id
        valueCache.set(key, id)
        return id
    }
    const attrSignature = (list: { name: string; value: string }[]) =>
        list.map(a => `${a.name}=${a.value}`).sort().join('|')

    let created = 0
    let updated = 0
    for (const v of incoming) {
        const attrs = (v.attributes || [])
            .map(a => ({ name: String(a.name || '').trim(), value: String(a.value || '').trim() }))
            .filter(a => a.name && a.value)
        const data = { sku: v.sku && String(v.sku).trim() ? String(v.sku).trim() : null, price: num(v.price), stock: int(v.stock, 0) }
        const current = v.id ? existingById.get(v.id) : undefined

        if (!current) {
            const ids = await Promise.all(attrs.map(a => valueId(a.name, a.value)))
            await prisma.productVariation.create({
                data: {
                    productId,
                    ...data,
                    attributes: { create: ids.map(attributeValueId => ({ attributeValueId })) }
                }
            })
            created++
            continue
        }

        const currentAttrs = current.attributes.map(a => ({ name: a.attributeValue.attribute.name, value: a.attributeValue.value }))
        const attrsChanged = attrSignature(currentAttrs) !== attrSignature(attrs)
        const fieldsChanged =
            Number(current.price) !== data.price || current.stock !== data.stock || (current.sku || null) !== data.sku
        if (!attrsChanged && !fieldsChanged) continue

        if (fieldsChanged) {
            await prisma.productVariation.update({ where: { id: current.id }, data })
        }
        if (attrsChanged) {
            const ids = await Promise.all(attrs.map(a => valueId(a.name, a.value)))
            await prisma.$transaction([
                prisma.productVariationAttribute.deleteMany({ where: { variationId: current.id } }),
                prisma.productVariationAttribute.createMany({
                    data: ids.map(attributeValueId => ({ variationId: current.id, attributeValueId }))
                })
            ])
        }
        updated++
    }

    const deletable = toDelete.filter(v => !paid.has(v.id)).map(v => v.id)
    if (deletable.length) {
        await prisma.productVariation.deleteMany({ where: { id: { in: deletable } } })
    }

    return {
        created,
        updated,
        deleted: deletable.length,
        // Ödemesi alındığı için silinmeyen seçenekler
        protectedCount: productType === 'VARIABLE' ? protectedIds.length : 0
    }
}
