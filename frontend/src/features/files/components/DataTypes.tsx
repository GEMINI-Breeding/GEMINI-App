import { ChevronDown } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { dataTypes } from "@/config/dataTypes"

interface DataTypesProps {
  onChange?: (value: string) => void
  /** Set from outside (e.g. "continue a recent upload"); else self-managed. */
  value?: string | null
}

export function DataTypes({ onChange, value }: DataTypesProps) {
  const fileTypes = Object.entries(dataTypes)
    .filter(([, cfg]) => !cfg.hidden)
    .map(([key]) => key)
  const [picked, setSelectedFileType] = useState<string | null>(null)
  const selectedFileType = value !== undefined ? value : picked
  const dropdownWidth: string = "w-50"
  // The list is wider than the button: room for each type's hint.
  const listWidth = "w-[26rem]"

  const handleSelect = (type: string) => {
    setSelectedFileType(type)
    onChange?.(type)
  }

  // Nothing picked yet: every type as a card with its hint, so the choice
  // is visible without opening a menu.
  if (!selectedFileType) {
    return (
      <div
        className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2"
        data-onboarding="files-data-type-selector"
        data-testid="files-data-type-cards"
      >
        {fileTypes.map((type) => (
          <button
            key={type}
            type="button"
            data-testid={`files-type-card-${type}`}
            onClick={() => handleSelect(type)}
            className="hover:border-primary/60 hover:bg-primary/5 rounded-lg border p-3 text-left transition-colors"
          >
            <p className="text-sm font-medium">{type}</p>
            {dataTypes[type]?.hint && (
              <p className="text-muted-foreground mt-0.5 text-xs">
                {dataTypes[type].hint}
              </p>
            )}
          </button>
        ))}
      </div>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          data-onboarding="files-data-type-selector"
          data-testid="files-data-type-selector"
          className={`${dropdownWidth} justify-between`}
        >
          {selectedFileType}
          <ChevronDown className="ml-2 h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className={listWidth} align="start">
        {fileTypes.map((type) => (
          <DropdownMenuItem
            key={type}
            onClick={() => handleSelect(type)}
            className="flex-col items-start gap-0"
          >
            <span>{type}</span>
            {dataTypes[type]?.hint && (
              <span className="text-muted-foreground text-xs">
                {dataTypes[type].hint}
              </span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
