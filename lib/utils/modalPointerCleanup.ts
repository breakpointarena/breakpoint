'use client'

import { useCallback, useEffect } from 'react'

let rafId: number | null = null
let timeoutId: number | null = null

function clearDisabledBodyPointerEventsIfIdle() {
  if (typeof document === 'undefined') return
  const hasOpenModalLayer = Boolean(
    document.querySelector(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'
    )
  )
  if (!hasOpenModalLayer && document.body.style.pointerEvents === 'none') {
    document.body.style.pointerEvents = ''
  }
}

/**
 * Clears any stale `pointer-events: none` left on `document.body` by Radix
 * `DismissableLayer` when nested dialogs or menu-triggered dialogs close
 * concurrently, while leaving the lock intact if any dialog is still open.
 */
export function scheduleBodyPointerEventsUnlock() {
  if (typeof window === 'undefined') return

  if (rafId !== null) window.cancelAnimationFrame(rafId)
  if (timeoutId !== null) window.clearTimeout(timeoutId)

  rafId = window.requestAnimationFrame(() => {
    rafId = null
    clearDisabledBodyPointerEventsIfIdle()
  })

  // Follow-up check after any exit animation completes.
  timeoutId = window.setTimeout(() => {
    timeoutId = null
    clearDisabledBodyPointerEventsIfIdle()
  }, 300)
}

/**
 * Shared hook for Radix dialog roots so closing a controlled or uncontrolled
 * dialog always schedules a body pointer-events unlock check.
 */
export function useDialogPointerUnlock(
  open: boolean | undefined,
  onOpenChange?: (open: boolean) => void
) {
  useEffect(() => {
    if (open === false) {
      scheduleBodyPointerEventsUnlock()
    }
  }, [open])

  return useCallback(
    (nextOpen: boolean) => {
      onOpenChange?.(nextOpen)
      if (!nextOpen) {
        scheduleBodyPointerEventsUnlock()
      }
    },
    [onOpenChange]
  )
}

/**
 * Runs the body pointer-events unlock check when dialog content unmounts.
 */
export function useDialogContentUnmountUnlock() {
  useEffect(() => {
    return () => {
      scheduleBodyPointerEventsUnlock()
    }
  }, [])
}
