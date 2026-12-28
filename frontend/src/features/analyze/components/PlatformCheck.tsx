/**
 * PlatformCheck — Rover vs drone, in Improve a trait's check step: when the
 * trait was measured from more than one platform, how well they rank the
 * same plots on dates flown within three days of each other. Shows nothing
 * when the trait has one platform.
 */
import { useQuery } from "@tanstack/react-query"

import { fetchMatrix } from "../lib/multivariate"
import { platformPairs, platformVariants } from "../lib/platformCheck"

const word = (rho: number | null) =>
  rho == null
    ? "too few plots"
    : rho >= 0.7
      ? "same order"
      : rho >= 0.4
        ? "roughly the same order"
        : "different order"

export function PlatformCheck({
  traitName,
  experimentNames,
  seasonNames,
  siteNames,
  populations,
}: {
  traitName: string
  experimentNames: string[]
  seasonNames: string[]
  siteNames: string[]
  populations?: string[]
}) {
  const m = useQuery({
    queryKey: [
      "platform-check",
      traitName,
      experimentNames,
      seasonNames,
      siteNames,
      populations,
    ],
    queryFn: () =>
      fetchMatrix({
        trait_names: [traitName],
        experiment_names: experimentNames,
        season_names: seasonNames,
        site_names: siteNames,
        populations: populations?.length ? populations : undefined,
        aggregation: "mean",
        per_date: true,
        split_platforms: true,
      }),
    enabled: Boolean(traitName && experimentNames.length),
    staleTime: 5 * 60_000,
  })
  const variants = platformVariants(traitName, m.data?.trait_names ?? [])
  const platforms = Object.keys(variants).sort()
  if (platforms.length < 2) return null
  const [pa, pb] =
    platforms.includes("Rover") && platforms.includes("Drone")
      ? ["Rover", "Drone"]
      : platforms
  const pairs = platformPairs(m.data?.rows ?? [], variants[pa], variants[pb])
  return (
    <div
      className="mt-4 rounded-lg border p-3 text-sm"
      data-testid="platform-check"
    >
      <p className="font-medium">
        {pa} vs {pb}
      </p>
      <p className="text-muted-foreground text-xs">
        This trait was measured from both, and is kept apart as two traits. On
        dates flown within three days of each other, do they put the plots in
        the same order?
      </p>
      {pairs.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-xs">
          No {pa.toLowerCase()} date has a {pb.toLowerCase()} date within three
          days.
        </p>
      ) : (
        <table className="mt-2 w-full text-xs">
          <thead className="text-muted-foreground text-left">
            <tr>
              <th className="py-1 font-medium">{pa}</th>
              <th className="py-1 font-medium">{pb}</th>
              <th className="py-1 font-medium">Plots</th>
              <th className="py-1 font-medium">Agreement</th>
            </tr>
          </thead>
          <tbody>
            {pairs.map((p) => (
              <tr key={p.dateA} className="border-t">
                <td className="py-1">{p.dateA}</td>
                <td className="py-1">{p.dateB}</td>
                <td className="py-1">{p.n}</td>
                <td className="py-1">
                  {word(p.rho)}
                  {p.rho != null ? ` (ρ ${p.rho.toFixed(2)})` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
