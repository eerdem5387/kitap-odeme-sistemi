'use client'

/**
 * Admin paneli ortak arayüz bileşenleri. Her iki sitede aynı dosya kullanılır.
 * Tasarım dili: sakin gri zemin, beyaz kartlar, tek koyu ana renk, durumlar için yumuşak renkli rozetler.
 */

import { ReactNode, useEffect, useRef, useState, useCallback, ButtonHTMLAttributes, InputHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, Search, X, CheckCircle2, AlertTriangle, Info } from 'lucide-react'

export function cx(...c: (string | false | null | undefined)[]) {
    return c.filter(Boolean).join(' ')
}

/* ------------------------------------------------------------------ */
/* Veri yardımcıları                                                   */
/* ------------------------------------------------------------------ */

export class AdminFetchError extends Error {
    status: number
    constructor(message: string, status: number) {
        super(message)
        this.status = status
    }
}

/** Yetkili istek. Oturum düşmüşse giriş sayfasına yönlendirir. */
export async function adminFetch<T = any>(url: string, init: RequestInit = {}): Promise<T> {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
    const headers: Record<string, string> = { ...(init.headers as Record<string, string> || {}) }
    if (token) headers.Authorization = `Bearer ${token}`
    if (init.body && !(init.body instanceof FormData) && !headers['Content-Type']) headers['Content-Type'] = 'application/json'
    const res = await fetch(url, { ...init, headers, cache: 'no-store' })
    if (res.status === 401) {
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        window.location.href = `/login?redirect=${encodeURIComponent(window.location.pathname)}`
        throw new AdminFetchError('Oturum süresi doldu', 401)
    }
    const text = await res.text()
    let data: any = null
    try { data = text ? JSON.parse(text) : null } catch { data = text }
    if (!res.ok) throw new AdminFetchError((data && data.error) || 'İşlem başarısız oldu', res.status)
    return data as T
}

const tryWhole = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 })
const tryCents = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Kuruşu varsa iki hane, yoksa tam sayı: ₺25.998 / ₺24.191,95 */
export const formatTRY = (n: number) => {
    const v = n || 0
    return Math.abs(v - Math.round(v)) < 0.005 ? tryWhole.format(Math.round(v)) : tryCents.format(v)
}

export function formatDate(iso: string, withTime = true) {
    const d = new Date(iso)
    return d.toLocaleString('tr-TR', withTime
        ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'long', year: 'numeric' })
}

export function relativeTime(iso: string) {
    const diff = Date.now() - new Date(iso).getTime()
    const m = Math.round(diff / 60000)
    if (m < 1) return 'az önce'
    if (m < 60) return `${m} dk önce`
    const h = Math.round(m / 60)
    if (h < 24) return `${h} saat önce`
    const d = Math.round(h / 24)
    if (d < 7) return `${d} gün önce`
    return formatDate(iso, false)
}

export function dayLabel(iso: string) {
    const d = new Date(iso)
    const today = new Date()
    const y = new Date(); y.setDate(today.getDate() - 1)
    const same = (a: Date, b: Date) => a.toDateString() === b.toDateString()
    if (same(d, today)) return 'Bugün'
    if (same(d, y)) return 'Dün'
    return d.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: today.getFullYear() === d.getFullYear() ? undefined : 'numeric' })
}

/** Türkçe karakter duyarsız arama */
export function normalize(s: string) {
    return (s || '').toLocaleLowerCase('tr-TR')
        .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
}

export function downloadCsv(filename: string, rows: (string | number)[][]) {
    const csv = rows.map(r => r.map(c => {
        const s = String(c ?? '')
        return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }).join(';')).join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/* ------------------------------------------------------------------ */
/* Bildirim (toast)                                                    */
/* ------------------------------------------------------------------ */

type ToastTone = 'success' | 'error' | 'info'
interface ToastItem { id: number; message: string; tone: ToastTone }

export function toast(message: string, tone: ToastTone = 'success') {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent('admin-toast', { detail: { message, tone } }))
}

export function Toaster() {
    const [items, setItems] = useState<ToastItem[]>([])
    useEffect(() => {
        const onToast = (e: Event) => {
            const { message, tone } = (e as CustomEvent).detail
            const id = Date.now() + Math.random()
            setItems(list => [...list, { id, message, tone }])
            setTimeout(() => setItems(list => list.filter(t => t.id !== id)), tone === 'error' ? 6000 : 3500)
        }
        window.addEventListener('admin-toast', onToast)
        return () => window.removeEventListener('admin-toast', onToast)
    }, [])
    return (
        <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 w-[min(92vw,380px)]" aria-live="polite">
            {items.map(t => (
                <div key={t.id} className="flex items-start gap-3 rounded-xl bg-slate-900 text-white px-4 py-3 shadow-lg shadow-slate-900/20 animate-[adminIn_.18s_ease-out]">
                    {t.tone === 'success' && <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />}
                    {t.tone === 'error' && <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0" />}
                    {t.tone === 'info' && <Info className="h-5 w-5 text-sky-400 shrink-0" />}
                    <p className="text-sm leading-5">{t.message}</p>
                </div>
            ))}
        </div>
    )
}

/* ------------------------------------------------------------------ */
/* Temel bileşenler                                                    */
/* ------------------------------------------------------------------ */

export function PageHeader({ title, description, actions, back }: { title: string; description?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
    return (
        <div className="mb-6">
            {back && <div className="mb-3">{back}</div>}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
                    {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
                </div>
                {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
            </div>
        </div>
    )
}

export function Card({ children, className, padded = true }: { children: ReactNode; className?: string; padded?: boolean }) {
    return <div className={cx('rounded-2xl border border-slate-200/80 bg-white', padded && 'p-5', className)}>{children}</div>
}

export function SectionTitle({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
    return (
        <div className="mb-4 flex items-start justify-between gap-3">
            <div>
                <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
                {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
            </div>
            {action}
        </div>
    )
}

export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'gray' | 'violet'

const toneClasses: Record<Tone, string> = {
    green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
    amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
    red: 'bg-rose-50 text-rose-700 ring-rose-600/15',
    blue: 'bg-sky-50 text-sky-700 ring-sky-600/15',
    gray: 'bg-slate-100 text-slate-600 ring-slate-500/10',
    violet: 'bg-violet-50 text-violet-700 ring-violet-600/15'
}
const dotClasses: Record<Tone, string> = {
    green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-rose-500', blue: 'bg-sky-500', gray: 'bg-slate-400', violet: 'bg-violet-500'
}

export function Badge({ tone = 'gray', children, dot = true, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
    return (
        <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', toneClasses[tone], className)}>
            {dot && <span className={cx('h-1.5 w-1.5 rounded-full', dotClasses[tone])} />}
            {children}
        </span>
    )
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
const buttonVariants: Record<ButtonVariant, string> = {
    primary: 'bg-slate-900 text-white hover:bg-slate-800 shadow-sm',
    secondary: 'bg-white text-slate-700 ring-1 ring-inset ring-slate-200 hover:bg-slate-50 shadow-sm',
    ghost: 'text-slate-600 hover:bg-slate-100',
    danger: 'bg-rose-600 text-white hover:bg-rose-700 shadow-sm',
    success: 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm'
}

export function Button({ variant = 'secondary', size = 'md', loading, icon, children, className, disabled, ...rest }:
    ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode }) {
    return (
        <button
            {...rest}
            disabled={disabled || loading}
            className={cx(
                'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 disabled:cursor-not-allowed disabled:opacity-50',
                size === 'sm' ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm',
                buttonVariants[variant],
                className
            )}
        >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
            {children}
        </button>
    )
}

export function SearchInput({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
    return (
        <div className={cx('relative', className)}>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
                value={value}
                onChange={e => onChange(e.target.value)}
                placeholder={placeholder || 'Ara...'}
                className="h-10 w-full rounded-lg border-0 bg-white pl-9 pr-9 text-sm text-slate-900 ring-1 ring-inset ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-slate-900/20"
            />
            {value && (
                <button onClick={() => onChange('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600" aria-label="Temizle">
                    <X className="h-4 w-4" />
                </button>
            )}
        </div>
    )
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
    return (
        <div className="-mx-1 overflow-x-auto px-1">
            <div className="inline-flex gap-1 rounded-xl bg-slate-100 p-1">
                {options.map(o => (
                    <button
                        key={o.value}
                        onClick={() => onChange(o.value)}
                        className={cx(
                            'flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-all',
                            value === o.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                        )}
                    >
                        {o.label}
                        {o.count !== undefined && (
                            <span className={cx('rounded-md px-1.5 text-xs tabular-nums', value === o.value ? 'bg-slate-100 text-slate-700' : 'text-slate-400')}>{o.count}</span>
                        )}
                    </button>
                ))}
            </div>
        </div>
    )
}

export function StatCard({ label, value, hint, tone, icon, onClick, active }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone; icon?: ReactNode; onClick?: () => void; active?: boolean }) {
    const Comp: any = onClick ? 'button' : 'div'
    return (
        <Comp
            onClick={onClick}
            className={cx(
                'rounded-2xl border bg-white p-4 text-left transition-all',
                active ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200/80',
                onClick && 'hover:border-slate-300 hover:shadow-sm'
            )}
        >
            <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-medium text-slate-500">{label}</p>
                {icon && <span className={cx('rounded-lg p-1.5', tone ? toneClasses[tone] : 'bg-slate-100 text-slate-500')}>{icon}</span>}
            </div>
            <p className="mt-2 truncate text-xl font-semibold tracking-tight text-slate-900 tabular-nums sm:text-2xl">{value}</p>
            {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
        </Comp>
    )
}

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
    return (
        <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            {icon && <div className="mb-4 rounded-2xl bg-slate-100 p-3 text-slate-400">{icon}</div>}
            <p className="font-medium text-slate-900">{title}</p>
            {description && <p className="mt-1 max-w-sm text-sm text-slate-500">{description}</p>}
            {action && <div className="mt-5">{action}</div>}
        </div>
    )
}

export function Skeleton({ className }: { className?: string }) {
    return <div className={cx('animate-pulse rounded-md bg-slate-200/70', className)} />
}

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
    return (
        <div className="divide-y divide-slate-100">
            {Array.from({ length: rows }).map((_, i) => (
                <div key={i} className="flex items-center gap-4 px-5 py-4">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-4 flex-1" />
                    <Skeleton className="h-4 w-20" />
                    <Skeleton className="h-5 w-24 rounded-full" />
                </div>
            ))}
        </div>
    )
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            disabled={disabled}
            onClick={() => onChange(!checked)}
            className={cx(
                'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 disabled:opacity-50',
                checked ? 'bg-emerald-500' : 'bg-slate-300'
            )}
        >
            <span className={cx('inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[22px]' : 'translate-x-0.5')} />
        </button>
    )
}

export function Field({ label, hint, error, children, required, className }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; required?: boolean; className?: string }) {
    return (
        <label className={cx('block', className)}>
            <span className="mb-1.5 block text-sm font-medium text-slate-700">
                {label}{required && <span className="text-rose-500"> *</span>}
            </span>
            {children}
            {error ? <span className="mt-1.5 block text-xs text-rose-600">{error}</span> : hint ? <span className="mt-1.5 block text-xs text-slate-500">{hint}</span> : null}
        </label>
    )
}

export const inputClass =
    'block w-full rounded-lg border-0 bg-white px-3 py-2.5 text-sm text-slate-900 ring-1 ring-inset ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-inset focus:ring-slate-900/25 disabled:bg-slate-50 disabled:text-slate-500'

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
    return <input {...props} className={cx(inputClass, props.className)} />
}

export function MoneyInput({ value, onChange, placeholder, className, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean }) {
    return (
        <div className={cx('relative', className)}>
            <input
                inputMode="decimal"
                autoFocus={autoFocus}
                value={value}
                placeholder={placeholder || '0'}
                onChange={e => onChange(e.target.value.replace(/[^0-9.,]/g, ''))}
                className={cx(inputClass, 'pr-8 tabular-nums')}
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">₺</span>
        </div>
    )
}

/* ------------------------------------------------------------------ */
/* Katmanlar: çekmece ve onay penceresi                               */
/* ------------------------------------------------------------------ */

function useEscape(open: boolean, onClose: () => void) {
    useEffect(() => {
        if (!open) return
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
        document.addEventListener('keydown', onKey)
        const prev = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
    }, [open, onClose])
}

function Portal({ children }: { children: ReactNode }) {
    const [mounted, setMounted] = useState(false)
    useEffect(() => setMounted(true), [])
    return mounted ? createPortal(children, document.body) : null
}

export function Drawer({ open, onClose, title, subtitle, children, footer, width = 'max-w-xl' }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
    useEscape(open, onClose)
    if (!open) return null
    return (
        <Portal>
            <div className="fixed inset-0 z-[90]">
                <div className="absolute inset-0 bg-slate-900/30 backdrop-blur-[2px] animate-[adminFade_.15s_ease-out]" onClick={onClose} />
                <aside className={cx('absolute inset-y-0 right-0 flex w-full flex-col bg-white shadow-2xl animate-[adminSlide_.22s_cubic-bezier(.2,.8,.2,1)]', width)}>
                    <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
                        <div className="min-w-0">
                            <div className="text-lg font-semibold text-slate-900">{title}</div>
                            {subtitle && <div className="mt-0.5 text-sm text-slate-500">{subtitle}</div>}
                        </div>
                        <button onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Kapat">
                            <X className="h-5 w-5" />
                        </button>
                    </header>
                    <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
                    {footer && <footer className="border-t border-slate-100 bg-slate-50/60 px-6 py-4">{footer}</footer>}
                </aside>
            </div>
        </Portal>
    )
}

export function Modal({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
    useEscape(open, onClose)
    if (!open) return null
    return (
        <Portal>
            <div className="fixed inset-0 z-[95] flex items-end justify-center p-4 sm:items-center">
                <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px] animate-[adminFade_.15s_ease-out]" onClick={onClose} />
                <div className="relative w-full max-w-md rounded-2xl bg-white shadow-2xl animate-[adminIn_.18s_ease-out]">
                    <div className="px-6 pt-6">
                        <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
                        <div className="mt-2 text-sm text-slate-600">{children}</div>
                    </div>
                    <div className="mt-6 flex justify-end gap-2 rounded-b-2xl border-t border-slate-100 bg-slate-50/60 px-6 py-4">{footer}</div>
                </div>
            </div>
        </Portal>
    )
}

/** Onay penceresi: const confirm = useConfirm(); if (await confirm({...})) ... */
export function useConfirm() {
    const [state, setState] = useState<null | { title: string; message: ReactNode; confirmLabel?: string; tone?: 'danger' | 'primary' | 'success'; resolve: (v: boolean) => void }>(null)
    const confirm = useCallback((opts: { title: string; message: ReactNode; confirmLabel?: string; tone?: 'danger' | 'primary' | 'success' }) =>
        new Promise<boolean>(resolve => setState({ ...opts, resolve })), [])
    const close = (v: boolean) => { state?.resolve(v); setState(null) }
    const dialog = (
        <Modal open={!!state} onClose={() => close(false)} title={state?.title || ''}
            footer={<>
                <Button onClick={() => close(false)}>Vazgeç</Button>
                <Button variant={state?.tone || 'primary'} onClick={() => close(true)}>{state?.confirmLabel || 'Onayla'}</Button>
            </>}>
            {state?.message}
        </Modal>
    )
    return { confirm, dialog }
}

/** Sayfanın altında "daha fazla göster" ile kademeli liste */
export function useIncremental<T>(items: T[], step = 50) {
    const [limit, setLimit] = useState(step)
    const key = useRef(items)
    useEffect(() => {
        if (key.current !== items) { key.current = items; setLimit(step) }
    }, [items, step])
    return { visible: items.slice(0, limit), hasMore: items.length > limit, more: () => setLimit(l => l + step), remaining: Math.max(items.length - limit, 0) }
}
