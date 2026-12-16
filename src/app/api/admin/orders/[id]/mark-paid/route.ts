import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { markOrderPaid } from '@/lib/order-payment'

export const dynamic = 'force-dynamic'

/**
 * Admin, ödemeyi Ziraat Sanal POS panelinde gördükten sonra siparişi elle "Ödendi" yapar.
 * Body: { note?: string, authCode?: string }
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const admin = requireAdmin(request.headers.get('authorization'))
        const { id } = await params
        const body = await request.json().catch(() => ({}))
        const order = await prisma.order.findUnique({ where: { id }, select: { id: true, finalAmount: true, paymentStatus: true } })
        if (!order) return NextResponse.json({ error: 'Sipariş bulunamadı' }, { status: 404 })
        if (order.paymentStatus === 'COMPLETED') return NextResponse.json({ status: 'ALREADY_PAID' })

        const authCode = typeof body.authCode === 'string' ? body.authCode.trim().slice(0, 40) : ''
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : ''
        const result = await markOrderPaid({
            orderId: order.id,
            amount: Number(order.finalAmount),
            transactionId: `MANUAL-${order.id.slice(-8)}-${Date.now()}`,
            gatewayResponse: { source: 'admin_mark_paid', by: admin.email, authCode: authCode || undefined, note: note || undefined },
            source: 'Admin onayı'
        })
        if (result.status === 'PAID') {
            await prisma.order.update({
                where: { id: order.id },
                data: {
                    notes: {
                        set: [
                            (await prisma.order.findUnique({ where: { id: order.id }, select: { notes: true } }))?.notes,
                            `[SİSTEM] Ödeme admin tarafından onaylandı (${admin.email})${authCode ? `, onay kodu ${authCode}` : ''}${note ? `: ${note}` : ''}`
                        ].filter(Boolean).join('\n')
                    }
                }
            })
        }
        return NextResponse.json({ status: result.status })
    } catch (error) {
        return handleApiError(error)
    }
}
