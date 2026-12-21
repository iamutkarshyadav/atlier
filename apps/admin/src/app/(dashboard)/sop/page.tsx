'use client'

import React, { Suspense, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  BookOpen,
  Search,
  CheckCircle2,
  Circle,
  ExternalLink,
  Lightbulb,
  AlertTriangle,
  Sparkles,
  Clock,
  ArrowRight,
  ArrowLeft,
  RotateCcw,
  Printer,
  HelpCircle,
  ListChecks,
  Compass,
  BookMarked,
  ShieldCheck,
  Rocket,
  ChevronDown,
  Menu,
  X,
  Sun,
  Sunset,
  MoonStar,
  GitBranch,
} from 'lucide-react'
import { SystemFlowMap } from '@/components/sop/SystemFlowMap'
import {
  SOP_CATEGORIES,
  SOP_GUIDES,
  SOP_GLOSSARY,
  FIRST_TIME_SETUP_IDS,
  type SopGuide,
  type SopCategoryId,
} from '@/lib/sopData'

const STORAGE_KEY = 'maison_tg_sop_progress_v1'

type ViewMode = 'guides' | 'flow' | 'journey' | 'glossary'
type ReadingStyle = 'simple' | 'quick'

function difficultyStyle(diff: SopGuide['difficulty']): string {
  switch (diff) {
    case 'Easy':
      return 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
    case 'Medium':
      return 'bg-amber-950/60 text-amber-300 border-amber-700/60'
    case 'Careful':
      return 'bg-rose-950/60 text-rose-300 border-rose-700/60'
  }
}

export default function SopManualPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs font-mono text-zinc-500">Loading interactive SOP manual...</div>
      }
    >
      <SopManualContent />
    </Suspense>
  )
}

function SopManualContent() {
  const searchParams = useSearchParams()
  const initialGuideParam = searchParams?.get('guide')

  const [viewMode, setViewMode] = useState<ViewMode>('guides')
  const [readingStyle, setReadingStyle] = useState<ReadingStyle>('simple')
  const [activeGuideId, setActiveGuideId] = useState<string>(() => {
    if (initialGuideParam && SOP_GUIDES.some((g) => g.id === initialGuideParam)) {
      return initialGuideParam
    }
    return SOP_GUIDES[0]!.id
  })
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<SopCategoryId | 'all'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [glossaryQuery, setGlossaryQuery] = useState('')
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({})
  const [confirmReset, setConfirmReset] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  // Hydrate saved checklist progress from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          setCheckedSteps(parsed)
        }
      }
    } catch {
      // Ignore storage read errors
    }
  }, [])

  // Sync deep-linked ?guide=...
  useEffect(() => {
    if (initialGuideParam && SOP_GUIDES.some((g) => g.id === initialGuideParam)) {
      setActiveGuideId(initialGuideParam)
      setViewMode('guides')
    }
  }, [initialGuideParam])

  const persistProgress = (next: Record<string, boolean>) => {
    setCheckedSteps(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage quota errors
    }
  }

  const toggleStep = (stepId: string) => {
    const next = { ...checkedSteps, [stepId]: !checkedSteps[stepId] }
    persistProgress(next)
  }

  const markGuideAll = (guide: SopGuide, value: boolean) => {
    const next = { ...checkedSteps }
    for (const step of guide.steps) {
      next[step.id] = value
    }
    persistProgress(next)
  }

  const handleResetProgress = () => {
    persistProgress({})
    setConfirmReset(false)
  }

  const openGuide = (guideId: string) => {
    setActiveGuideId(guideId)
    setViewMode('guides')
    setMobileNavOpen(false)
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  // Global stats
  const totalSteps = useMemo(
    () => SOP_GUIDES.reduce((acc, g) => acc + g.steps.length, 0),
    []
  )
  const completedSteps = useMemo(
    () =>
      SOP_GUIDES.reduce(
        (acc, g) => acc + g.steps.filter((s) => Boolean(checkedSteps[s.id])).length,
        0
      ),
    [checkedSteps]
  )
  const overallPercent = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0

  const getGuideProgress = (guide: SopGuide) => {
    const done = guide.steps.filter((s) => Boolean(checkedSteps[s.id])).length
    const total = guide.steps.length
    const percent = total > 0 ? Math.round((done / total) * 100) : 0
    return { done, total, percent, isComplete: total > 0 && done === total }
  }

  // Search & filter guides
  const filteredGuides = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return SOP_GUIDES.filter((g) => {
      if (activeCategoryFilter !== 'all' && g.category !== activeCategoryFilter) return false
      if (!q) return true
      const haystack = [
        g.title,
        g.shortTitle,
        g.summary,
        g.analogy,
        g.route,
        ...g.keywords,
        ...g.steps.map((s) => `${s.title} ${s.action} ${s.whereToClick || ''}`),
        ...g.faqs.map((f) => `${f.question} ${f.answer}`),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [searchQuery, activeCategoryFilter])

  const groupedGuides = useMemo(() => {
    return SOP_CATEGORIES.map((cat) => ({
      ...cat,
      guides: filteredGuides.filter((g) => g.category === cat.id),
    })).filter((grp) => grp.guides.length > 0)
  }, [filteredGuides])

  const activeGuide = useMemo(
    () => SOP_GUIDES.find((g) => g.id === activeGuideId) || SOP_GUIDES[0]!,
    [activeGuideId]
  )
  const activeGuideIdx = useMemo(
    () => SOP_GUIDES.findIndex((g) => g.id === activeGuide.id),
    [activeGuide.id]
  )
  const prevGuide = activeGuideIdx > 0 ? SOP_GUIDES[activeGuideIdx - 1] : null
  const nextGuide =
    activeGuideIdx >= 0 && activeGuideIdx < SOP_GUIDES.length - 1
      ? SOP_GUIDES[activeGuideIdx + 1]
      : null
  const suggestedNextGuide = activeGuide.nextGuideId
    ? SOP_GUIDES.find((g) => g.id === activeGuide.nextGuideId) || nextGuide
    : nextGuide
  const activeProgress = getGuideProgress(activeGuide)

  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase()
    if (!q) return SOP_GLOSSARY
    return SOP_GLOSSARY.filter(
      (item) =>
        item.term.toLowerCase().includes(q) ||
        item.fullName.toLowerCase().includes(q) ||
        item.simpleMeaning.toLowerCase().includes(q) ||
        item.example.toLowerCase().includes(q)
    )
  }, [glossaryQuery])

  const journeyGuides = useMemo(
    () =>
      FIRST_TIME_SETUP_IDS.map((id) => SOP_GUIDES.find((g) => g.id === id)).filter(
        (g): g is SopGuide => Boolean(g)
      ),
    []
  )
  const journeyDoneCount = useMemo(
    () => journeyGuides.filter((g) => getGuideProgress(g).isComplete).length,
    [journeyGuides, checkedSteps]
  )

  return (
    <div className="space-y-4 font-mono pb-16">
      {/* Hero Header */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-7 h-7 bg-emerald-950/70 border border-emerald-700/60 text-emerald-400">
                <BookOpen className="w-4 h-4" />
              </span>
              <h1 className="text-base sm:text-lg font-bold text-zinc-100 tracking-tight">
                Interactive SOP Manual &amp; Playbook
              </h1>
              <span className="text-3xs uppercase px-2 py-0.5 bg-cyan-950/60 text-cyan-300 border border-cyan-700/60 font-semibold">
                {SOP_GUIDES.length} Guides
              </span>
            </div>
            <p className="text-xs text-zinc-400 font-sans max-w-2xl">
              Clear, step-by-step operational guides — from adding your very first store &amp; vendor to publishing items, paying suppliers under MSME 43B(h), and filing GST.
            </p>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={() => setViewMode('flow')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs border transition-colors ${
                viewMode === 'flow'
                  ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold'
                  : 'bg-chrome-950 text-zinc-400 border-chrome-800 hover:text-zinc-100'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              How Everything Connects
            </button>
            <button
              type="button"
              onClick={() => setViewMode('journey')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-zinc-950 transition-colors"
            >
              <Rocket className="w-3.5 h-3.5" />
              Start First-Time Setup
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-2xs bg-chrome-950 hover:bg-chrome-850 text-zinc-200 border border-chrome-750 transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / PDF
            </button>
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-2xs bg-chrome-950 hover:bg-chrome-850 text-zinc-400 hover:text-zinc-200 border border-chrome-800 transition-colors"
                title="Clear all saved checkmarks"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 px-2 py-1 text-2xs bg-rose-950/60 border border-rose-800/70 text-rose-200">
                <span>Clear all ticks?</span>
                <button
                  type="button"
                  onClick={handleResetProgress}
                  className="px-1.5 py-0.5 bg-rose-600 hover:bg-rose-500 text-white font-semibold"
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-1.5 py-0.5 bg-chrome-900 text-zinc-300 border border-chrome-700"
                >
                  No
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Mode bar & Overall Progress */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-chrome-800 print:hidden">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setViewMode('guides')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs border transition-colors ${
                viewMode === 'guides'
                  ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold'
                  : 'bg-chrome-950 text-zinc-400 border-chrome-800 hover:text-zinc-100'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              All Module Guides
            </button>
            <button
              type="button"
              onClick={() => setViewMode('flow')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs border transition-colors ${
                viewMode === 'flow'
                  ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold'
                  : 'bg-chrome-950 text-zinc-400 border-chrome-800 hover:text-zinc-100'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              How Everything Connects
            </button>
            <button
              type="button"
              onClick={() => setViewMode('journey')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs border transition-colors ${
                viewMode === 'journey'
                  ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold'
                  : 'bg-chrome-950 text-zinc-400 border-chrome-800 hover:text-zinc-100'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              Zero to First Sale ({journeyDoneCount}/{journeyGuides.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('glossary')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs border transition-colors ${
                viewMode === 'glossary'
                  ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold'
                  : 'bg-chrome-950 text-zinc-400 border-chrome-800 hover:text-zinc-100'
              }`}
            >
              <BookMarked className="w-3.5 h-3.5" />
              Plain-English Glossary ({SOP_GLOSSARY.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {viewMode === 'guides' && (
              <div className="inline-flex items-center border border-chrome-800 bg-chrome-950 p-0.5 text-3xs">
                <button
                  type="button"
                  onClick={() => setReadingStyle('simple')}
                  className={`px-2 py-1 transition-colors ${
                    readingStyle === 'simple'
                      ? 'bg-emerald-500/20 text-emerald-300 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Simple Mode
                </button>
                <button
                  type="button"
                  onClick={() => setReadingStyle('quick')}
                  className={`px-2 py-1 transition-colors ${
                    readingStyle === 'quick'
                      ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Quick Checklist
                </button>
              </div>
            )}

            <div className="flex items-center gap-2 min-w-[190px]">
              <div className="flex-1 h-2 bg-chrome-950 border border-chrome-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${overallPercent}%` }}
                />
              </div>
              <span className="text-2xs text-zinc-300 tabular-nums font-semibold whitespace-nowrap">
                {completedSteps}/{totalSteps} ({overallPercent}%)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ============================================================
          VIEW 0: INTERACTIVE DATA FLOW MAP
      ============================================================ */}
      {viewMode === 'flow' && <SystemFlowMap onOpenGuide={openGuide} />}

      {/* ============================================================
          VIEW 1: ZERO TO FIRST SALE INTERACTIVE JOURNEY
      ============================================================ */}
      {viewMode === 'journey' && (
        <div className="space-y-4">
          <div className="bg-chrome-900 border border-chrome-800 p-5 space-y-2">
            <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400" />
              Your Golden Path: Empty Store → First Live Sale
            </h2>
            <p className="text-xs text-zinc-400 font-sans">
              Follow these 7 numbered steps in exact order. Click any card to open its step-by-step interactive checklist, or click the module link to jump straight into the screen and do it!
            </p>
          </div>

          <FirstSaleFlowDiagram activeGuideId={activeGuideId} onSelectGuide={openGuide} />

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {journeyGuides.map((guide, index) => {
              const prog = getGuideProgress(guide)
              return (
                <div
                  key={guide.id}
                  className={`bg-chrome-900 border p-4 flex flex-col justify-between gap-4 transition-colors ${
                    prog.isComplete
                      ? 'border-emerald-700/70 bg-emerald-950/15'
                      : 'border-chrome-800 hover:border-chrome-700'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`inline-flex items-center justify-center w-8 h-8 text-sm font-bold border ${
                          prog.isComplete
                            ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                            : 'bg-chrome-950 text-zinc-100 border-chrome-750'
                        }`}
                      >
                        {prog.isComplete ? <CheckCircle2 className="w-4 h-4" /> : index + 1}
                      </span>
                      <span className="text-3xs text-zinc-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {guide.timeEstimate}
                      </span>
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-zinc-100">{guide.shortTitle}</h3>
                      <p className="text-xs text-zinc-400 font-sans mt-1 leading-relaxed">
                        {guide.summary}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex justify-between text-3xs text-zinc-400 tabular-nums">
                        <span>{prog.done} of {prog.total} steps done</span>
                        <span>{prog.percent}%</span>
                      </div>
                      <div className="h-1.5 bg-chrome-950 border border-chrome-800 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all duration-300"
                          style={{ width: `${prog.percent}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openGuide(guide.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-2xs font-semibold bg-zinc-100 hover:bg-white text-zinc-950 transition-colors"
                      >
                        {prog.isComplete ? 'Review Steps' : 'Open Guide'}
                        <ArrowRight className="w-3 h-3" />
                      </button>
                      <Link
                        href={guide.route}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-2xs bg-chrome-950 hover:bg-chrome-850 text-zinc-300 border border-chrome-750 transition-colors"
                        title={guide.routeLabel}
                      >
                        Go <ExternalLink className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          <DailyRoutineDiagram />
        </div>
      )}

      {/* ============================================================
          VIEW 2: PLAIN-ENGLISH GLOSSARY
      ============================================================ */}
      {viewMode === 'glossary' && (
        <div className="space-y-4">
          <div className="bg-chrome-900 border border-chrome-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <BookMarked className="w-4 h-4 text-cyan-400" />
                Glossary &amp; Key Terms
              </h2>
              <p className="text-xs text-zinc-400 font-sans mt-0.5">
                Quick definitions for WAC, GRN, IRN, ITC, MSME 43B(h), and other terms used across the platform.
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={glossaryQuery}
                onChange={(e) => setGlossaryQuery(e.target.value)}
                placeholder="Search e.g. WAC, GST, IRN..."
                className="w-full bg-chrome-950 border border-chrome-800 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredGlossary.map((entry) => (
              <div
                key={entry.term}
                className="bg-chrome-900 border border-chrome-800 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-bold text-emerald-400">{entry.term}</span>
                    <span className="text-3xs text-zinc-500 text-right">{entry.fullName}</span>
                  </div>
                  <p className="text-xs text-zinc-200 font-sans leading-relaxed">
                    {entry.simpleMeaning}
                  </p>
                  <div className="p-2 bg-chrome-950 border border-chrome-800 text-2xs text-zinc-400 font-sans">
                    <strong className="text-zinc-300 font-mono">Example:</strong> {entry.example}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openGuide(entry.relatedGuideId)}
                  className="inline-flex items-center gap-1 text-2xs text-cyan-400 hover:text-cyan-300 self-start"
                >
                  Open related guide <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>

          {filteredGlossary.length === 0 && (
            <div className="bg-chrome-900 border border-chrome-800 p-10 text-center text-xs text-zinc-500">
              No glossary terms match &quot;{glossaryQuery}&quot;.
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          VIEW 3: SPLIT GUIDE EXPLORER + INTERACTIVE READER
      ============================================================ */}
      {viewMode === 'guides' && (
        <div className="space-y-3">
          {/* Quick Category Pills + Mobile Menu Trigger */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 print:hidden">
            <button
              type="button"
              onClick={() => setMobileNavOpen(!mobileNavOpen)}
              className="lg:hidden shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-2xs bg-chrome-900 border border-chrome-800 text-zinc-200"
            >
              {mobileNavOpen ? <X className="w-3.5 h-3.5" /> : <Menu className="w-3.5 h-3.5" />}
              Guides
            </button>

            <button
              type="button"
              onClick={() => setActiveCategoryFilter('all')}
              className={`shrink-0 px-2.5 py-1 text-2xs border transition-colors ${
                activeCategoryFilter === 'all'
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-600/70 font-semibold'
                  : 'bg-chrome-900 text-zinc-400 border-chrome-800 hover:text-zinc-100'
              }`}
            >
              All ({SOP_GUIDES.length})
            </button>
            {SOP_CATEGORIES.map((cat) => {
              const count = SOP_GUIDES.filter((g) => g.category === cat.id).length
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategoryFilter(cat.id)}
                  className={`shrink-0 px-2.5 py-1 text-2xs border transition-colors whitespace-nowrap ${
                    activeCategoryFilter === cat.id
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-600/70 font-semibold'
                      : 'bg-chrome-900 text-zinc-400 border-chrome-800 hover:text-zinc-100'
                  }`}
                >
                  {cat.label} ({count})
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left Guide Navigator */}
            <aside
              className={`lg:col-span-4 xl:col-span-3 bg-chrome-900 border border-chrome-800 lg:sticky lg:top-4 max-h-[calc(100vh-8rem)] flex flex-col print:hidden ${
                mobileNavOpen ? 'block' : 'hidden lg:flex'
              }`}
            >
              <div className="p-3 border-b border-chrome-800 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search vendor, GST, QR, publish..."
                    className="w-full bg-chrome-950 border border-chrome-800 pl-8 pr-7 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                      aria-label="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-y-auto p-2 space-y-4">
                {groupedGuides.map((group) => (
                  <div key={group.id} className="space-y-1">
                    <div className="px-2 text-3xs uppercase tracking-widest text-zinc-500 font-bold">
                      {group.label}
                    </div>
                    {group.guides.map((guide) => {
                      const prog = getGuideProgress(guide)
                      const isActive = guide.id === activeGuide.id
                      return (
                        <button
                          key={guide.id}
                          type="button"
                          onClick={() => openGuide(guide.id)}
                          className={`w-full text-left px-2.5 py-2 border-l-2 transition-colors flex items-center justify-between gap-2 ${
                            isActive
                              ? 'bg-chrome-850 border-emerald-500 text-zinc-100'
                              : 'border-transparent hover:bg-chrome-850/70 text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span
                              className={`shrink-0 w-5 h-5 inline-flex items-center justify-center text-3xs font-bold border ${
                                prog.isComplete
                                  ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                                  : isActive
                                    ? 'bg-chrome-950 text-emerald-400 border-emerald-600/60'
                                    : 'bg-chrome-950 text-zinc-400 border-chrome-800'
                              }`}
                            >
                              {prog.isComplete ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : (
                                guide.emoji
                              )}
                            </span>
                            <span className="text-2xs truncate font-medium">
                              {guide.shortTitle}
                            </span>
                          </div>
                          <span className="text-3xs tabular-nums shrink-0 text-zinc-500">
                            {prog.done}/{prog.total}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                ))}

                {groupedGuides.length === 0 && (
                  <div className="p-6 text-center text-xs text-zinc-500 space-y-2">
                    <p>No guides match &quot;{searchQuery}&quot;.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('')
                        setActiveCategoryFilter('all')
                      }}
                      className="text-2xs text-emerald-400 hover:underline"
                    >
                      Show all guides
                    </button>
                  </div>
                )}
              </div>
            </aside>

            {/* Main Reader Column */}
            <article className="lg:col-span-8 xl:col-span-9 space-y-4">
              {/* Guide Header Card */}
              <div className="bg-chrome-900 border border-chrome-800 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-3xs uppercase tracking-wider text-zinc-500">
                  <span>
                    {SOP_CATEGORIES.find((c) => c.id === activeGuide.category)?.label} • Guide{' '}
                    {activeGuideIdx + 1} of {SOP_GUIDES.length}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-chrome-950 border border-chrome-800 text-zinc-300">
                      <Clock className="w-3 h-3" /> {activeGuide.timeEstimate}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 border font-semibold ${difficultyStyle(activeGuide.difficulty)}`}
                    >
                      {activeGuide.difficulty}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <h2 className="text-base sm:text-lg font-bold text-zinc-100 leading-snug">
                      {activeGuide.title}
                    </h2>
                    <p className="text-xs sm:text-sm text-zinc-300 font-sans leading-relaxed max-w-3xl">
                      {activeGuide.summary}
                    </p>
                  </div>
                  <Link
                    href={activeGuide.route}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-zinc-100 hover:bg-white text-zinc-950 transition-colors print:hidden"
                  >
                    {activeGuide.routeLabel}
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                </div>

                {/* Overview Explanation Card */}
                {readingStyle === 'simple' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-3 bg-emerald-950/30 border border-emerald-800/60 space-y-1">
                      <div className="text-3xs uppercase font-bold text-emerald-400 flex items-center gap-1.5">
                        <Lightbulb className="w-3.5 h-3.5" />
                        Simple Explanation
                      </div>
                      <p className="text-xs text-zinc-200 font-sans leading-relaxed">
                        {activeGuide.analogy}
                      </p>
                    </div>
                    <div className="p-3 bg-cyan-950/25 border border-cyan-800/50 space-y-1">
                      <div className="text-3xs uppercase font-bold text-cyan-300 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        When do I use this?
                      </div>
                      <p className="text-xs text-zinc-200 font-sans leading-relaxed">
                        {activeGuide.whenToUse}
                      </p>
                    </div>
                  </div>
                )}

                {/* Prerequisites */}
                {activeGuide.prerequisites && activeGuide.prerequisites.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-3xs uppercase font-bold text-zinc-500">
                      Before you start:
                    </span>
                    {activeGuide.prerequisites.map((pre) => (
                      <button
                        key={pre.guideId + pre.label}
                        type="button"
                        onClick={() => openGuide(pre.guideId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-2xs bg-chrome-950 hover:bg-chrome-850 text-amber-300 border border-amber-800/60 transition-colors"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        {pre.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Guide Step Progress Bar */}
                <div className="pt-2 border-t border-chrome-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                    <div className="flex-1 h-2 bg-chrome-950 border border-chrome-800 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${activeProgress.percent}%` }}
                      />
                    </div>
                    <span className="text-2xs font-semibold text-zinc-200 tabular-nums whitespace-nowrap">
                      {activeProgress.done} of {activeProgress.total} done
                    </span>
                  </div>
                  <div className="flex items-center gap-2 print:hidden">
                    {!activeProgress.isComplete ? (
                      <button
                        type="button"
                        onClick={() => markGuideAll(activeGuide, true)}
                        className="px-2.5 py-1 text-3xs bg-chrome-950 hover:bg-emerald-950/50 text-emerald-300 border border-emerald-800/60 transition-colors"
                      >
                        Mark all done
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => markGuideAll(activeGuide, false)}
                        className="px-2.5 py-1 text-3xs bg-chrome-950 hover:bg-chrome-850 text-zinc-400 border border-chrome-800 transition-colors"
                      >
                        Uncheck guide
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Optional Visual Mini-Diagram */}
              {activeGuide.visualDiagram === 'first_sale_flow' && (
                <FirstSaleFlowDiagram activeGuideId={activeGuide.id} onSelectGuide={openGuide} />
              )}
              {activeGuide.visualDiagram === 'gst_slab' && <GstSlabDiagram />}
              {activeGuide.visualDiagram === 'ap_gst_hold' && <ApGstHoldDiagram />}
              {activeGuide.visualDiagram === 'daily_routine' && <DailyRoutineDiagram />}

              {/* Interactive Step-by-Step Checklist */}
              <div className="bg-chrome-900 border border-chrome-800 divide-y divide-chrome-800">
                <div className="px-5 py-3 bg-chrome-950 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200 flex items-center gap-2">
                    <ListChecks className="w-4 h-4 text-emerald-400" />
                    Step-by-Step Instructions (Click each step to tick it off)
                  </h3>
                  <span className="text-3xs text-zinc-500 hidden sm:inline">
                    Progress saves automatically
                  </span>
                </div>

                {activeGuide.steps.map((step, index) => {
                  const done = Boolean(checkedSteps[step.id])
                  return (
                    <div
                      key={step.id}
                      onClick={() => toggleStep(step.id)}
                      role="checkbox"
                      aria-checked={done}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === ' ' || e.key === 'Enter') {
                          e.preventDefault()
                          toggleStep(step.id)
                        }
                      }}
                      className={`px-5 py-4 cursor-pointer transition-colors flex items-start gap-3.5 select-none ${
                        done
                          ? 'bg-emerald-950/15 hover:bg-emerald-950/25'
                          : 'hover:bg-chrome-850/60'
                      }`}
                    >
                      <div className="pt-0.5 shrink-0">
                        {done ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                        ) : (
                          <Circle className="w-5 h-5 text-zinc-600" />
                        )}
                      </div>

                      <div className="space-y-2 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-3xs px-1.5 py-0.5 border font-bold ${
                              done
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-700/60'
                                : 'bg-chrome-950 text-zinc-400 border-chrome-800'
                            }`}
                          >
                            STEP {index + 1}
                          </span>
                          <h4
                            className={`text-xs sm:text-sm font-bold ${
                              done ? 'text-emerald-300 line-through decoration-emerald-700' : 'text-zinc-100'
                            }`}
                          >
                            {step.title}
                          </h4>
                          {step.whereToClick && (
                            <span className="text-3xs px-2 py-0.5 bg-cyan-950/50 text-cyan-300 border border-cyan-800/60">
                              Click: {step.whereToClick}
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-zinc-300 font-sans leading-relaxed">
                          {step.action}
                        </p>

                        {readingStyle === 'simple' && step.simpleWhy && (
                          <p className="text-xs text-zinc-400 font-sans border-l-2 border-chrome-700 pl-2.5">
                            <strong className="text-zinc-300 font-mono text-3xs uppercase mr-1">
                              Why?
                            </strong>
                            {step.simpleWhy}
                          </p>
                        )}

                        {readingStyle === 'simple' && step.tip && (
                          <div className="inline-flex items-start gap-1.5 px-2.5 py-1.5 bg-emerald-950/35 border border-emerald-800/50 text-2xs text-emerald-200 font-sans">
                            <Lightbulb className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            <span>
                              <strong className="font-mono text-3xs uppercase mr-1">Tip:</strong>
                              {step.tip}
                            </span>
                          </div>
                        )}

                        {step.warning && (
                          <div className="inline-flex items-start gap-1.5 px-2.5 py-1.5 bg-amber-950/40 border border-amber-800/60 text-2xs text-amber-200 font-sans">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                            <span>
                              <strong className="font-mono text-3xs uppercase mr-1">Watch out:</strong>
                              {step.warning}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Celebration Banner when Guide Completed */}
              {activeProgress.isComplete && (
                <div className="bg-emerald-950/40 border border-emerald-700/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
                    <div>
                      <h4 className="text-xs font-bold text-emerald-200">
                        Awesome! You finished &quot;{activeGuide.shortTitle}&quot;.
                      </h4>
                      <p className="text-xs text-emerald-300/80 font-sans">
                        Every step in this guide is ticked off. Ready for the next one?
                      </p>
                    </div>
                  </div>
                  {suggestedNextGuide && (
                    <button
                      type="button"
                      onClick={() => openGuide(suggestedNextGuide.id)}
                      className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-zinc-950 transition-colors"
                    >
                      Next: {suggestedNextGuide.shortTitle}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* How to Double-Check It Worked */}
              <div className="bg-chrome-900 border border-emerald-800/60 p-5 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4" />
                  How to Double-Check It Worked
                </h3>
                <ul className="space-y-1.5">
                  {activeGuide.verifyChecks.map((check, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-2 text-xs text-zinc-200 font-sans"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{check}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Common Oops & Quick Fixes (Accordions) */}
              {activeGuide.faqs.length > 0 && (
                <div className="bg-chrome-900 border border-chrome-800 p-5 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200 flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-cyan-400" />
                    Common Questions &amp; Quick Fixes
                  </h3>
                  <div className="space-y-2">
                    {activeGuide.faqs.map((faq, i) => (
                      <details
                        key={i}
                        className="group bg-chrome-950 border border-chrome-800 open:border-chrome-700"
                      >
                        <summary className="px-3.5 py-2.5 cursor-pointer list-none flex items-center justify-between gap-2 text-xs font-semibold text-zinc-200 hover:text-white">
                          <span>{faq.question}</span>
                          <ChevronDown className="w-3.5 h-3.5 text-zinc-500 transition-transform group-open:rotate-180 shrink-0" />
                        </summary>
                        <div className="px-3.5 pb-3 pt-1 text-xs text-zinc-400 font-sans leading-relaxed border-t border-chrome-800/70">
                          {faq.answer}
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              )}

              {/* Previous / Next Navigation Footer */}
              <div className="flex items-center justify-between gap-3 pt-1 print:hidden">
                {prevGuide ? (
                  <button
                    type="button"
                    onClick={() => openGuide(prevGuide.id)}
                    className="inline-flex items-center gap-2 px-3 py-2 bg-chrome-900 hover:bg-chrome-850 border border-chrome-800 text-xs text-zinc-300 hover:text-white transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span className="truncate max-w-[180px]">{prevGuide.shortTitle}</span>
                  </button>
                ) : (
                  <div />
                )}

                {nextGuide && (
                  <button
                    type="button"
                    onClick={() => openGuide(nextGuide.id)}
                    className="inline-flex items-center gap-2 px-3 py-2 bg-chrome-900 hover:bg-chrome-850 border border-chrome-800 text-xs text-zinc-200 hover:text-white transition-colors"
                  >
                    <span className="truncate max-w-[180px]">Next: {nextGuide.shortTitle}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </article>
          </div>
        </div>
      )}
    </div>
  )
}

// =====================================================================
// VISUAL MINI-DIAGRAMS (PLAIN-ENGLISH CHEAT SHEETS)
// =====================================================================

function FirstSaleFlowDiagram({
  activeGuideId,
  onSelectGuide,
}: {
  activeGuideId: string
  onSelectGuide: (id: string) => void
}) {
  const nodes = [
    { id: 'locations-shelves', label: '1. Store & Bin' },
    { id: 'categories', label: '2. Category' },
    { id: 'suppliers', label: '3. Vendor' },
    { id: 'inbound-intake', label: '4. Inbound' },
    { id: 'ai-media-studio', label: '5. AI Studio' },
    { id: 'storefront-publish', label: '6. Publish' },
    { id: 'barcodes', label: '7. Barcodes' },
    { id: 'orders-fulfillment', label: '8. Auto-Route Order' },
  ]
  return (
    <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2.5">
      <div className="text-3xs uppercase font-bold tracking-wider text-zinc-400">
        Visual Map: How Your First Item Travels From Factory to Customer
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {nodes.map((node, i) => (
          <React.Fragment key={node.id}>
            <button
              type="button"
              onClick={() => onSelectGuide(node.id)}
              className={`px-2.5 py-1.5 text-2xs border transition-colors font-semibold ${
                activeGuideId === node.id
                  ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                  : 'bg-chrome-950 text-zinc-300 border-chrome-750 hover:border-emerald-600'
              }`}
            >
              {node.label}
            </button>
            {i < nodes.length - 1 && (
              <ArrowRight className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
            )}
          </React.Fragment>
        ))}
      </div>
    </div>
  )
}

function GstSlabDiagram() {
  return (
    <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-3">
      <div className="text-3xs uppercase font-bold tracking-wider text-zinc-400">
        Cheat Sheet: Indian Apparel GST Rule (The ₹1,000 Test)
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="p-3 bg-emerald-950/30 border border-emerald-800/60 space-y-1">
          <div className="text-xs font-bold text-emerald-300">Price ≤ ₹1,000 → 5% GST</div>
          <p className="text-xs text-zinc-300 font-sans">
            Same state: <strong>2.5% CGST + 2.5% SGST</strong>
            <br />
            Different state: <strong>5% IGST</strong>
          </p>
        </div>
        <div className="p-3 bg-amber-950/30 border border-amber-800/60 space-y-1">
          <div className="text-xs font-bold text-amber-300">Price &gt; ₹1,000 → 12% GST</div>
          <p className="text-xs text-zinc-300 font-sans">
            Same state: <strong>6% CGST + 6% SGST</strong>
            <br />
            Different state: <strong>12% IGST</strong>
          </p>
        </div>
      </div>
    </div>
  )
}

function ApGstHoldDiagram() {
  return (
    <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-3">
      <div className="text-3xs uppercase font-bold tracking-wider text-zinc-400">
        Cheat Sheet: The &quot;Two Envelopes&quot; Way to Pay Vendors
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-stretch">
        <div className="p-3 bg-emerald-950/30 border border-emerald-800/60 space-y-1">
          <div className="text-2xs font-bold text-emerald-300 uppercase">Envelope 1: Base Cost</div>
          <p className="text-xs text-zinc-200 font-sans">
            Pay on time (before 45 days for MSME) so you never lose tax deductions.
          </p>
        </div>
        <div className="p-3 bg-amber-950/30 border border-amber-800/60 space-y-1">
          <div className="text-2xs font-bold text-amber-300 uppercase">Envelope 2: GST Tax</div>
          <p className="text-xs text-zinc-200 font-sans">
            Kept <strong>locked</strong> if missing in GSTR-2B. Unlocked only when the vendor files!
          </p>
        </div>
        <div className="p-3 bg-rose-950/30 border border-rose-800/60 space-y-1">
          <div className="text-2xs font-bold text-rose-300 uppercase">Minus: Debit Notes</div>
          <p className="text-xs text-zinc-200 font-sans">
            Damaged/quarantine rejects are subtracted automatically before bank transfer.
          </p>
        </div>
      </div>
    </div>
  )
}

function DailyRoutineDiagram() {
  const blocks = [
    {
      title: 'Morning (5 min)',
      icon: Sun,
      color: 'text-amber-300',
      tasks: [
        { label: 'Check Dashboard (Today / 7D)', href: '/dashboard' },
        { label: 'Clear Critical SLA & Exceptions', href: '/exceptions' },
        { label: 'Check late ASNs & incoming deliveries', href: '/inbound' },
      ],
    },
    {
      title: 'Midday (Live Ops)',
      icon: Sunset,
      color: 'text-emerald-300',
      tasks: [
        { label: 'Run Pick Waves & Packing Station', href: '/dispatch' },
        { label: 'Watch Bolt 45-min countdown timers', href: '/bolt' },
        { label: 'Approve pending customer reviews', href: '/reviews' },
      ],
    },
    {
      title: 'Evening (Wrap-up)',
      icon: MoonStar,
      color: 'text-cyan-300',
      tasks: [
        { label: 'Publish newly received items', href: '/storefront-inventory' },
        { label: 'Review MSME 43B(h) bills due ≤ 7d', href: '/accounts-payable' },
        { label: 'Spot-check Audit Ledger movements', href: '/ledger' },
      ],
    },
  ]

  return (
    <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-3">
      <div className="text-3xs uppercase font-bold tracking-wider text-zinc-400">
        Your Simple Daily Shift Routine
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {blocks.map((block) => {
          const Icon = block.icon
          return (
            <div key={block.title} className="p-3 bg-chrome-950 border border-chrome-800 space-y-2">
              <div className={`text-xs font-bold flex items-center gap-1.5 ${block.color}`}>
                <Icon className="w-3.5 h-3.5" />
                {block.title}
              </div>
              <ul className="space-y-1.5">
                {block.tasks.map((t) => (
                  <li key={t.href}>
                    <Link
                      href={t.href}
                      className="text-2xs text-zinc-300 hover:text-white hover:underline font-sans flex items-center gap-1"
                    >
                      <ArrowRight className="w-3 h-3 text-zinc-600 shrink-0" />
                      {t.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}
