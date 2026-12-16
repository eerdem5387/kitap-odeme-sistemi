import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { z } from 'zod'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { verifyToken } from '@/lib/auth'

const updateSettingsSchema = z.object({
    settings: z.array(z.object({
        key: z.string(),
        value: z.string(),
        type: z.string().optional(),
        category: z.string().optional()
    }))
})

// Ziyaretçilere açık olan kategoriler. Diğerleri (payment, email, security) sadece admin içindir.
const PUBLIC_CATEGORIES = new Set(['general', 'shipping'])

// Bu ayarların değeri hiçbir zaman API'den dışarı verilmez (admin'e bile).
// Admin panelinde boş gösterilir; boş gönderilirse mevcut değer korunur.
const SECRET_KEYS = new Set([
    'payment.ziraatStoreKey',
    'payment.ziraatProvPassword',
    'payment.stripeSecretKey',
    'payment.paypalSecret',
    'email.smtpPassword'
])

const ALLOWED_CATEGORIES = new Set(['general', 'email', 'payment', 'shipping', 'security'])

function isAdminRequest(request: NextRequest): boolean {
    const header = request.headers.get('authorization')
    if (!header?.startsWith('Bearer ')) return false
    const payload = verifyToken(header.substring(7))
    return payload?.role === 'ADMIN'
}

export async function GET(request: NextRequest) {
    try {
        const { searchParams } = new URL(request.url)
        const category = searchParams.get('category')
        const isAdmin = isAdminRequest(request)

        if (category && !isAdmin && !PUBLIC_CATEGORIES.has(category)) {
            return NextResponse.json({ error: 'Yetkisiz' }, { status: 403 })
        }

        const where = category
            ? { category }
            : isAdmin ? {} : { category: { in: Array.from(PUBLIC_CATEGORIES) } }

        const settings = await prisma.settings.findMany({
            where,
            orderBy: { category: 'asc' }
        }).catch(() => [])

        const secretsSet: string[] = []

        // Ayarları kategorilere göre grupla
        const groupedSettings = settings.reduce((acc, setting) => {
            if (!acc[setting.category]) {
                acc[setting.category] = {}
            }

            // Key'den kategori ve alan adını çıkar (örn: "general.siteName" -> "siteName")
            const keyParts = setting.key.split('.')
            const fieldName = keyParts.length > 1 ? keyParts[1] : setting.key

            if (SECRET_KEYS.has(setting.key)) {
                if (setting.value) secretsSet.push(setting.key)
                acc[setting.category][fieldName] = ''
                return acc
            }

            // Değeri tipine göre dönüştür
            let parsedValue: any = setting.value
            if (setting.type === 'number') {
                parsedValue = parseFloat(setting.value)
            } else if (setting.type === 'boolean') {
                parsedValue = setting.value === 'true'
            } else if (setting.type === 'json') {
                try {
                    parsedValue = JSON.parse(setting.value)
                } catch {
                    parsedValue = setting.value
                }
            }

            acc[setting.category][fieldName] = parsedValue
            return acc
        }, {} as Record<string, any>)

        if (isAdmin) {
            const res = NextResponse.json({ ...groupedSettings, _secretsSet: secretsSet })
            res.headers.set('Cache-Control', 'private, no-store')
            return res
        }

        const res = NextResponse.json(groupedSettings)
        // Sadece herkese açık ayarlar önbelleğe alınır
        res.headers.set('Cache-Control', 's-maxage=300, stale-while-revalidate=86400')
        res.headers.set('Vary', 'Authorization')
        return res
    } catch (error) {
        return NextResponse.json({ error: 'Ayarlar getirilirken bir hata oluştu' }, { status: 500 })
    }
}

export async function PUT(request: NextRequest) {
    try {
        requireAdmin(request.headers.get('authorization'))

        const body = await request.json()
        const { settings } = updateSettingsSchema.parse(body)

        const toSave = settings.filter(s => {
            const category = s.category || s.key.split('.')[0]
            if (!ALLOWED_CATEGORIES.has(category)) return false
            // Gizli alan boş gönderildiyse "değiştirme" demektir
            if (SECRET_KEYS.has(s.key) && s.value === '') return false
            return true
        })

        const results = await Promise.all(
            toSave.map(async (setting) => {
                return await prisma.settings.upsert({
                    where: { key: setting.key },
                    update: {
                        value: setting.value,
                        type: setting.type || 'string',
                        category: setting.category || 'general'
                    },
                    create: {
                        key: setting.key,
                        value: setting.value,
                        type: setting.type || 'string',
                        category: setting.category || 'general'
                    }
                })
            })
        )

        return NextResponse.json({
            message: 'Ayarlar başarıyla güncellendi',
            updatedCount: results.length
        })
    } catch (error) {
        if (error instanceof z.ZodError) {
            return NextResponse.json({ error: 'Geçersiz veri formatı', details: (error as any).issues }, { status: 400 })
        }
        return handleApiError(error)
    }
}
