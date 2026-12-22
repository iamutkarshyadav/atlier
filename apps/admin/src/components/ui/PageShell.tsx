'use client'

import React from 'react'

export function PageShell({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={`space-y-5 max-w-[1600px] mx-auto pb-16 ${className}`}>
      {children}
    </div>
  )
}

export function PageHeader({
  title,
  description,
  badge,
  actions,
}: {
  title: string
  description?: string
  badge?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-chrome-800">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100 leading-tight">
            {title}
          </h1>
          {badge}
        </div>
        {description && (
          <p className="text-xs text-zinc-400 max-w-3xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </div>
  )
}

export interface PageTabItem<T extends string = string> {
  id: T
  label: string
  count?: number
  icon?: React.ComponentType<{ className?: string }>
}

export function PageTabs<T extends string>({
  tabs,
  activeId,
  onChange,
}: {
  tabs: Array<PageTabItem<T>>
  activeId: T
  onChange: (id: T) => void
}) {
  return (
    <div
      role="tablist"
      className="flex items-center gap-1 border-b border-chrome-800 overflow-x-auto"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon
        const active = activeId === tab.id
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`whitespace-nowrap shrink-0 inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors -mb-px ${
              active
                ? 'border-emerald-500 text-zinc-100 font-semibold'
                : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:border-chrome-700'
            }`}
          >
            {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-3xs tabular-nums leading-none ${
                  active
                    ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-700/60'
                    : 'bg-chrome-850 text-zinc-400 border border-chrome-800'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function SectionCard({
  title,
  description,
  actions,
  children,
  className = '',
}: {
  title?: string
  description?: string
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section
      className={`bg-chrome-900 border border-chrome-800 rounded-lg overflow-hidden ${className}`}
    >
      {(title || actions) && (
        <div className="px-4 py-3 border-b border-chrome-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            {title && (
              <h2 className="text-xs font-semibold text-zinc-100">{title}</h2>
            )}
            {description && (
              <p className="text-3xs text-zinc-400 mt-0.5">{description}</p>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  )
}

export function StatCard({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string
  value: React.ReactNode
  hint?: string
  tone?: 'neutral' | 'emerald' | 'amber' | 'rose'
}) {
  const valueTone =
    tone === 'emerald'
      ? 'text-emerald-400'
      : tone === 'amber'
        ? 'text-amber-400'
        : tone === 'rose'
          ? 'text-rose-400'
          : 'text-zinc-100'

  return (
    <div className="bg-chrome-900 border border-chrome-800 rounded-lg p-4 space-y-1">
      <div className="text-3xs font-medium text-zinc-400">{label}</div>
      <div className={`text-lg font-semibold tabular-nums leading-tight ${valueTone}`}>
        {value}
      </div>
      {hint && <div className="text-3xs text-zinc-500">{hint}</div>}
    </div>
  )
}
