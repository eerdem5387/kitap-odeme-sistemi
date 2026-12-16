'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, Package, Star, Pencil, Trash2, ChevronUp, ChevronDown, AlertTriangle, ImageIcon, ExternalLink } from 'lucide-react'
import {
    PageHeader, Card, Button, SearchInput, Segmented, EmptyState, TableSkeleton, Toggle, Badge,
    adminFetch, formatTRY, normalize, toast, useConfirm, cx
} from '@/components/admin/ui'

interface ProductRow {
    id: string
    name: string
    slug: string
    image: string | null
    category: { id: string; name: string } | null
    productType: 'SIMPLE' | 'VARIABLE'
    isActive: boolean
    isFeatured: boolean
    sortOrder: number
    stock: number
    price: number
    minPrice: number
    maxPrice: number
    variationCount: number
    paidVariationCount: number
    paidCount: number
    revenue: number
    deleted: boolean
}

type View = 'active' | 'inactive' | 'deleted'

export default function AdminProductsPage() {
    const router = useRouter()
    const [products, setProducts] = useState<ProductRow[] | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [view, setView] = useState<View>('active')
    const [query, setQuery] = useState('')
    const [category, setCategory] = useState('')
    const { confirm, dialog } = useConfirm()

    const load = useCallback(async () => {
        try {
            setError(null)
            setProducts(await adminFetch<ProductRow[]>('/api/admin/products'))
        } catch (e: any) { setError(e.message) }
    }, [])
    useEffect(() => { load() }, [load])

    const categories = useMemo(() => {
        const m = new Map<string, string>()
        products?.forEach(p => p.category && m.set(p.category.id, p.category.name))
        return Array.from(m, ([id, name]) => ({ id, name }))
    }, [products])

    const inView = (p: ProductRow, v: View) => v === 'deleted' ? p.deleted : !p.deleted && (v === 'active' ? p.isActive : !p.isActive)
    const counts = useMemo(() => ({
        active: products?.filter(p => inView(p, 'active')).length || 0,
        inactive: products?.filter(p => inView(p, 'inactive')).length || 0,
        deleted: products?.filter(p => inView(p, 'deleted')).length || 0
    }), [products])

    const list = useMemo(() => {
        const q = normalize(query.trim())
        return (products || []).filter(p =>
            inView(p, view) && (!category || p.category?.id === category) && (!q || normalize(p.name + ' ' + (p.category?.name || '')).includes(q))
        )
    }, [products, view, query, category])

    const patch = (id: string, data: Partial<ProductRow>) => setProducts(ps => ps?.map(p => p.id === id ? { ...p, ...data } : p) || null)

    const toggle = async (p: ProductRow, field: 'isActive' | 'isFeatured') => {
        const next = !p[field]
        patch(p.id, { [field]: next })
        try {
            await adminFetch(`/api/products/${p.id}/${field === 'isActive' ? 'active' : 'feature'}`, { method: 'PUT', body: JSON.stringify({ [field]: next }) })
            toast(field === 'isActive' ? (next ? 'Ürün yayına alındı' : 'Ürün yayından kaldırıldı') : (next ? 'Ana sayfada öne çıkarıldı' : 'Öne çıkarma kaldırıldı'))
        } catch (e: any) {
            patch(p.id, { [field]: !next })
            toast(e.message, 'error')
        }
    }

    const move = async (index: number, dir: -1 | 1) => {
        const target = index + dir
        if (target < 0 || target >= list.length) return
        const reordered = [...list]
        ;[reordered[index], reordered[target]] = [reordered[target], reordered[index]]
        const updates = reordered.map((p, i) => ({ id: p.id, sortOrder: (i + 1) * 10 })).filter(u => list.find(p => p.id === u.id)?.sortOrder !== u.sortOrder)
        setProducts(ps => {
            if (!ps) return ps
            const m = new Map(updates.map(u => [u.id, u.sortOrder]))
            return ps.map(p => m.has(p.id) ? { ...p, sortOrder: m.get(p.id)! } : p).sort((a, b) => a.sortOrder - b.sortOrder)
        })
        try {
            await Promise.all(updates.map(u => adminFetch(`/api/products/${u.id}/sort-order`, { method: 'PUT', body: JSON.stringify({ sortOrder: u.sortOrder }) })))
        } catch (e: any) { toast('Sıralama kaydedilemedi', 'error'); load() }
    }

    const remove = async (p: ProductRow) => {
        const hasOrders = p.paidCount > 0 || p.paidVariationCount > 0
        const ok = await confirm({
            title: `"${p.name}" silinsin mi?`,
            message: hasOrders
                ? 'Bu ürünün geçmiş siparişleri olduğu için tamamen silinmez; sitede gizlenir ve "Silinmiş" sekmesine taşınır. Sipariş ve ödeme kayıtları korunur.'
                : 'Ürün kalıcı olarak silinecek. Bu işlem geri alınamaz.',
            confirmLabel: 'Sil',
            tone: 'danger'
        })
        if (!ok) return
        try {
            await adminFetch(`/api/products/${p.id}`, { method: 'DELETE' })
            toast('Ürün silindi')
            load()
        } catch (e: any) { toast(e.message, 'error') }
    }

    return (
        <div className="mx-auto max-w-6xl">
            <PageHeader
                title="Ürünler"
                description="Sitede satılan ürünler. Satıra tıklayarak düzenleyin; yayın durumunu anahtarla değiştirin."
                actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => router.push('/admin/products/new')}>Yeni ürün</Button>}
            />

            <Card padded={false}>
                <div className="flex flex-col gap-3 border-b border-slate-100 p-4 md:flex-row md:items-center md:justify-between">
                    <Segmented<View>
                        options={[
                            { value: 'active', label: 'Yayında', count: counts.active },
                            { value: 'inactive', label: 'Yayında değil', count: counts.inactive },
                            { value: 'deleted', label: 'Silinmiş', count: counts.deleted }
                        ]}
                        value={view}
                        onChange={setView}
                    />
                    <div className="flex flex-col gap-2 sm:flex-row">
                        {categories.length > 1 && (
                            <select value={category} onChange={e => setCategory(e.target.value)}
                                className="h-10 rounded-lg border-0 bg-white pl-3 pr-8 text-sm text-slate-700 ring-1 ring-inset ring-slate-200 focus:ring-2 focus:ring-slate-900/20">
                                <option value="">Tüm kategoriler</option>
                                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                        )}
                        <SearchInput value={query} onChange={setQuery} placeholder="Ürün ara…" className="sm:w-64" />
                    </div>
                </div>

                {error ? (
                    <EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="Ürünler yüklenemedi" description={error} action={<Button onClick={load}>Tekrar dene</Button>} />
                ) : !products ? (
                    <TableSkeleton rows={6} />
                ) : list.length === 0 ? (
                    <EmptyState
                        icon={<Package className="h-6 w-6" />}
                        title={view === 'active' ? 'Yayında ürün yok' : 'Bu görünümde ürün yok'}
                        action={view === 'active' ? <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => router.push('/admin/products/new')}>İlk ürünü ekle</Button> : undefined}
                    />
                ) : (
                    <ul className="divide-y divide-slate-100">
                        {list.map((p, i) => {
                            const variable = p.productType === 'VARIABLE'
                            const progress = variable && p.variationCount ? Math.round((p.paidVariationCount / p.variationCount) * 100) : 0
                            return (
                                <li key={p.id} className="group flex items-center gap-4 px-4 py-3.5 transition-colors hover:bg-slate-50/70 sm:px-5">
                                    {view === 'active' && !query && !category && (
                                        <div className="hidden flex-col sm:flex">
                                            <button onClick={() => move(i, -1)} disabled={i === 0} className="rounded p-0.5 text-slate-300 hover:text-slate-600 disabled:invisible" aria-label="Yukarı taşı"><ChevronUp className="h-4 w-4" /></button>
                                            <button onClick={() => move(i, 1)} disabled={i === list.length - 1} className="rounded p-0.5 text-slate-300 hover:text-slate-600 disabled:invisible" aria-label="Aşağı taşı"><ChevronDown className="h-4 w-4" /></button>
                                        </div>
                                    )}
                                    <Link href={`/admin/products/${p.id}/edit`} className="flex min-w-0 flex-1 items-center gap-4">
                                        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200/70">
                                            {p.image
                                                ? <img src={p.image} alt="" className="h-full w-full object-cover" />
                                                : <div className="flex h-full w-full items-center justify-center text-slate-300"><ImageIcon className="h-5 w-5" /></div>}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                                <p className="truncate font-medium text-slate-900">{p.name}</p>
                                                {p.isFeatured && <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />}
                                            </div>
                                            <p className="mt-0.5 text-xs text-slate-500">
                                                {p.category?.name}
                                                <span className="mx-1.5 text-slate-300">·</span>
                                                {variable ? `${p.variationCount} seçenek` : `${p.paidCount} satış`}
                                                {!variable && <><span className="mx-1.5 text-slate-300">·</span>{p.stock === -1 ? 'Sınırsız stok' : `${p.stock} stok`}</>}
                                            </p>
                                            {variable && p.variationCount > 0 && (
                                                <div className="mt-2 flex max-w-xs items-center gap-2">
                                                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                                                        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${progress}%` }} />
                                                    </div>
                                                    <span className="whitespace-nowrap text-[11px] tabular-nums text-slate-500">{p.paidVariationCount}/{p.variationCount} ödedi</span>
                                                </div>
                                            )}
                                        </div>
                                    </Link>
                                    <div className="hidden w-40 shrink-0 text-right md:block">
                                        <p className="text-sm font-medium tabular-nums text-slate-900">
                                            {p.minPrice === p.maxPrice ? formatTRY(p.minPrice) : `${formatTRY(p.minPrice)} – ${formatTRY(p.maxPrice)}`}
                                        </p>
                                        <p className="mt-0.5 text-xs tabular-nums text-slate-500">{p.revenue > 0 ? `${formatTRY(p.revenue)} tahsilat` : 'Henüz satış yok'}</p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                        {p.deleted ? <Badge tone="gray">Silinmiş</Badge> : (
                                            <>
                                                <span className="hidden text-xs text-slate-400 lg:inline">{p.isActive ? 'Yayında' : 'Gizli'}</span>
                                                <Toggle checked={p.isActive} onChange={() => toggle(p, 'isActive')} label="Yayında" />
                                                <div className="ml-2 flex opacity-100 transition-opacity lg:opacity-0 lg:group-hover:opacity-100">
                                                    <button onClick={() => toggle(p, 'isFeatured')} title={p.isFeatured ? 'Öne çıkarmayı kaldır' : 'Ana sayfada öne çıkar'}
                                                        className={cx('rounded-lg p-2 hover:bg-slate-100', p.isFeatured ? 'text-amber-500' : 'text-slate-400')}>
                                                        <Star className={cx('h-4 w-4', p.isFeatured && 'fill-amber-400')} />
                                                    </button>
                                                    <a href={`/products/${p.slug}`} target="_blank" rel="noreferrer" title="Sitede gör" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                                                        <ExternalLink className="h-4 w-4" />
                                                    </a>
                                                    <Link href={`/admin/products/${p.id}/edit`} title="Düzenle" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                                                        <Pencil className="h-4 w-4" />
                                                    </Link>
                                                    <button onClick={() => remove(p)} title="Sil" className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                                                        <Trash2 className="h-4 w-4" />
                                                    </button>
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Card>
            {dialog}
        </div>
    )
}
