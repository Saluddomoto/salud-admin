'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { fetchMyProfile, fetchMessages } from '@/lib/db'

type NavItem = { href: string; label: string; icon: ReactNode; badge?: number; adminOnly?: boolean; executiveOnly?: boolean; subsidyViewerOnly?: boolean; external?: boolean }

// 会社の共有フォルダ（社内ノウハウ・資料）
const DRIVE_FOLDER_URL = 'https://drive.google.com/drive/folders/1lQOdZcEqPYtcYgGD8npWZ0X970ZoR_VO'
// 営業・経営分析レポート（毎週月曜9時頃に自動更新されるArtifact）
const ANALYSIS_REPORT_URL = 'https://claude.ai/code/artifact/136bb715-388d-46c8-9e9a-3a69a75f34bd'

import { SUBSIDY_REVENUE_VIEWER_IDS } from '@/lib/subsidyViewers'

const NAV_ITEMS: NavItem[] = [
  {
    href: '/',
    label: 'ダッシュボード',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    ),
  },
  {
    href: '/customers',
    label: '顧客管理',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
    ),
  },
  {
    href: '/projects',
    label: '案件進捗管理',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
    ),
  },
  {
    href: '/projects?view=result_report',
    label: '実績報告サポート',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
    ),
  },
  {
    href: '/projects?view=zestas_billing',
    label: 'ゼスタス請求リスト',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />
    ),
  },
  {
    href: '/subsidies',
    label: '補助金管理',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    ),
  },
  {
    href: '/tasks',
    label: 'タスク管理',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    ),
  },
  {
    href: '/inbox',
    label: '受信トレイ',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
    ),
  },
  {
    href: '/line-records',
    label: 'LINE記録（スコアマン）',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
    ),
  },
  {
    href: '/schedule',
    label: 'スケジュール',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
    ),
  },
  {
    href: '/performance',
    label: '実績',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    ),
  },
  {
    href: '/minutes',
    label: '議事録',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    ),
  },
  {
    href: '/organization',
    label: '組織図',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 4h6v5H9zM3 15h6v5H3zM15 15h6v5h-6zM12 9v3m-6 3v-3h12v3" />
    ),
  },
  {
    href: '/knowhow',
    label: 'ノウハウノート',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.746 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
    ),
  },
  {
    href: '/new-business',
    label: '新規事業',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
    ),
  },
  {
    href: '/monthly-reports',
    label: '役員月報',
    executiveOnly: true,
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
    ),
  },
  {
    href: '/revenue',
    label: '売上管理',
    adminOnly: true,
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 19v-6a2 2 0 012-2h2a2 2 0 012 2v6m-9 0h14a1 1 0 001-1V7.828a1 1 0 00-.293-.707l-4.828-4.828A1 1 0 0012.172 2H5a1 1 0 00-1 1v15a1 1 0 001 1z" />
    ),
  },
  {
    href: '/subsidy-revenue',
    label: '補助金事業の売上',
    subsidyViewerOnly: true,
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 19v-6a2 2 0 012-2h2a2 2 0 012 2v6m-9 0h14a1 1 0 001-1V7.828a1 1 0 00-.293-.707l-4.828-4.828A1 1 0 0012.172 2H5a1 1 0 00-1 1v15a1 1 0 001 1z" />
    ),
  },
  {
    href: '/contracts',
    label: '契約書作成',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12h6m-6 4h3m-3-8h6M5 5h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2z" />
    ),
  },
  {
    href: '/invoices',
    label: '請求書発行',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12h6m-6 3h4m-7 5h8a2 2 0 002-2V6.828a2 2 0 00-.586-1.414l-2.828-2.828A2 2 0 0012.172 2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
    ),
  },
  {
    href: '/agencies',
    label: '代理店管理',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6M9 11h.01M15 11h.01M9 7h.01M15 7h.01" />
    ),
  },
  {
    href: '/inquiries',
    label: '問い合わせ・流入',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    ),
  },
  {
    href: '/manual',
    label: 'マニュアル',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.746 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
    ),
  },
  {
    href: DRIVE_FOLDER_URL,
    label: '社内フォルダ',
    external: true,
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
    ),
  },
  {
    href: 'https://hojokin-kanri-system.vercel.app/dashboard',
    label: '補助金申請管理',
    external: true,
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12h6m-6 4h3m-3-8h6M5 5h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2z" />
    ),
  },
  {
    href: '/jizokuka-pilot',
    label: '持続化パイロット（テスト）',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 12h6m-6 4h3m-6-9h9a2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V7a2 2 0 012-2z" />
    ),
  },
  {
    href: ANALYSIS_REPORT_URL,
    label: '営業・経営分析レポート',
    adminOnly: true,
    external: true,
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M9 19v-6a2 2 0 012-2h2a2 2 0 012 2v6m-9 0h14a1 1 0 001-1V7.828a1 1 0 00-.293-.707l-4.828-4.828A1 1 0 0012.172 2H5a1 1 0 00-1 1v15a1 1 0 001 1z" />
    ),
  },
  {
    href: '/settings',
    label: '設定',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
    ),
  },
]

const ORDER_KEY = 'sidebar_order'
const LONG_PRESS_MS = 450

/** 保存した順に並べ替える。保存後に増えたメニューは後ろに付く */
function sortByOrder(items: NavItem[], order: string[]) {
  const rank = (href: string) => {
    const i = order.indexOf(href)
    return i < 0 ? order.length : i
  }
  return [...items].sort((a, b) => rank(a.href) - rank(b.href))
}

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname()
  const { user, role, signOut } = useAuth()
  const [isExecutive, setIsExecutive] = useState(false)
  const [inboxBadge, setInboxBadge] = useState(0)
  // デスクトップでサイドバーを折りたたみ、メイン画面を広く使えるようにする（好みをlocalStorageに保存）
  const [collapsed, setCollapsed] = useState(false)

  // メニューは長押しして動かすと並べ替えられる（順番はこのブラウザに保存）
  const [order, setOrder] = useState<string[]>([])
  const [dragging, setDragging] = useState<string | null>(null)
  const press = useRef<{ timer: number; x: number; y: number } | null>(null)
  const suppressClick = useRef(false)

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }

  const startPress = (href: string, e: React.PointerEvent) => {
    if (e.button !== 0) return
    cancelPress()
    suppressClick.current = false
    press.current = {
      x: e.clientX,
      y: e.clientY,
      timer: window.setTimeout(() => {
        suppressClick.current = true // 並べ替えのあとにページが移動しないようにする
        setDragging(href)
      }, LONG_PRESS_MS),
    }
  }

  // 長押し前に指が動いたときは、スクロールとみなして並べ替えを始めない
  const movePress = (e: React.PointerEvent) => {
    const p = press.current
    if (p && !dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) cancelPress()
  }

  useEffect(() => {
    if (!dragging) return
    const move = (e: PointerEvent) => {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-nav]')?.getAttribute('data-nav')
      if (!target || target === dragging) return
      setOrder(prev => {
        const all = sortByOrder(NAV_ITEMS, prev).map(i => i.href)
        const to = all.indexOf(target)
        all.splice(all.indexOf(dragging), 1)
        all.splice(to, 0, dragging)
        return all
      })
    }
    const end = () => {
      setDragging(null)
      setOrder(prev => {
        localStorage.setItem(ORDER_KEY, JSON.stringify(prev))
        return prev
      })
    }
    const stopScroll = (e: TouchEvent) => e.preventDefault()
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('touchmove', stopScroll, { passive: false })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('touchmove', stopScroll)
    }
  }, [dragging])

  const resetOrder = () => {
    localStorage.removeItem(ORDER_KEY)
    setOrder([])
  }

  useEffect(() => {
    try {
      setOrder(JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]'))
    } catch {
      setOrder([])
    }
  }, [])

  useEffect(() => {
    fetchMyProfile().then(p => setIsExecutive(p?.is_executive === true)).catch(() => setIsExecutive(false))
    // 受信トレイの「要返信」件数（未対応と同じ集計方法を /inbox と共有）
    fetchMessages()
      .then(msgs => setInboxBadge(msgs.filter(m => m.needs_reply).length))
      .catch(() => setInboxBadge(0))
    setCollapsed(localStorage.getItem('sidebar_collapsed') === '1')
  }, [])

  const toggleCollapsed = () => {
    setCollapsed(prev => {
      const next = !prev
      localStorage.setItem('sidebar_collapsed', next ? '1' : '0')
      return next
    })
  }

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href)

  return (
    <>
      {/* モバイル用オーバーレイ */}
      {open && (
        <div className="fixed inset-0 z-30 bg-slate-900/40 md:hidden" onClick={onClose} />
      )}

      <aside
        className={`
          fixed inset-y-0 left-0 z-40 flex h-screen flex-col border-r border-slate-100 bg-white
          transition-all duration-200 md:relative md:translate-x-0
          ${open ? 'translate-x-0' : '-translate-x-full'}
          ${collapsed ? 'md:w-16' : 'w-56'}
        `}
      >
        {/* サイドバー開閉トグル（デスクトップのみ） */}
        <button
          onClick={toggleCollapsed}
          title={collapsed ? 'サイドバーを開く' : 'サイドバーを閉じる'}
          className="absolute -right-3 top-8 z-50 hidden h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 shadow-sm hover:text-slate-600 md:flex"
        >
          <svg className={`h-3.5 w-3.5 transition-transform ${collapsed ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        {/* Logo */}
        <Link href="/" onClick={onClose} className="flex items-center gap-3 px-4 py-5 border-b border-slate-100 hover:bg-slate-50">
          <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-brand-600">
            <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 leading-none">Salud</p>
              <p className="text-xs text-slate-400 mt-0.5">管理システム</p>
            </div>
          )}
        </Link>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5">
          {sortByOrder(NAV_ITEMS, order).filter(item =>
            (!item.adminOnly || role === 'admin') &&
            (!item.executiveOnly || isExecutive) &&
            (!item.subsidyViewerOnly || role === 'admin' || SUBSIDY_REVENUE_VIEWER_IDS.includes(user?.id ?? ''))
          ).map(item => {
            const badge = item.href === '/inbox' ? inboxBadge : item.badge
            const className = `
              relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors
              select-none [-webkit-touch-callout:none]
              ${collapsed ? 'md:justify-center md:px-0' : ''}
              ${dragging === item.href ? 'cursor-grabbing ring-2 ring-brand-600 shadow-md' : ''}
              ${!item.external && isActive(item.href)
                ? 'bg-brand-50 text-brand-700'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}
            `
            const inner = (
              <>
                <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  {item.icon}
                </svg>
                <span className={`flex-1 ${collapsed ? 'md:hidden' : ''}`}>{item.label}</span>
                {item.external && (
                  <svg className={`w-3.5 h-3.5 flex-shrink-0 text-slate-300 ${collapsed ? 'md:hidden' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                  </svg>
                )}
                {!!badge && (
                  <>
                    <span className={`bg-rose-500 text-white text-xs px-1.5 py-0.5 rounded-full leading-none ${collapsed ? 'md:hidden' : ''}`}>
                      {badge}
                    </span>
                    {collapsed && (
                      <span className="absolute right-1 top-1 hidden h-2 w-2 rounded-full bg-rose-500 md:block" />
                    )}
                  </>
                )}
              </>
            )
            const dragProps = {
              'data-nav': item.href,
              draggable: false,
              onPointerDown: (e: React.PointerEvent) => startPress(item.href, e),
              onPointerMove: movePress,
              onPointerUp: cancelPress,
              onPointerLeave: () => { if (!dragging) cancelPress() },
              onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
              onClick: (e: React.MouseEvent) => {
                if (suppressClick.current) { e.preventDefault(); suppressClick.current = false; return }
                onClose()
              },
            }
            return item.external ? (
              <a key={item.href} href={item.href} target="_blank" rel="noopener noreferrer"
                {...dragProps} className={className} title={collapsed ? item.label : undefined}>
                {inner}
              </a>
            ) : (
              <Link key={item.href} href={item.href} {...dragProps} className={className} title={collapsed ? item.label : undefined}>
                {inner}
              </Link>
            )
          })}
          {order.length > 0 && !collapsed && (
            <button type="button" onClick={resetOrder} className="w-full px-3 py-2 text-left text-xs text-slate-400 hover:text-slate-600">
              メニューの順番を元に戻す
            </button>
          )}
        </nav>

        {/* User */}
        <div className="border-t border-slate-100 p-3">
          <div className={`flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-slate-50 ${collapsed ? 'md:justify-center md:px-0' : ''}`}>
            <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-brand-100 text-brand-700 text-sm font-bold">
              {user?.email?.[0]?.toUpperCase() ?? '?'}
            </div>
            <div className={`flex-1 min-w-0 ${collapsed ? 'md:hidden' : ''}`}>
              <p className="text-xs font-semibold text-slate-800 truncate">{user?.email}</p>
            </div>
            <button
              onClick={signOut}
              title="ログアウト"
              className={`text-slate-400 hover:text-slate-600 transition-colors ${collapsed ? 'md:hidden' : ''}`}
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
            </button>
          </div>
        </div>
      </aside>
    </>
  )
}
