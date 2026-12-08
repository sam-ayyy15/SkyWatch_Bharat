import { useState } from "react"
import { Check, Share2 } from "lucide-react"
import { cn } from "@/lib/utils"

/** Opens the system share sheet where there is one; otherwise copies the link. */
export function ShareButton({ url, title, className }: { url: string; title: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  const share = async () => {
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({ url, title }); return } catch { /* dismissed: fall through to copy */ }
    }
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt("Copy this link", url)
    }
  }
  const Icon = copied ? Check : Share2
  return (
    <button type="button" onClick={share}
      className={cn("kicker inline-flex items-center gap-1.5 border rule-ink bg-background px-3 py-2 text-[12px] transition-colors duration-150 hover:bg-foreground hover:text-background", className)}>
      <Icon className={cn("size-4", copied && "text-[var(--ok)]")} />
      <span aria-live="polite">{copied ? "Link copied" : "Share"}</span>
    </button>
  )
}
