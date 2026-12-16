'use client'

import type { PaymentViewState } from '@/lib/payment-view'
import { Badge, type Tone } from './ui'

export interface StateMeta {
    label: string
    tone: Tone
    /** Admin ne yapmalı (sade dille) */
    action?: string
}

export const STATE_META: Record<PaymentViewState, StateMeta> = {
    PAID: { label: 'Ödendi', tone: 'green' },
    PAID_DUPLICATE: {
        label: 'Mükerrer ödeme',
        tone: 'violet',
        action: 'Aynı öğrenci için kısa süre içinde iki ödeme alınmış. Gerçekten fazlaysa Ziraat Sanal POS panelinden iade edin.'
    },
    PAID_IN_OTHER_ORDER: {
        label: 'Başka siparişte ödendi',
        tone: 'gray',
        action: 'İşlem gerekmez. Veli ödemeyi sonraki denemesinde tamamladı.'
    },
    NEEDS_REVIEW: {
        label: 'Kontrol gerekli',
        tone: 'amber',
        action: 'Ziraat Sanal POS panelinden bu siparişi kontrol edin. Ödeme alındıysa "Ödendi olarak işaretle"yi kullanın.'
    },
    DECLINED: {
        label: 'Banka reddetti',
        tone: 'red',
        action: 'Veliyle iletişime geçin. Farklı bir kartla veya tek çekimle tekrar deneyebilir.'
    },
    ABANDONED: {
        label: 'Ödeme yapılmadı',
        tone: 'amber',
        action: 'Veli ödeme adımını tamamlamadı. Gerekirse hatırlatın.'
    },
    AWAITING: { label: 'Ödeme bekleniyor', tone: 'blue', action: 'Veli şu anda ödeme yapıyor olabilir.' },
    CANCELLED: { label: 'İptal', tone: 'gray' }
}

export function PaymentStateBadge({ state, label }: { state: PaymentViewState; label?: string }) {
    const meta = STATE_META[state] || STATE_META.AWAITING
    return <Badge tone={meta.tone}>{label || meta.label}</Badge>
}

export type OrderFilter = 'active' | 'paid' | 'unpaid' | 'review' | 'archive'

export function matchesFilter(state: PaymentViewState, filter: OrderFilter) {
    switch (filter) {
        case 'paid': return state === 'PAID' || state === 'PAID_DUPLICATE'
        case 'unpaid': return state === 'DECLINED' || state === 'ABANDONED' || state === 'AWAITING'
        case 'review': return state === 'NEEDS_REVIEW' || state === 'PAID_DUPLICATE'
        case 'archive': return state === 'PAID_IN_OTHER_ORDER' || state === 'CANCELLED'
        default: return state !== 'PAID_IN_OTHER_ORDER' && state !== 'CANCELLED'
    }
}

export const ORDER_STATUS_LABEL: Record<string, string> = {
    PENDING: 'Beklemede',
    CONFIRMED: 'Onaylandı',
    PROCESSING: 'Hazırlanıyor',
    SHIPPED: 'Kargoda',
    DELIVERED: 'Teslim edildi',
    CANCELLED: 'İptal edildi',
    REFUNDED: 'İade edildi'
}

/** Banka hata mesajlarını veliye/admin'e anlaşılır hale getirir */
export function friendlyReason(reason?: string) {
    if (!reason) return undefined
    const r = reason.toLocaleLowerCase('tr-TR')
    if (r.includes('taksit')) return 'Kart bu taksit seçeneğini desteklemiyor'
    if (r.includes('yetersiz') || r.includes('insufficient') || r.includes('limit')) return 'Kart limiti yetersiz'
    if (r.includes('e-ticaret') || r.includes('internet')) return 'Kart internet alışverişine kapalı'
    if (r.includes('3d') || r.includes('doğrulama') || r.includes('authentication') || r.includes('mdstatus')) return '3D Secure doğrulaması tamamlanmadı'
    if (r.includes('terminale açık olmayan')) return 'Bu işlem türü sanal POS\'ta kapalı'
    if (r.includes('tamamlanmadı') || r.includes('dönmedi')) return 'Veli ödeme sayfasından ayrıldı'
    return reason
}
