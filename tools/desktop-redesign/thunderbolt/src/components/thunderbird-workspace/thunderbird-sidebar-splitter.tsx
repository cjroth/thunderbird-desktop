/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import { setThunderbirdSidebarWidth, type SidebarSize } from '@/lib/thunderbird'

export const ThunderbirdSidebarSplitter = ({ sidebar }: { sidebar: SidebarSize }) => {
  const { t } = useLingui()
  const drag = useRef<{ start: number; width: number; direction: number } | null>(null)
  const clamp = (value: number) => Math.round(Math.max(sidebar.min, Math.min(sidebar.max, value)))
  return (
    <div
      className="tb-sidebar-splitter"
      role="separator"
      tabIndex={0}
      aria-label={t`Chat navigation`}
      aria-controls="tb-navigation"
      aria-orientation="vertical"
      aria-valuenow={sidebar.width}
      aria-valuemin={sidebar.min}
      aria-valuemax={sidebar.max}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) {
          return
        }
        const pane = event.currentTarget.parentElement!
        drag.current = {
          start: event.clientX,
          width: pane.getBoundingClientRect().width,
          direction: getComputedStyle(pane).direction === 'rtl' ? -1 : 1,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        event.preventDefault()
      }}
      onPointerMove={(event) => {
        if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) {
          return
        }
        const { start, width, direction } = drag.current
        event.currentTarget.parentElement!.style.setProperty(
          '--tb-drag-width',
          clamp(width + (event.clientX - start) * direction) + 'px',
        )
      }}
      onPointerUp={(event) => {
        if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) {
          return
        }
        const pane = event.currentTarget.parentElement!
        void setThunderbirdSidebarWidth(clamp(pane.getBoundingClientRect().width))
        event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onLostPointerCapture={(event) => {
        drag.current = null
        event.currentTarget.parentElement!.style.removeProperty('--tb-drag-width')
      }}
      onKeyDown={(event) => {
        const step = getComputedStyle(event.currentTarget).direction === 'rtl' ? -10 : 10
        const widths: Record<string, number> = {
          ArrowLeft: sidebar.width - step,
          ArrowRight: sidebar.width + step,
          Home: sidebar.min,
          End: sidebar.max,
        }
        if (!(event.key in widths)) {
          return
        }
        event.preventDefault()
        void setThunderbirdSidebarWidth(clamp(widths[event.key]))
      }}
    />
  )
}
