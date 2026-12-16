'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
    LayoutDashboard, ShoppingBag, CreditCard, Package, Tag, Users, BarChart3, Settings,
    ExternalLink, LogOut, Menu, X, GraduationCap
} from 'lucide-react'
import { cx } from './ui'

const groups = [
    {
        items: [{ name: 'Genel bakış', href: '/admin', icon: LayoutDashboard }]
    },
    {
        title: 'Satış',
        items: [
            { name: 'Siparişler', href: '/admin/orders', icon: ShoppingBag },
            { name: 'Ödemeler', href: '/admin/payments', icon: CreditCard }
        ]
    },
    {
        title: 'Katalog',
        items: [
            { name: 'Ürünler', href: '/admin/products', icon: Package },
            { name: 'Kategoriler', href: '/admin/categories', icon: Tag }
        ]
    },
    {
        title: 'Diğer',
        items: [
            { name: 'Müşteriler', href: '/admin/customers', icon: Users },
            { name: 'Raporlar', href: '/admin/reports', icon: BarChart3 },
            { name: 'Ayarlar', href: '/admin/settings', icon: Settings }
        ]
    }
]

function isActive(pathname: string, href: string) {
    return href === '/admin' ? pathname === '/admin' : pathname === href || pathname.startsWith(href + '/')
}

function NavContent({ pathname, user, onNavigate }: { pathname: string; user: { name?: string; email?: string } | null; onNavigate?: () => void }) {
    const logout = () => {
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        window.location.href = '/login'
    }
    return (
        <div className="flex h-full flex-col">
            <Link href="/admin" onClick={onNavigate} className="flex items-center gap-3 px-5 py-5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
                    <GraduationCap className="h-5 w-5" />
                </span>
                <span className="leading-tight">
                    <span className="block text-[15px] font-semibold text-slate-900">Yönetim Paneli</span>
                    <span className="block text-xs text-slate-500">Levent Okulları</span>
                </span>
            </Link>

            <nav className="flex-1 space-y-6 overflow-y-auto px-3 pb-4 pt-2">
                {groups.map((g, i) => (
                    <div key={i}>
                        {g.title && <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.title}</p>}
                        <ul className="space-y-0.5">
                            {g.items.map(item => {
                                const active = isActive(pathname, item.href)
                                const Icon = item.icon
                                return (
                                    <li key={item.href}>
                                        <Link
                                            href={item.href}
                                            onClick={onNavigate}
                                            className={cx(
                                                'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                                                active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                                            )}
                                        >
                                            <Icon className={cx('h-[18px] w-[18px]', active ? 'text-white' : 'text-slate-400')} />
                                            {item.name}
                                        </Link>
                                    </li>
                                )
                            })}
                        </ul>
                    </div>
                ))}
            </nav>

            <div className="border-t border-slate-100 p-3">
                <a href="/" target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
                    <ExternalLink className="h-[18px] w-[18px] text-slate-400" /> Siteyi görüntüle
                </a>
                <div className="mt-2 flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-sm font-semibold text-slate-700 ring-1 ring-slate-200">
                        {(user?.name || user?.email || 'A').charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-900">{user?.name || 'Yönetici'}</p>
                        <p className="truncate text-xs text-slate-500">{user?.email}</p>
                    </div>
                    <button onClick={logout} title="Çıkış yap" aria-label="Çıkış yap" className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700">
                        <LogOut className="h-4 w-4" />
                    </button>
                </div>
            </div>
        </div>
    )
}

export default function AdminSidebar() {
    const pathname = usePathname() || '/admin'
    const [open, setOpen] = useState(false)
    const [user, setUser] = useState<{ name?: string; email?: string } | null>(null)

    useEffect(() => {
        try { setUser(JSON.parse(localStorage.getItem('user') || 'null')) } catch { }
    }, [])
    useEffect(() => { setOpen(false) }, [pathname])
    useEffect(() => {
        document.body.style.overflow = open ? 'hidden' : ''
        return () => { document.body.style.overflow = '' }
    }, [open])

    const current = groups.flatMap(g => g.items).find(i => isActive(pathname, i.href))

    return (
        <>
            {/* Masaüstü */}
            <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-slate-200/80 bg-white lg:block">
                <NavContent pathname={pathname} user={user} />
            </aside>

            {/* Mobil üst çubuk */}
            <header className="fixed inset-x-0 top-0 z-40 flex h-14 items-center gap-3 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur lg:hidden">
                <button onClick={() => setOpen(true)} className="-ml-2 rounded-lg p-2 text-slate-600 hover:bg-slate-100" aria-label="Menüyü aç">
                    <Menu className="h-5 w-5" />
                </button>
                <span className="font-semibold text-slate-900">{current?.name || 'Yönetim Paneli'}</span>
            </header>

            {/* Mobil menü */}
            {open && (
                <div className="fixed inset-0 z-50 lg:hidden">
                    <div className="absolute inset-0 bg-slate-900/30 backdrop-blur-[2px]" onClick={() => setOpen(false)} />
                    <aside className="absolute inset-y-0 left-0 w-72 bg-white shadow-2xl animate-[adminFade_.15s_ease-out]">
                        <button onClick={() => setOpen(false)} className="absolute right-3 top-5 rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label="Menüyü kapat">
                            <X className="h-5 w-5" />
                        </button>
                        <NavContent pathname={pathname} user={user} onNavigate={() => setOpen(false)} />
                    </aside>
                </div>
            )}
        </>
    )
}
