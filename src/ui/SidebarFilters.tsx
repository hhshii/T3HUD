import { useLayoutEffect, useRef } from "preact/hooks";
import type { SidebarFilterMode, SidebarLabels } from "./sidebar-enhancer.ts";
import { SettingsIcon } from "./SettingsIcon.tsx";

const modes = ["all", "running", "pinned", "attention"] as const;
const icons = { all: "list", running: "tokens", pinned: "pin", attention: "inbox" } as const;

interface Props {
  active: SidebarFilterMode;
  counts: Record<Exclude<SidebarFilterMode, "all">, number>;
  labels: SidebarLabels;
  empty: boolean;
  expanded?: boolean;
  onChange(mode: SidebarFilterMode): void;
  onFold(): void;
}

export function SidebarFilters({
  active,
  counts,
  labels,
  empty,
  expanded,
  onChange,
  onFold,
}: Props) {
  const pills = useRef<HTMLDivElement>(null);

  // Custom sidebar widths, text scaling and translated labels all affect fit.
  // Measure the natural labels only when the tray or its contents change.
  useLayoutEffect(() => {
    const tray = pills.current!;
    const fit = () => {
      if (!tray.clientWidth) return;
      tray.removeAttribute("data-compact");
      if (tray.scrollWidth > tray.clientWidth + 1) tray.setAttribute("data-compact", "");
    };
    const observer = new ResizeObserver(fit);
    observer.observe(tray);
    return () => observer.disconnect();
  });

  function select(mode: SidebarFilterMode) {
    onChange(mode);
    pills.current?.querySelector<HTMLButtonElement>('[data-filter="' + mode + '"]')?.focus();
  }
  const foldLabel = expanded ? labels.collapseFolders : labels.expandFolders;
  return (
    <>
      <div
        role="toolbar"
        aria-label={labels.filterAria}
        class="t3p-sidebar-pills"
        ref={pills}
        onKeyDown={(event) => {
          if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey)
            return;
          const index = Array.from(event.currentTarget.children).indexOf(event.target as Element);
          if (index < 0) return;
          switch (event.key) {
            case "Home":
            case "Escape":
              if (event.key === "Escape" && active === "all") return;
              select("all");
              break;
            case "End":
              select("attention");
              break;
            case "ArrowLeft":
              select(modes[(index + modes.length - 1) % modes.length]);
              break;
            case "ArrowRight":
              select(modes[(index + 1) % modes.length]);
              break;
            default:
              return;
          }
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {modes.map((mode) => {
          const count = mode === "all" ? 0 : counts[mode];
          const label = labels[mode];
          const name = count ? label + " " + count : label;
          return (
            <button
              type="button"
              key={mode}
              data-filter={mode}
              class="t3p-sidebar-pill"
              aria-label={name}
              aria-pressed={mode === active}
              title={name}
              tabIndex={mode === active ? 0 : -1}
              onClick={() => onChange(mode === active ? "all" : mode)}
            >
              <SettingsIcon name={icons[mode]} size={15} />
              <span>{label}</span>
              {count > 0 && <span class="t3p-filter-count">{count}</span>}
            </button>
          );
        })}
      </div>
      {expanded !== undefined && active === "all" && (
        <button
          type="button"
          class="t3p-sidebar-fold-btn"
          data-t3p-fold-toggle
          aria-label={foldLabel}
          title={foldLabel}
          onClick={onFold}
        >
          <SettingsIcon name={expanded ? "fold" : "unfold"} size={15} />
        </button>
      )}
      {empty && (
        <div class="t3p-sidebar-empty">
          <span role="status">{labels.emptyFilter}</span>
          <button type="button" onClick={() => select("all")}>
            {labels.showAll}
          </button>
        </div>
      )}
    </>
  );
}
