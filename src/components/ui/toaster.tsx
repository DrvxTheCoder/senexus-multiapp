"use client"

import * as React from "react"
import { useTheme } from "next-themes"
import { Toaster as SonnerToaster } from "sonner"

import { TOAST_DURATION } from "@/lib/toast"

/**
 * The one toast surface, mounted once in the root layout.
 *
 * Sonner ships its own palette and its own geometry. Both are overridden here
 * rather than at any call site, for the same reason the select trigger is
 * normalised in `form-field.tsx`: a second visual language next to the sx
 * tokens is the thing §4.x exists to prevent. Colours come from the tokens, so
 * a toast follows the firm theme and the dark class like everything else.
 *
 * `richColors` is deliberately off — it would reintroduce Sonner's own green
 * and red. Tone is carried by the icon's colour alone; the frame stays the
 * same hairline whatever the toast says.
 */
export function Toaster() {
  const { resolvedTheme } = useTheme()

  // Sonner holds a toast's timer while the tab is hidden, and the countdown
  // bar (see `globals.css`) must hold with it. Reading the bar's style applies
  // the pause before the tab stops rendering — otherwise it would only land
  // on return, after the animation had run on without the timer.
  React.useEffect(() => {
    function sync() {
      const root = document.documentElement
      if (!document.hidden) {
        delete root.dataset.tabHidden
        return
      }
      root.dataset.tabHidden = ""
      for (const toast of document.querySelectorAll(".toast-countdown")) {
        void getComputedStyle(toast).animationPlayState
      }
    }
    document.addEventListener("visibilitychange", sync)
    return () => document.removeEventListener("visibilitychange", sync)
  }, [])

  return (
    <SonnerToaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      position="bottom-right"
      // Long enough to read a sentence in French, short enough not to stack up
      // during a burst of row actions.
      duration={TOAST_DURATION}
      gap={8}
      visibleToasts={4}
      offset={16}
      toastOptions={{
        classNames: {
          // Icon, title and button share one centre line. A description makes
          // the text taller than the button, so the row then hangs from the top.
          toast:
            "!bg-surface !border !border-line !text-ink !rounded-[9px] !shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-8px_rgba(0,0,0,0.12)] !font-sans !text-[13px] !items-center has-[[data-description]]:!items-start !gap-2.5 !p-3",
          title: "!text-[13px] !font-medium !leading-[1.35] !text-ink",
          description: "!text-[12px] !leading-[1.4] !text-ink-3 !mt-0.5",
          icon: "!mr-0 !shrink-0",
          actionButton:
            "!h-7 !rounded-[6px] !bg-ink !px-2 !text-[12px] !font-medium !text-paper",
          cancelButton:
            "!h-7 !rounded-[6px] !border !border-line !bg-surface !px-2 !text-[12px] !text-ink-2",
          closeButton: "!bg-surface !border-line !text-ink-3",
          success: "[&_[data-icon]]:!text-ok",
          error: "[&_[data-icon]]:!text-alert",
          warning: "[&_[data-icon]]:!text-signal",
        },
      }}
    />
  )
}
