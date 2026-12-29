import { useQuery } from "@tanstack/react-query"
import { Navigate, useNavigate, useSearch } from "@tanstack/react-router"
import { type TraitOutput, TraitsService } from "@/client"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AnalyzeMap } from "./AnalyzeMap"
import { AnalyzeQuery } from "./AnalyzeQuery"
import { AnalyzeTable } from "./AnalyzeTable"
import { ComparePlantings } from "./ComparePlantings"
import { MultivariateAnalyze } from "./MultivariateAnalyze"
import { SingleTrait } from "./SingleTrait"
import { TraitQuality } from "./TraitQuality"

type View = "table" | "query" | "single" | "multi" | "map"

export function AnalyzeDashboard() {
  const navigate = useNavigate()
  const search = useSearch({ from: "/_layout/analyze/" })
  // The table first; a link to a trait opens that trait.
  const view: View =
    search.view && search.view !== "weather" && search.view !== "seasons"
      ? search.view
      : search.trait
        ? "single"
        : "table"
  // Old links to the two charts that moved open Improve a trait; old
  // "view=seasons" links open Compare plantings.
  const area =
    search.area === "quality" ||
    search.chart === "field-check" ||
    search.chart === "season-curve"
      ? "quality"
      : search.area === "compare" || search.view === "seasons"
        ? "compare"
        : "traits"

  const traitsQuery = useQuery({
    queryKey: ["analyze", "traits"],
    queryFn: () =>
      TraitsService.apiTraitsAllGetAllTraits({ limit: 500, offset: 0 }),
  })
  const traits: TraitOutput[] = (traitsQuery.data as TraitOutput[] | null) ?? []
  const link = search.trait ? search : null

  // Weather moved to Files → View; old links (bookmarks, the agent) go there.
  if (search.view === "weather")
    return <Navigate to="/files" search={{ section: "view", tab: "weather" }} />

  return (
    <div
      className="flex flex-col gap-6 p-6"
      style={{ minHeight: "calc(100vh - 64px)" }}
    >
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Analyze</h1>
        <p className="text-muted-foreground">
          Trait readings plot by plot through the season, plot images by date,
          and comparisons across genotypes, seasons and sites.
        </p>
      </div>

      <div
        className="bg-muted inline-flex w-fit rounded-lg p-1"
        role="tablist"
        aria-label="Analyze area"
      >
        {(
          [
            ["traits", "Explore", "Look at traits: tables, charts, maps"],
            [
              "quality",
              "Improve a trait",
              "Check traits against field data, calibrate them, fit curves through the season",
            ],
            [
              "compare",
              "Compare plantings",
              "One trait across seasons, sites, crops or treatments, genotype by genotype",
            ],
          ] as const
        ).map(([k, label, hint]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={area === k}
            title={hint}
            onClick={() =>
              navigate({
                to: "/analyze",
                search: {
                  // The scope and trait carry across: the same trait,
                  // looked at or improved.
                  experiment: search.experiment,
                  season: search.season,
                  site: search.site,
                  population: search.population,
                  trait: search.trait,
                  ...(k === "quality"
                    ? { area: "quality" as const }
                    : k === "compare"
                      ? { area: "compare" as const }
                      : {
                          view: search.trait ? ("single" as const) : undefined,
                        }),
                },
              })
            }
            className={`rounded-md px-4 py-1.5 text-sm font-medium ${area === k ? "bg-background shadow-sm" : "text-muted-foreground"}`}
            data-testid={`analyze-area-${k}`}
          >
            {label}
          </button>
        ))}
      </div>

      {area === "quality" ? (
        <TraitQuality traits={traits} />
      ) : area === "compare" ? (
        <ComparePlantings />
      ) : (
        <Tabs
          value={view}
          onValueChange={(v) =>
            navigate({
              to: "/analyze",
              search: { view: v === "table" ? undefined : (v as View) },
              replace: false,
            })
          }
        >
          <TabsList>
            <TabsTrigger value="table" data-testid="analyze-tab-table">
              Table
            </TabsTrigger>
            <TabsTrigger value="query" data-testid="analyze-tab-query">
              Query
            </TabsTrigger>
            <TabsTrigger value="single" data-testid="analyze-tab-single">
              Single trait
            </TabsTrigger>
            <TabsTrigger value="multi" data-testid="analyze-tab-multivariate">
              Multivariate
            </TabsTrigger>
            <TabsTrigger value="map" data-testid="analyze-tab-map">
              Map
            </TabsTrigger>
          </TabsList>

          <TabsContent value="table" className="mt-6">
            <AnalyzeTable />
          </TabsContent>
          <TabsContent value="query" className="mt-6">
            <AnalyzeQuery />
          </TabsContent>
          <TabsContent value="single" className="mt-6">
            <SingleTrait
              traits={traits}
              traitsLoading={traitsQuery.isLoading}
              link={link}
            />
          </TabsContent>
          <TabsContent value="multi" className="mt-6">
            <MultivariateAnalyze
              traits={traits}
              traitsLoading={traitsQuery.isLoading}
            />
          </TabsContent>
          <TabsContent value="map" className="mt-6">
            <AnalyzeMap />
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
