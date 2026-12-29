import { useNavigate, useSearch } from "@tanstack/react-router"
import { Eye, FolderOpen, Upload } from "lucide-react"
import { NavSidebar } from "@/components/Common/NavSidebar"
import { ManageData } from "./ManageData"
import { UploadData } from "./UploadData"
import { ViewData } from "./ViewData"

const NAV_GROUPS = [
  {
    items: [
      { id: "upload", label: "Upload", icon: Upload },
      { id: "manage", label: "Manage", icon: FolderOpen },
      { id: "view", label: "View", icon: Eye },
    ],
  },
] as const

type Section = "upload" | "manage" | "view"

export function FilesDashboard() {
  const search = useSearch({ from: "/_layout/files/" })
  const navigate = useNavigate()
  const active: Section = search.section ?? "upload"
  const setActive = (id: Section) =>
    navigate({
      to: "/files",
      search: { section: id === "upload" ? undefined : id },
    })

  return (
    <div className="flex flex-col" style={{ height: "calc(100vh - 64px)" }}>
      <div className="flex-shrink-0 px-6 pt-5 pb-3 border-b">
        <h1 className="text-xl font-semibold">Files</h1>
        <p className="text-muted-foreground text-sm">
          Upload, manage, and view your data
        </p>
      </div>
      <div className="flex flex-1 min-h-0">
        <NavSidebar
          groups={NAV_GROUPS}
          activeId={active}
          onSelect={(id) => setActive(id as Section)}
        />
        <div className="flex-1 overflow-auto px-6 py-6">
          {active === "upload" && <UploadData />}
          {active === "manage" && <ManageData />}
          {active === "view" && <ViewData />}
        </div>
      </div>
    </div>
  )
}
