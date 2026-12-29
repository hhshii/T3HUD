// Consistent line weight and optical size with the native T3 settings sidebar.
const paths = {
  plus: "M5 12h14M12 5v14",
  all: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  colors:
    "M12 3a9 9 0 1 0 0 18h1a2.2 2.2 0 0 0 1.8-3.5 2.1 2.1 0 0 1 1.7-3.4H18c2 0 3-1.2 3-3.1 0-4.4-4-8-9-8ZM7 12h.1M10 8h.1M15 8.5h.1M8.5 16h.1",
  motion: "M3 12h2m2-5v10m4-14v18m4-14v10m4-8v6m3-3h-1",
  sidebar:
    "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16M5.7 8H6m-.3 4H6",
  layout: "M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 9h18M15 9v11",
  code: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  tokens: "M2 12h5l3-9 5 18 3-9h4",
  search: "M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15 15l6 6",
  undo: "M9 5 3.5 10.5 9 16M4 10.5h10.5a6 6 0 0 1 6 6V19",
  redo: "M15 5l5.5 5.5L15 16m5-5.5H9.5a6 6 0 0 0-6 6V19",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  reset: "M3.5 10A8.5 8.5 0 1 1 5 17M3.5 4v6h6",
  check: "m5 12 4 4L19 6",
  close: "m6 6 12 12M6 18 18 6",
  choose: "m7 9 5-5 5 5m-10 6 5 5 5-5",
  import: "M12 15V3M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  export: "M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4",
  error: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v6m0 4h.1",
};
export function SettingsIcon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={name === "more" ? 3.4 : name === "check" ? 2.8 : 1.8}
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
