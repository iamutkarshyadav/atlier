'use client'

import React, { useEffect } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { Button } from '@repo/ui'

interface ConfirmModalProps {
  isOpen: boolean
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'danger' | 'warning' | 'default'
  isLoading?: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}

export function ConfirmModal({
  isOpen,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  isLoading = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) {
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, isLoading, onCancel])

  if (!isOpen) return null

  const badgeStyles =
    variant === 'danger'
      ? 'bg-rose-950/60 border-rose-800/70 text-rose-400'
      : variant === 'warning'
        ? 'bg-amber-950/60 border-amber-800/70 text-amber-400'
        : 'bg-chrome-850 border-chrome-750 text-zinc-300'

  const confirmButtonClass =
    variant === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-md min-h-[34px] px-3.5 text-xs'
      : variant === 'warning'
        ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold rounded-md min-h-[34px] px-3.5 text-xs'
        : 'bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-md min-h-[34px] px-3.5 text-xs'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={() => {
        if (!isLoading) onCancel()
      }}
    >
      <div
        className="bg-chrome-900 border border-chrome-800 rounded-lg max-w-md w-full p-5 space-y-4 shadow-2xl font-sans"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={`w-9 h-9 rounded-md border flex items-center justify-center shrink-0 ${badgeStyles}`}>
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h3 id="confirm-modal-title" className="text-sm font-semibold text-zinc-100 leading-snug">
                {title}
              </h3>
              <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{description}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onCancel}
            className="text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 rounded-md p-1.5 transition-colors disabled:opacity-50"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-chrome-800">
          <Button
            type="button"
            variant="terminal"
            size="sm"
            disabled={isLoading}
            onClick={onCancel}
            className="rounded-md min-h-[34px] px-3.5 text-xs bg-chrome-950 border-chrome-800 text-zinc-200 hover:bg-chrome-850"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            isLoading={isLoading}
            onClick={onConfirm}
            className={confirmButtonClass}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
