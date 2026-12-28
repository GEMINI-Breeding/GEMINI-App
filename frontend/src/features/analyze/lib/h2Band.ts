/** Heritability bands, for reading at a glance. */
export function h2Band(h2: number): { label: string; className: string } {
  if (h2 >= 0.5)
    return {
      label: "high",
      className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    }
  if (h2 >= 0.2)
    return {
      label: "moderate",
      className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    }
  return { label: "low", className: "bg-muted text-muted-foreground" }
}
