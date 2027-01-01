import { useNavigate, useSearch } from "@tanstack/react-router"
import { Eye, FolderOpen, Upload } from "lucide-react"
import { NavSidebar } from "@/components/Common/NavSidebar"
import { PageHeader } from "@/components/Common/PageHeader"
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
      <div className="flex-shrink-0 border-b px-6 py-2.5">
        <PageHeader title="Files" help="Upload, manage, and view your data" />
      </div>
      <div className="flex flex-1 min-h-0">
        <NavSidebar
          groups={NAV_GROUPS}
          activeId={active}
          onSelect={(id) => setActive(id as Section)}
        />
        <div className="flex-1 overflow-auto px-6 py-4">
          {active === "upload" && <UploadData />}
          {active === "manage" && <ManageData />}
          {active === "view" && <ViewData />}
        </div>
      </div>
    </div>
  )
}
