import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import {
  DatasetsService,
  ExperimentsService,
  GenotypingStudiesService,
  PopulationsService,
  SensorsService,
  TraitsService,
} from "@/client"

const STAT_LIMIT = 500

function formatCount(arr: unknown[] | undefined): string | number {
  if (!arr) return 0
  return arr.length > STAT_LIMIT ? `${STAT_LIMIT}+` : arr.length
}

export function StatsDashboard() {
  const experiments = useQuery({
    queryKey: ["stats", "experiments"],
    queryFn: () =>
      ExperimentsService.apiExperimentsAllGetAllExperiments({
        limit: STAT_LIMIT,
        offset: 0,
      }),
  })
  const datasets = useQuery({
    queryKey: ["stats", "datasets"],
    queryFn: () =>
      DatasetsService.apiDatasetsAllGetAllDatasets({
        limit: STAT_LIMIT,
        offset: 0,
      }),
  })
  const traits = useQuery({
    queryKey: ["stats", "traits"],
    queryFn: () =>
      TraitsService.apiTraitsAllGetAllTraits({
        limit: STAT_LIMIT,
        offset: 0,
      }),
  })
  const sensors = useQuery({
    queryKey: ["stats", "sensors"],
    queryFn: () =>
      SensorsService.apiSensorsAllGetAllSensors({
        limit: STAT_LIMIT,
        offset: 0,
      }),
  })
  const populations = useQuery({
    queryKey: ["stats", "populations"],
    queryFn: () =>
      PopulationsService.apiPopulationsAllGetAllPopulations({
        limit: STAT_LIMIT,
        offset: 0,
      }),
  })
  const studies = useQuery({
    queryKey: ["stats", "genotyping-studies"],
    queryFn: () =>
      GenotypingStudiesService.apiGenotypingStudiesAllGetAllStudies({
        limit: STAT_LIMIT,
        offset: 0,
      }),
  })

  // One muted line of counts (it used to be six cards above every View tab).
  const items: [string, ReturnType<typeof formatCount>, boolean, string?][] = [
    [
      "experiments",
      formatCount(experiments.data ?? undefined),
      experiments.isLoading,
    ],
    ["datasets", formatCount(datasets.data ?? undefined), datasets.isLoading],
    [
      "traits",
      formatCount(traits.data ?? undefined),
      traits.isLoading,
      "/admin/traits",
    ],
    [
      "sensors",
      formatCount(sensors.data ?? undefined),
      sensors.isLoading,
      "/admin/sensors",
    ],
    [
      "populations",
      formatCount(populations.data ?? undefined),
      populations.isLoading,
      "/admin/populations",
    ],
    [
      "genotyping studies",
      formatCount(studies.data ?? undefined),
      studies.isLoading,
      "/genotyping",
    ],
  ]
  return (
    <p
      className="text-muted-foreground flex flex-wrap gap-x-1 text-xs"
      data-testid="stats-dashboard"
    >
      {items.map(([label, n, loading, href], i) => (
        <span key={label}>
          {i > 0 && "· "}
          {href ? (
            <Link to={href} className="hover:text-foreground hover:underline">
              {loading ? "…" : n} {label}
            </Link>
          ) : (
            <>
              {loading ? "…" : n} {label}
            </>
          )}
        </span>
      ))}
    </p>
  )
}
