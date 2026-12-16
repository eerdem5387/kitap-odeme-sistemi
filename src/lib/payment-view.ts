/**
 * Admin ekranları için siparişin "gerçek" ödeme durumunu hesaplar.
 *
 * Neden gerekli: veli kartı reddedilince tekrar denediğinde (eski sistemde) yeni sipariş oluşuyordu.
 * Bu yüzden listede aynı öğrenci için "Başarısız" ve "Ödendi" iki ayrı satır görünüyordu.
 * Burada her ödenmemiş sipariş için aynı öğrencinin başka bir siparişte ödenip ödenmediğine bakılır.
 */

export type PaymentViewState =
    | 'PAID'                 // Ödendi
    | 'PAID_DUPLICATE'       // Ödendi ama aynı öğrenci başka siparişte de ödenmiş (mükerrer, iade gerekebilir)
    | 'PAID_IN_OTHER_ORDER'  // Bu sipariş ödenmedi ama aynı öğrenci başka siparişte ödendi (sorun yok)
    | 'NEEDS_REVIEW'         // Banka para çekmiş görünüyor ama sipariş onaylanmadı (tutar uyuşmazlığı vb.)
    | 'DECLINED'             // Banka reddetti, sonra ödeme yapılmadı
    | 'ABANDONED'            // Veli banka sayfasına gitti/gitmedi ama ödemeyi tamamlamadı
    | 'AWAITING'             // Yeni oluşturuldu, ödeme bekleniyor
    | 'CANCELLED'            // İptal

export interface PaymentView {
    state: PaymentViewState
    label: string
    detail?: string
    relatedOrderNumbers?: string[]
}

interface OrderLike {
    id: string
    orderNumber: string
    userId: string
    status: string
    paymentStatus: string
    createdAt: Date | string
    items: { productId: string; variationId: string | null }[]
    payments?: { status: string; gatewayResponse: string | null; createdAt: Date | string }[]
    /** Öğrenci adı siparişte ayrıca tutuluyorsa (kitap sitesi) */
    studentName?: string | null
    /** Başka kaynaktan (ör. hata kayıtları) gelen başarısızlık sebebi */
    failureReason?: string | null
}

const ABANDON_AFTER_MS = 30 * 60 * 1000
// Öğrencisiz (basit) ürünler aynı veli tarafından meşru olarak tekrar alınabilir (ör. yemek, kitap).
// Bu yüzden onlarda "başka siparişte ödendi" eşleşmesi sadece kısa süre içindeki sonraki ödemeye bakar
// ve mükerrer ödeme uyarısı verilmez.
const SIMPLE_RETRY_WINDOW_MS = 3 * 24 * 60 * 60 * 1000
// Aynı öğrenci için düzenli (ör. aylık) ödeme alınır. Bu yüzden iki ödeme ancak bu kadar yakınsa mükerrer sayılır.
const DUPLICATE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export function normalizeName(name: string) {
    return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR')
}

/**
 * Kalemin "kimin için" ödendiğini belirten anahtar.
 * strong=true: öğrenci belli (varyasyon ya da öğrenci adı) — veli farklı e-postayla ödese bile eşleşir.
 * strong=false: sadece veli + ürün biliniyor — sadece kısa süre içindeki tekrar denemeler eşleştirilir.
 */
export function itemKey(
    order: { userId: string; studentName?: string | null },
    item: { productId: string; variationId: string | null }
): { key: string; strong: boolean } {
    if (item.variationId) return { key: `v:${item.variationId}`, strong: true }
    if (order.studentName && order.studentName.trim()) {
        return { key: `s:${normalizeName(order.studentName)}:${item.productId}`, strong: true }
    }
    return { key: `p:${order.userId}:${item.productId}`, strong: false }
}

function weakKey(order: { userId: string }, item: { productId: string }) {
    return `p:${order.userId}:${item.productId}`
}

export function paymentErrorText(gatewayResponse: string | null): string | undefined {
    if (!gatewayResponse) return undefined
    try {
        const g = JSON.parse(gatewayResponse)
        const msg = g.error || g.ErrMsg || g.rawError
        return typeof msg === 'string' && msg.trim() ? msg.trim() : undefined
    } catch {
        return undefined
    }
}

export function computePaymentViews<T extends OrderLike>(orders: T[]): Map<string, PaymentView> {
    // Hangi öğrenci/ürün hangi ödenmiş siparişlerde var
    const paidBy = new Map<string, { orderNumber: string; at: number }[]>()
    for (const o of orders) {
        if (o.paymentStatus !== 'COMPLETED') continue
        for (const it of o.items) {
            const keys = [itemKey(o, it).key]
            if (!it.variationId) keys.push(weakKey(o, it)) // öğrenci adı farklı yazılmış olabilir
            for (const k of new Set(keys)) {
                const list = paidBy.get(k) || []
                if (!list.some(x => x.orderNumber === o.orderNumber)) list.push({ orderNumber: o.orderNumber, at: new Date(o.createdAt).getTime() })
                paidBy.set(k, list)
            }
        }
    }

    // Ödenmemiş bir siparişteki kalem için onu karşılayan ödenmiş siparişler
    const coveringPaid = (o: OrderLike, it: { productId: string; variationId: string | null }) => {
        const { key, strong } = itemKey(o, it)
        const created = new Date(o.createdAt).getTime()
        // Başarısız denemeden sonraki kısa süre içinde yapılan ödeme onu karşılar (eski dönem ödemeleri karşılamaz)
        const inWindow = (x: { at: number }) => x.at >= created && x.at - created <= SIMPLE_RETRY_WINDOW_MS
        const strongMatches = strong ? (paidBy.get(key) || []).filter(inWindow).map(x => x.orderNumber) : []
        if (strongMatches.length || it.variationId) return strongMatches
        // Aynı veli aynı ürünü kısa süre içinde ödediyse bu deneme de karşılanmış sayılır
        return (paidBy.get(weakKey(o, it)) || [])
            .filter(x => x.at >= created && x.at - created <= SIMPLE_RETRY_WINDOW_MS)
            .map(x => x.orderNumber)
    }

    const views = new Map<string, PaymentView>()
    const now = Date.now()

    for (const o of orders) {
        const payments = o.payments || []

        if (o.paymentStatus === 'COMPLETED') {
            if (o.status === 'CANCELLED') {
                views.set(o.id, {
                    state: 'CANCELLED',
                    label: 'İptal (ödenmişti)',
                    detail: 'Ödemesi alınmış sipariş iptal edilmiş. İadenin yapıldığından emin olun.'
                })
                continue
            }
            const others = new Set<string>()
            for (const it of o.items) {
                const { key, strong } = itemKey(o, it)
                if (!strong) continue // mükerrer kontrolü sadece öğrencisi belli kalemlerde
                const at = new Date(o.createdAt).getTime()
                for (const x of paidBy.get(key) || []) {
                    if (x.orderNumber !== o.orderNumber && Math.abs(x.at - at) <= DUPLICATE_WINDOW_MS) others.add(x.orderNumber)
                }
            }
            if (others.size > 0) {
                views.set(o.id, {
                    state: 'PAID_DUPLICATE',
                    label: 'Mükerrer ödeme',
                    detail: 'Aynı öğrenci için bir hafta içinde başka bir ödeme daha alınmış. Kontrol edip gerekirse iade edin.',
                    relatedOrderNumbers: Array.from(others)
                })
            } else {
                views.set(o.id, { state: 'PAID', label: 'Ödendi' })
            }
            continue
        }

        // Para çekilmiş ama sipariş onaylanmamış
        if (payments.some(p => p.status === 'COMPLETED')) {
            views.set(o.id, {
                state: 'NEEDS_REVIEW',
                label: 'Kontrol gerekli',
                detail: 'Bankadan ödeme alınmış görünüyor ama sipariş onaylanmadı (ör. tutar uyuşmazlığı). Sipariş notlarına bakın.'
            })
            continue
        }
        const unverifiedApproved = payments.find(p => {
            try {
                const g = JSON.parse(p.gatewayResponse || '{}')
                return g.unverified && String(g.Response || '').toLowerCase() === 'approved'
            } catch { return false }
        })
        if (unverifiedApproved) {
            views.set(o.id, {
                state: 'NEEDS_REVIEW',
                label: 'Kontrol gerekli',
                detail: 'Banka onay bildirmiş ama cevap doğrulanamadı. Ziraat Sanal POS panelinden kontrol edin.'
            })
            continue
        }

        // Aynı öğrenci başka siparişte ödendiyse bu sipariş artık önemsiz
        const paidElsewhere = new Set<string>()
        let allPaid = o.items.length > 0
        for (const it of o.items) {
            const list = coveringPaid(o, it)
            if (list.length) list.forEach(n => paidElsewhere.add(n))
            else allPaid = false
        }
        if (allPaid) {
            views.set(o.id, {
                state: 'PAID_IN_OTHER_ORDER',
                label: 'Başka siparişte ödendi',
                detail: 'Bu deneme başarısız oldu ama ödeme daha sonra başka bir siparişle alındı. İşlem gerekmez.',
                relatedOrderNumbers: Array.from(paidElsewhere)
            })
            continue
        }

        if (o.status === 'CANCELLED') {
            views.set(o.id, { state: 'CANCELLED', label: 'İptal' })
            continue
        }

        const lastFailed = [...payments]
            .filter(p => p.status === 'FAILED')
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
        if (lastFailed || o.paymentStatus === 'FAILED') {
            views.set(o.id, {
                state: 'DECLINED',
                label: 'Banka reddetti',
                detail: paymentErrorText(lastFailed?.gatewayResponse ?? null) || o.failureReason || 'Ödeme banka tarafından reddedildi'
            })
            continue
        }

        const age = now - new Date(o.createdAt).getTime()
        if (age > ABANDON_AFTER_MS) {
            views.set(o.id, {
                state: 'ABANDONED',
                label: 'Ödeme yapılmadı',
                detail: 'Veli ödeme adımını tamamlamadı (banka sayfasından işlem gelmedi).'
            })
        } else {
            views.set(o.id, { state: 'AWAITING', label: 'Ödeme bekleniyor' })
        }
    }

    return views
}
