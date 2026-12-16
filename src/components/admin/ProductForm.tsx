'use client'

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
    ArrowLeft, ImagePlus, X, Loader2, Plus, Trash2, ClipboardPaste, Lock, Search, ArrowDownAZ, ExternalLink, ChevronDown, Star
} from 'lucide-react'
import {
    Card, SectionTitle, Button, Field, Input, MoneyInput, Toggle, Badge, Segmented, inputClass,
    adminFetch, formatTRY, normalize, toast, useConfirm, cx
} from './ui'

/* ------------------------------------------------------------------ */
/* Tipler                                                              */
/* ------------------------------------------------------------------ */

interface Category { id: string; name: string }

export interface VariationRow {
    key: string            // React anahtarı
    id?: string            // Kayıtlı seçeneğin id'si
    value: string          // Seçenek adı (ör. öğrenci adı)
    extra: { name: string; value: string }[] // Varsa diğer özellikler (korunur)
    price: string
    stock: string
    sku?: string | null
}

interface FormState {
    name: string
    description: string
    categoryId: string
    images: string[]
    productType: 'SIMPLE' | 'VARIABLE'
    price: string
    comparePrice: string
    stock: string
    unlimitedStock: boolean
    sku: string
    isActive: boolean
    isFeatured: boolean
    optionName: string
    variations: VariationRow[]
}

const EMPTY: FormState = {
    name: '', description: '', categoryId: '', images: [], productType: 'SIMPLE',
    price: '', comparePrice: '', stock: '', unlimitedStock: true, sku: '',
    isActive: true, isFeatured: false, optionName: 'Öğrenciler', variations: []
}

let keySeq = 0
const newKey = () => `tmp-${Date.now().toString(36)}-${keySeq++}`
const parseMoney = (s: string) => {
    const t = String(s ?? '').trim()
    if (!t) return NaN
    // "25.998,50" veya "25998.50" veya "25998,5"
    const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
    return parseFloat(normalized)
}
// Türkçe yazım: 8668,8 (binlik ayırıcı yok ki düzenlemesi kolay olsun)
const moneyText = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100).replace('.', ',') : '')

/* ------------------------------------------------------------------ */
/* Ana form                                                            */
/* ------------------------------------------------------------------ */

export default function ProductForm({ productId }: { productId?: string }) {
    const router = useRouter()
    const isEdit = !!productId
    const [form, setForm] = useState<FormState>(EMPTY)
    const [initial, setInitial] = useState<string>(JSON.stringify(EMPTY))
    const [categories, setCategories] = useState<Category[]>([])
    const [paidIds, setPaidIds] = useState<Set<string>>(new Set())
    const [slug, setSlug] = useState<string | null>(null)
    const [loading, setLoading] = useState(isEdit)
    const [saving, setSaving] = useState(false)
    const [errors, setErrors] = useState<Record<string, string>>({})
    const [showAdvanced, setShowAdvanced] = useState(false)
    const { confirm, dialog } = useConfirm()

    const set = useCallback(<K extends keyof FormState>(k: K, v: FormState[K]) => setForm(f => ({ ...f, [k]: v })), [])

    useEffect(() => {
        fetch('/api/categories').then(r => r.json()).then(d => setCategories(Array.isArray(d) ? d : d.categories || [])).catch(() => { })
    }, [])

    const loadProduct = useCallback(async () => {
        if (!productId) return
            try {
                const [p, paid] = await Promise.all([
                    adminFetch<any>(`/api/products/${productId}`),
                    adminFetch<{ paidVariationIds: string[] }>(`/api/admin/products/${productId}/paid`).catch(() => ({ paidVariationIds: [] }))
                ])
                const vars: any[] = p.variations || []
                // En sık kullanılan özellik adı = seçenek adı
                const freq = new Map<string, number>()
                vars.forEach(v => v.attributes?.forEach((a: any) => freq.set(a.attributeValue.attribute.name, (freq.get(a.attributeValue.attribute.name) || 0) + 1)))
                const optionName = Array.from(freq.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Öğrenciler'
                const next: FormState = {
                    name: p.name || '',
                    description: p.description && p.description !== p.name ? p.description : '',
                    categoryId: p.categoryId || p.category?.id || '',
                    images: p.images || [],
                    productType: p.productType || 'SIMPLE',
                    price: moneyText(Number(p.price)),
                    comparePrice: p.comparePrice ? moneyText(Number(p.comparePrice)) : '',
                    stock: p.stock === -1 ? '' : String(p.stock ?? ''),
                    unlimitedStock: p.stock === -1,
                    sku: p.sku || '',
                    isActive: !!p.isActive,
                    isFeatured: !!p.isFeatured,
                    optionName,
                    variations: vars.map(v => {
                        const attrs = (v.attributes || []).map((a: any) => ({ name: a.attributeValue.attribute.name, value: a.attributeValue.value }))
                        const main = attrs.find((a: any) => a.name === optionName)
                        return {
                            key: v.id,
                            id: v.id,
                            value: main?.value || attrs.map((a: any) => a.value).join(' / '),
                            extra: attrs.filter((a: any) => a !== main),
                            price: moneyText(Number(v.price)),
                            stock: String(v.stock),
                            sku: v.sku
                        }
                    })
                }
                setForm(next)
                setInitial(JSON.stringify(next))
                setSlug(p.slug)
                setPaidIds(new Set(paid.paidVariationIds))
            } catch (e: any) {
                toast(e.message || 'Ürün yüklenemedi', 'error')
            } finally {
                setLoading(false)
            }
    }, [productId])

    useEffect(() => { loadProduct() }, [loadProduct])

    const dirty = useMemo(() => JSON.stringify(form) !== initial, [form, initial])

    useEffect(() => {
        const handler = (e: BeforeUnloadEvent) => { if (dirty && !saving) { e.preventDefault(); e.returnValue = '' } }
        window.addEventListener('beforeunload', handler)
        return () => window.removeEventListener('beforeunload', handler)
    }, [dirty, saving])

    const validate = () => {
        const e: Record<string, string> = {}
        if (!form.name.trim()) e.name = 'Ürün adını yazın'
        if (!form.categoryId) e.categoryId = 'Kategori seçin'
        if (form.productType === 'SIMPLE') {
            if (!(parseMoney(form.price) > 0)) e.price = 'Geçerli bir fiyat girin'
            if (!form.unlimitedStock && !(parseInt(form.stock) >= 0)) e.stock = 'Stok adedini girin'
        } else {
            if (form.variations.length === 0) e.variations = 'En az bir seçenek ekleyin'
            else if (form.variations.some(v => !v.value.trim())) e.variations = 'Adı boş olan seçenekler var'
            else if (form.variations.some(v => !(parseMoney(v.price) >= 0) || isNaN(parseMoney(v.price)))) e.variations = 'Fiyatı eksik seçenekler var'
            if (!form.optionName.trim()) e.optionName = 'Seçenek başlığını yazın'
        }
        setErrors(e)
        return Object.keys(e).length === 0
    }

    const save = async () => {
        if (!validate()) {
            toast('Lütfen işaretli alanları düzeltin', 'error')
            return
        }
        setSaving(true)
        try {
            const variable = form.productType === 'VARIABLE'
            const payload = {
                name: form.name.trim(),
                description: form.description.trim() || form.name.trim(),
                categoryId: form.categoryId,
                images: form.images,
                productType: form.productType,
                price: variable ? Math.min(...form.variations.map(v => parseMoney(v.price))) : parseMoney(form.price),
                comparePrice: !variable && form.comparePrice ? parseMoney(form.comparePrice) : (isEdit ? null : undefined),
                stock: variable ? -1 : (form.unlimitedStock ? -1 : parseInt(form.stock)),
                sku: form.sku.trim() || undefined,
                isActive: form.isActive,
                isFeatured: form.isFeatured,
                variations: variable ? form.variations.map(v => ({
                    id: v.id,
                    sku: v.sku || undefined,
                    price: String(parseMoney(v.price)),
                    stock: String(parseInt(v.stock) >= -1 ? parseInt(v.stock) : 1),
                    attributes: [{ name: form.optionName.trim(), value: v.value.trim() }, ...v.extra]
                })) : undefined
            }
            if (isEdit) {
                const r = await adminFetch<any>(`/api/products/${productId}`, { method: 'PUT', body: JSON.stringify(payload) })
                const s = r._summary
                if (s?.protectedCount) toast(`${s.protectedCount} seçenek ödeme geçmişi olduğu için silinmedi`, 'info')
                toast('Değişiklikler kaydedildi')
                setInitial(JSON.stringify(form))
                router.refresh()
                // Yeni eklenen seçeneklerin kalıcı id'lerini almak için tekrar yükle
                if (variable && form.variations.some(v => !v.id)) await loadProduct()
            } else {
                const r = await adminFetch<any>('/api/products', { method: 'POST', body: JSON.stringify(payload) })
                setInitial(JSON.stringify(form))
                toast('Ürün oluşturuldu')
                router.push(r?.id ? `/admin/products/${r.id}/edit` : '/admin/products')
            }
        } catch (e: any) {
            toast(e.message || 'Kaydedilemedi', 'error')
        } finally {
            setSaving(false)
        }
    }

    const switchType = async (t: 'SIMPLE' | 'VARIABLE') => {
        if (t === form.productType) return
        if (t === 'SIMPLE' && form.variations.length > 0) {
            if (paidIds.size > 0) {
                toast('Ödeme geçmişi olan seçenekler olduğu için tek fiyata çevrilemez', 'error')
                return
            }
            const ok = await confirm({
                title: 'Tek fiyata geçilsin mi?',
                message: `${form.variations.length} seçenek kaydettiğinizde silinecek.`,
                confirmLabel: 'Tek fiyata geç',
                tone: 'danger'
            })
            if (!ok) return
        }
        set('productType', t)
    }

    if (loading) {
        return (
            <div className="mx-auto max-w-6xl">
                <div className="mb-6 h-8 w-64 animate-pulse rounded bg-slate-200" />
                <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
                    <div className="h-96 animate-pulse rounded-2xl bg-white" />
                    <div className="h-64 animate-pulse rounded-2xl bg-white" />
                </div>
            </div>
        )
    }

    return (
        <div className="mx-auto max-w-6xl pb-24">
            {/* Başlık */}
            <div className="mb-6">
                <Link href="/admin/products" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800">
                    <ArrowLeft className="h-4 w-4" /> Ürünler
                </Link>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                        <h1 className="truncate text-2xl font-semibold tracking-tight text-slate-900">{isEdit ? (form.name || 'Ürünü düzenle') : 'Yeni ürün'}</h1>
                        {isEdit && <Badge tone={form.isActive ? 'green' : 'gray'}>{form.isActive ? 'Yayında' : 'Gizli'}</Badge>}
                    </div>
                    {isEdit && slug && (
                        <a href={`/products/${slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
                            Sitede gör <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                    )}
                </div>
            </div>

            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
                {/* Sol sütun */}
                <div className="space-y-6">
                    <Card>
                        <div className="space-y-5">
                            <Field label="Ürün adı" required error={errors.name}>
                                <Input value={form.name} onChange={e => set('name', e.target.value)} placeholder="ör. 5. Sınıf Servis Ödemesi" className="text-base" autoFocus={!isEdit} />
                            </Field>
                            <Field label="Açıklama" hint="Ürün sayfasında görünür. Boş bırakılabilir.">
                                <textarea
                                    value={form.description}
                                    onChange={e => set('description', e.target.value)}
                                    rows={4}
                                    placeholder="Velilerin bilmesi gerekenler: kapsam, dönem, teslim bilgisi…"
                                    className={cx(inputClass, 'resize-y')}
                                />
                            </Field>
                        </div>
                    </Card>

                    <ImagesCard images={form.images} onChange={imgs => set('images', imgs)} />

                    <Card>
                        <SectionTitle
                            title="Fiyat"
                            description={form.productType === 'SIMPLE' ? 'Herkes için tek fiyat.' : 'Her seçeneğin (ör. öğrenci) kendi fiyatı var. Veli ürün sayfasında listeden seçer.'}
                        />
                        <div className="mb-5">
                            <Segmented
                                options={[{ value: 'SIMPLE', label: 'Tek fiyat' }, { value: 'VARIABLE', label: 'Seçenekli (öğrenci, beden…)' }]}
                                value={form.productType}
                                onChange={v => switchType(v as 'SIMPLE' | 'VARIABLE')}
                            />
                        </div>

                        {form.productType === 'SIMPLE' ? (
                            <div className="grid gap-5 sm:grid-cols-2">
                                <Field label="Fiyat" required error={errors.price}>
                                    <MoneyInput value={form.price} onChange={v => set('price', v)} />
                                </Field>
                                <Field label="İndirim öncesi fiyat" hint="Doluysa üstü çizili gösterilir.">
                                    <MoneyInput value={form.comparePrice} onChange={v => set('comparePrice', v)} placeholder="—" />
                                </Field>
                                <div className="sm:col-span-2">
                                    <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
                                        <div>
                                            <p className="text-sm font-medium text-slate-800">Sınırsız stok</p>
                                            <p className="text-xs text-slate-500">Kapalıysa stok bitince satış durur.</p>
                                        </div>
                                        <Toggle checked={form.unlimitedStock} onChange={v => set('unlimitedStock', v)} label="Sınırsız stok" />
                                    </div>
                                    {!form.unlimitedStock && (
                                        <Field label="Stok adedi" error={errors.stock} className="mt-4 max-w-[200px]">
                                            <Input inputMode="numeric" value={form.stock} onChange={e => set('stock', e.target.value.replace(/[^0-9]/g, ''))} />
                                        </Field>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <VariationEditor
                                optionName={form.optionName}
                                onOptionName={v => set('optionName', v)}
                                optionNameError={errors.optionName}
                                rows={form.variations}
                                onRows={rows => set('variations', rows)}
                                paidIds={paidIds}
                                error={errors.variations}
                            />
                        )}
                    </Card>
                </div>

                {/* Sağ sütun */}
                <div className="space-y-6 lg:sticky lg:top-10">
                    <Card>
                        <SectionTitle title="Yayın" />
                        <div className="space-y-4">
                            <div className="flex items-center justify-between gap-3">
                                <div>
                                    <p className="text-sm font-medium text-slate-800">Sitede yayında</p>
                                    <p className="text-xs text-slate-500">Kapalıysa veliler göremez.</p>
                                </div>
                                <Toggle checked={form.isActive} onChange={v => set('isActive', v)} label="Yayında" />
                            </div>
                            <div className="flex items-center justify-between gap-3">
                                <div>
                                    <p className="flex items-center gap-1 text-sm font-medium text-slate-800">Öne çıkar <Star className="h-3.5 w-3.5 text-amber-400" /></p>
                                    <p className="text-xs text-slate-500">Ana sayfada üstte gösterilir.</p>
                                </div>
                                <Toggle checked={form.isFeatured} onChange={v => set('isFeatured', v)} label="Öne çıkar" />
                            </div>
                        </div>
                    </Card>

                    <Card>
                        <Field label="Kategori" required error={errors.categoryId}>
                            <select value={form.categoryId} onChange={e => set('categoryId', e.target.value)} className={inputClass}>
                                <option value="">Seçin…</option>
                                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                        </Field>
                        <button onClick={() => setShowAdvanced(s => !s)} className="mt-4 flex w-full items-center justify-between text-sm text-slate-500 hover:text-slate-800">
                            Gelişmiş <ChevronDown className={cx('h-4 w-4 transition-transform', showAdvanced && 'rotate-180')} />
                        </button>
                        {showAdvanced && (
                            <Field label="Stok kodu (SKU)" hint="Boş bırakılırsa otomatik oluşturulur." className="mt-3">
                                <Input value={form.sku} onChange={e => set('sku', e.target.value)} placeholder="Otomatik" />
                            </Field>
                        )}
                    </Card>

                    {form.productType === 'VARIABLE' && form.variations.length > 0 && (
                        <Card>
                            <SectionTitle title="Özet" />
                            <dl className="space-y-2 text-sm">
                                <div className="flex justify-between"><dt className="text-slate-500">Seçenek</dt><dd className="font-medium tabular-nums">{form.variations.length}</dd></div>
                                {paidIds.size > 0 && <div className="flex justify-between"><dt className="text-slate-500">Ödeme geçmişi olan</dt><dd className="font-medium tabular-nums text-emerald-600">{form.variations.filter(v => v.id && paidIds.has(v.id)).length}</dd></div>}
                                <div className="flex justify-between"><dt className="text-slate-500">Fiyat aralığı</dt><dd className="font-medium tabular-nums">{priceRange(form.variations)}</dd></div>
                            </dl>
                        </Card>
                    )}
                </div>
            </div>

            {/* Kaydet çubuğu */}
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/80 bg-white/90 backdrop-blur lg:left-64">
                <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-10">
                    <p className={cx('text-sm', dirty ? 'text-amber-700' : 'text-slate-400')}>
                        {dirty ? 'Kaydedilmemiş değişiklikler var' : isEdit ? 'Tüm değişiklikler kayıtlı' : 'Yeni ürün'}
                    </p>
                    <div className="flex gap-2">
                        <Button onClick={() => router.push('/admin/products')}>{dirty ? 'Vazgeç' : 'Geri'}</Button>
                        <Button variant="primary" loading={saving} disabled={isEdit && !dirty} onClick={save}>
                            {isEdit ? 'Kaydet' : 'Ürünü oluştur'}
                        </Button>
                    </div>
                </div>
            </div>
            {dialog}
        </div>
    )
}

function priceRange(rows: VariationRow[]) {
    const prices = rows.map(r => parseMoney(r.price)).filter(n => Number.isFinite(n))
    if (!prices.length) return '—'
    const min = Math.min(...prices), max = Math.max(...prices)
    return min === max ? formatTRY(min) : `${formatTRY(min)} – ${formatTRY(max)}`
}

/* ------------------------------------------------------------------ */
/* Görseller                                                           */
/* ------------------------------------------------------------------ */

function ImagesCard({ images, onChange }: { images: string[]; onChange: (imgs: string[]) => void }) {
    const [uploading, setUploading] = useState(0)
    const [drag, setDrag] = useState(false)
    const inputRef = useRef<HTMLInputElement>(null)
    const latest = useRef(images)
    latest.current = images

    const upload = async (files: FileList | File[]) => {
        const list = Array.from(files).filter(f => f.type.startsWith('image/'))
        if (!list.length) return
        setUploading(n => n + list.length)
        for (const file of list) {
            try {
                if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name}: 10 MB'den büyük`)
                const fd = new FormData()
                fd.append('file', file)
                const r = await adminFetch<{ url: string }>('/api/upload/image', { method: 'POST', body: fd })
                onChange([...latest.current, r.url])
            } catch (e: any) {
                toast(e.message || 'Görsel yüklenemedi', 'error')
            } finally {
                setUploading(n => n - 1)
            }
        }
    }

    const makeCover = (i: number) => onChange([images[i], ...images.filter((_, j) => j !== i)])

    return (
        <Card>
            <SectionTitle title="Görseller" description="İlk görsel kapak olarak kullanılır. Sürükleyip bırakabilirsiniz." />
            <div
                onDragOver={e => { e.preventDefault(); setDrag(true) }}
                onDragLeave={() => setDrag(false)}
                onDrop={e => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files) }}
                className={cx('grid grid-cols-3 gap-3 rounded-xl sm:grid-cols-4', drag && 'ring-2 ring-slate-900/20 ring-offset-4')}
            >
                {images.map((src, i) => (
                    <div key={src + i} className={cx('group relative aspect-square overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200', i === 0 && 'col-span-2 row-span-2')}>
                        <img src={src} alt="" className="h-full w-full object-cover" />
                        {i === 0 && <span className="absolute left-2 top-2 rounded-md bg-slate-900/80 px-2 py-0.5 text-[11px] font-medium text-white">Kapak</span>}
                        <div className="absolute inset-0 flex items-end justify-between gap-1 bg-gradient-to-t from-slate-900/50 to-transparent p-2 opacity-0 transition-opacity group-hover:opacity-100">
                            {i !== 0 ? (
                                <button onClick={() => makeCover(i)} className="rounded-md bg-white/90 px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-white">Kapak yap</button>
                            ) : <span />}
                            <button onClick={() => onChange(images.filter((_, j) => j !== i))} className="rounded-md bg-white/90 p-1 text-slate-700 hover:bg-white hover:text-rose-600" aria-label="Görseli kaldır">
                                <X className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    </div>
                ))}
                {Array.from({ length: uploading }).map((_, i) => (
                    <div key={`u${i}`} className="flex aspect-square items-center justify-center rounded-xl bg-slate-50 ring-1 ring-slate-200">
                        <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
                    </div>
                ))}
                <button
                    onClick={() => inputRef.current?.click()}
                    className={cx('flex aspect-square flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-200 text-slate-400 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-600',
                        images.length === 0 && 'col-span-3 aspect-auto py-10 sm:col-span-4')}
                >
                    <ImagePlus className="h-6 w-6" />
                    <span className="text-xs font-medium">{images.length === 0 ? 'Görsel yükle veya buraya sürükle' : 'Ekle'}</span>
                </button>
            </div>
            <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = '' }} />
        </Card>
    )
}

/* ------------------------------------------------------------------ */
/* Seçenek (varyasyon) düzenleyici                                     */
/* ------------------------------------------------------------------ */

interface EditorProps {
    optionName: string
    onOptionName: (v: string) => void
    optionNameError?: string
    rows: VariationRow[]
    onRows: (rows: VariationRow[]) => void
    paidIds: Set<string>
    error?: string
}

function VariationEditor({ optionName, onOptionName, optionNameError, rows, onRows, paidIds, error }: EditorProps) {
    const [query, setQuery] = useState('')
    const [selected, setSelected] = useState<Set<string>>(new Set())
    const [bulkPrice, setBulkPrice] = useState('')
    const [pasteOpen, setPasteOpen] = useState(rows.length === 0)
    const rowsRef = useRef(rows)
    rowsRef.current = rows

    const isPaid = useCallback((r: VariationRow) => !!r.id && paidIds.has(r.id), [paidIds])

    const duplicates = useMemo(() => {
        const seen = new Map<string, number>()
        rows.forEach(r => { const k = normalize(r.value.trim()); if (k) seen.set(k, (seen.get(k) || 0) + 1) })
        return new Set(Array.from(seen).filter(([, n]) => n > 1).map(([k]) => k))
    }, [rows])

    const visible = useMemo(() => {
        const q = normalize(query.trim())
        return q ? rows.filter(r => normalize(r.value).includes(q)) : rows
    }, [rows, query])

    const update = useCallback((key: string, patch: Partial<VariationRow>) => {
        onRows(rowsRef.current.map(r => r.key === key ? { ...r, ...patch } : r))
    }, [onRows])

    const remove = useCallback((key: string) => {
        onRows(rowsRef.current.filter(r => r.key !== key))
        setSelected(s => { const n = new Set(s); n.delete(key); return n })
    }, [onRows])

    const toggleSelect = useCallback((key: string) => {
        setSelected(s => { const n = new Set(s); if (n.has(key)) { n.delete(key) } else { n.add(key) } return n })
    }, [])

    const allVisibleSelected = visible.length > 0 && visible.every(r => selected.has(r.key))
    const toggleAll = () => setSelected(allVisibleSelected ? new Set() : new Set(visible.map(r => r.key)))

    const applyBulkPrice = () => {
        const n = parseMoney(bulkPrice)
        if (!(n >= 0)) { toast('Geçerli bir fiyat girin', 'error'); return }
        onRows(rows.map(r => selected.has(r.key) ? { ...r, price: moneyText(n) } : r))
        toast(`${selected.size} seçeneğin fiyatı ${formatTRY(n)} yapıldı`)
        setBulkPrice('')
    }

    const deleteSelected = () => {
        const deletable = rows.filter(r => selected.has(r.key) && !isPaid(r))
        const skipped = selected.size - deletable.length
        onRows(rows.filter(r => !(selected.has(r.key) && !isPaid(r))))
        setSelected(new Set())
        toast(skipped ? `${deletable.length} seçenek kaldırıldı, ödeme geçmişi olan ${skipped} seçenek korundu` : `${deletable.length} seçenek kaldırıldı`)
    }

    const addRow = () => {
        const last = rows[rows.length - 1]
        onRows([...rows, { key: newKey(), value: '', extra: [], price: last?.price || '', stock: '1' }])
        setQuery('')
        setTimeout(() => {
            const inputs = document.querySelectorAll<HTMLInputElement>('[data-variation-name]')
            inputs[inputs.length - 1]?.focus()
        }, 30)
    }

    const sortByName = () => onRows([...rows].sort((a, b) => a.value.localeCompare(b.value, 'tr')))

    return (
        <div>
            <div className="mb-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <Field label="Seçenek başlığı" hint="Velinin ürün sayfasında gördüğü liste başlığı." error={optionNameError}>
                    <Input value={optionName} onChange={e => onOptionName(e.target.value)} placeholder="ör. Öğrenciler" />
                </Field>
                <div className="flex gap-1.5 pb-6 sm:pb-[26px]">
                    {['Öğrenciler', 'Beden', 'Renk'].map(s => (
                        <button key={s} onClick={() => onOptionName(s)}
                            className={cx('rounded-full px-2.5 py-1 text-xs ring-1 ring-inset', optionName === s ? 'bg-slate-900 text-white ring-slate-900' : 'text-slate-600 ring-slate-200 hover:bg-slate-50')}>
                            {s}
                        </button>
                    ))}
                </div>
            </div>

            {pasteOpen && <BulkPaste onCancel={rows.length ? () => setPasteOpen(false) : undefined} onAdd={added => {
                const existing = new Set(rows.map(r => normalize(r.value.trim())))
                const fresh = added.filter(a => !existing.has(normalize(a.value)))
                onRows([...rows, ...fresh.map(a => ({ key: newKey(), value: a.value, extra: [], price: a.price, stock: '1' }))])
                toast(fresh.length === added.length ? `${fresh.length} seçenek eklendi` : `${fresh.length} seçenek eklendi, ${added.length - fresh.length} tanesi zaten listede`)
                setPasteOpen(false)
            }} />}

            {rows.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-slate-200/80">
                    {/* Araç çubuğu */}
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60 p-2.5">
                        {selected.size > 0 ? (
                            <>
                                <span className="px-1.5 text-sm font-medium text-slate-700">{selected.size} seçili</span>
                                <div className="flex items-center gap-1.5">
                                    <MoneyInput value={bulkPrice} onChange={setBulkPrice} placeholder="Yeni fiyat" className="w-36" />
                                    <Button size="sm" variant="primary" onClick={applyBulkPrice} disabled={!bulkPrice}>Fiyatı uygula</Button>
                                </div>
                                <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={deleteSelected} className="text-rose-600 hover:bg-rose-50">Kaldır</Button>
                                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Seçimi temizle</Button>
                            </>
                        ) : (
                            <>
                                <div className="relative min-w-[180px] flex-1">
                                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                                    <input value={query} onChange={e => setQuery(e.target.value)} placeholder={`${rows.length} seçenekte ara…`}
                                        className="h-8 w-full rounded-lg border-0 bg-white pl-8 pr-2 text-sm ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-slate-900/20" />
                                </div>
                                <Button size="sm" variant="ghost" icon={<ArrowDownAZ className="h-3.5 w-3.5" />} onClick={sortByName}>A-Z</Button>
                                <Button size="sm" variant="ghost" icon={<ClipboardPaste className="h-3.5 w-3.5" />} onClick={() => setPasteOpen(true)}>Toplu ekle</Button>
                                <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addRow}>Ekle</Button>
                            </>
                        )}
                    </div>

                    {/* Başlık */}
                    <div className="grid grid-cols-[28px_minmax(0,1fr)_120px_72px_36px] items-center gap-2 border-b border-slate-100 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400 sm:grid-cols-[28px_minmax(0,1fr)_150px_90px_36px]">
                        <input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900/20" aria-label="Tümünü seç" />
                        <span>{optionName || 'Seçenek'}</span>
                        <span>Fiyat</span>
                        <span title="1: satışta, 0: kapalı, -1: sınırsız">Stok</span>
                        <span />
                    </div>

                    <div className="max-h-[560px] divide-y divide-slate-100 overflow-y-auto">
                        {visible.map(r => (
                            <VariationLine
                                key={r.key}
                                row={r}
                                paid={isPaid(r)}
                                duplicate={duplicates.has(normalize(r.value.trim()))}
                                selected={selected.has(r.key)}
                                onToggle={toggleSelect}
                                onChange={update}
                                onRemove={remove}
                            />
                        ))}
                        {visible.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">Aramanızla eşleşen seçenek yok.</p>}
                    </div>
                </div>
            )}
            {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
            {paidIds.size > 0 && (
                <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
                    <Lock className="h-3.5 w-3.5" /> Ödeme geçmişi olan seçenekler silinemez (eski ödemeler o öğrenciden kopmasın diye). Satışı kapatmak için stoğu 0 yapın.
                </p>
            )}
        </div>
    )
}

const VariationLine = memo(function VariationLine({ row, paid, duplicate, selected, onToggle, onChange, onRemove }: {
    row: VariationRow; paid: boolean; duplicate: boolean; selected: boolean
    onToggle: (k: string) => void; onChange: (k: string, p: Partial<VariationRow>) => void; onRemove: (k: string) => void
}) {
    const cell = 'h-9 w-full rounded-lg border-0 bg-transparent px-2.5 text-sm ring-1 ring-inset ring-transparent hover:ring-slate-200 focus:bg-white focus:ring-2 focus:ring-slate-900/20'
    return (
        <div className={cx('grid grid-cols-[28px_minmax(0,1fr)_120px_72px_36px] items-center gap-2 px-3 py-1.5 sm:grid-cols-[28px_minmax(0,1fr)_150px_90px_36px]', selected && 'bg-sky-50/50')}>
            <input type="checkbox" checked={selected} onChange={() => onToggle(row.key)} className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900/20" aria-label="Seç" />
            <div className="flex min-w-0 items-center gap-2">
                <input
                    data-variation-name
                    value={row.value}
                    onChange={e => onChange(row.key, { value: e.target.value })}
                    placeholder="Ad"
                    className={cx(cell, 'min-w-0 flex-1', duplicate && 'ring-amber-300')}
                    title={duplicate ? 'Bu ad listede birden fazla var' : undefined}
                />
                {paid && <Badge tone="gray" dot={false} className="hidden shrink-0 sm:inline-flex">Ödeme geçmişi var</Badge>}
                {row.extra.length > 0 && <span className="hidden truncate text-xs text-slate-400 md:inline">{row.extra.map(e => e.value).join(' / ')}</span>}
            </div>
            <div className="relative">
                <input
                    inputMode="decimal"
                    value={row.price}
                    onChange={e => onChange(row.key, { price: e.target.value.replace(/[^0-9.,]/g, '') })}
                    className={cx(cell, 'pr-6 text-right tabular-nums', !row.price && 'ring-rose-200')}
                />
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₺</span>
            </div>
            <input
                inputMode="numeric"
                value={row.stock === '-1' ? '∞' : row.stock}
                onChange={e => {
                    const v = e.target.value.trim()
                    onChange(row.key, { stock: v === '∞' || v === '-' || v === '-1' ? '-1' : v.replace(/[^0-9]/g, '') })
                }}
                title="1: satışta, 0: kapalı, ∞: sınırsız"
                className={cx(cell, 'text-center tabular-nums')}
            />
            <button
                onClick={() => onRemove(row.key)}
                disabled={paid}
                title={paid ? 'Ödeme geçmişi olduğu için silinemez' : 'Kaldır'}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-300"
            >
                {paid ? <Lock className="h-3.5 w-3.5" /> : <Trash2 className="h-4 w-4" />}
            </button>
        </div>
    )
})

/** Excel'den yapıştırma: her satır "Ad Soyad" veya "Ad Soyad <tab/;> Fiyat" */
function BulkPaste({ onAdd, onCancel }: { onAdd: (rows: { value: string; price: string }[]) => void; onCancel?: () => void }) {
    const [text, setText] = useState('')
    const [defaultPrice, setDefaultPrice] = useState('')

    const parsed = useMemo(() => text.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
        const parts = line.split(/\t|;|\s{2,}/).map(p => p.trim()).filter(Boolean)
        const last = parts[parts.length - 1]
        const lastIsPrice = parts.length > 1 && /^[\d.,]+\s*(₺|tl)?$/i.test(last)
        const price = lastIsPrice ? moneyText(parseMoney(last.replace(/₺|tl/i, ''))) : ''
        const value = (lastIsPrice ? parts.slice(0, -1) : parts).join(' ')
        return { value, price: price || (defaultPrice ? moneyText(parseMoney(defaultPrice)) : '') }
    }), [text, defaultPrice])

    const missingPrice = parsed.filter(p => !p.price).length

    return (
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <p className="text-sm font-medium text-slate-800">Listeyi yapıştırın</p>
            <p className="mt-0.5 text-xs text-slate-500">Her satıra bir seçenek. Excel&apos;den iki sütun (Ad ve Fiyat) kopyalayıp yapıştırabilirsiniz.</p>
            <textarea
                value={text}
                onChange={e => setText(e.target.value)}
                rows={6}
                placeholder={'Ayşe Yılmaz\t25998\nMehmet Kaya\t26703\nZeynep Demir'}
                className={cx(inputClass, 'mt-3 font-mono text-[13px]')}
            />
            <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                <Field label="Fiyatı yazılmayanlar için" className="w-48">
                    <MoneyInput value={defaultPrice} onChange={setDefaultPrice} />
                </Field>
                <div className="flex items-center gap-2">
                    {parsed.length > 0 && (
                        <span className="text-xs text-slate-500">
                            {parsed.length} satır{missingPrice ? <span className="text-amber-700"> · {missingPrice} fiyatsız</span> : null}
                        </span>
                    )}
                    {onCancel && <Button size="sm" onClick={onCancel}>Vazgeç</Button>}
                    <Button size="sm" variant="primary" disabled={!parsed.length} onClick={() => onAdd(parsed)}>Listeye ekle</Button>
                </div>
            </div>
        </div>
    )
}
