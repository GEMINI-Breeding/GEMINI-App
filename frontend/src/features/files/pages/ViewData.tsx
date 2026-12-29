import { useNavigate, useSearch } from "@tanstack/react-router"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { WeatherView } from "@/features/weather/components/WeatherView"
import { ImageViewer } from "../components/ImageViewer"
import { StatsDashboard } from "../components/StatsDashboard"
import { TraitDataViewer } from "../components/TraitDataViewer"

export function ViewData() {
  const search = useSearch({ from: "/_layout/files/" })
  const navigate = useNavigate()
  const tab = search.tab ?? "traits"
  return (
    <div className="flex flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">View Data</h1>
        <p className="text-muted-foreground">
          Browse tabular trait records, uploaded images and weather, scoped to
          an experiment.
        </p>
      </div>

      <StatsDashboard />

      <Tabs
        value={tab}
        onValueChange={(v) =>
          navigate({
            to: "/files",
            search: {
              section: "view",
              tab: v === "traits" ? undefined : (v as "images" | "weather"),
            },
          })
        }
        className="w-full"
      >
        <TabsList>
          <TabsTrigger value="traits" data-testid="view-tab-traits">
            Trait records
          </TabsTrigger>
          <TabsTrigger value="images" data-testid="view-tab-images">
            Images
          </TabsTrigger>
          <TabsTrigger value="weather" data-testid="view-tab-weather">
            Weather
          </TabsTrigger>
        </TabsList>
        <TabsContent value="traits" className="mt-4">
          <TraitDataViewer />
        </TabsContent>
        <TabsContent value="images" className="mt-4">
          <ImageViewer />
        </TabsContent>
        <TabsContent value="weather" className="mt-4">
          <WeatherView />
        </TabsContent>
      </Tabs>
    </div>
  )
}
