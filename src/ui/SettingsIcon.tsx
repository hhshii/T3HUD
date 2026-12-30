// Consistent line weight and optical size with the native T3 settings sidebar.
const paths = {
  list: "M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5",
  pin: "M7 3h10m-1 0v6l3 4v2H5v-2l3-4V3m4 12v6",
  inbox: "M3 14l3-9h12l3 9v5H3zM3 14h6l1.5 2h3l1.5-2h6",
  fold: "m7 4 5 5 5-5M7 20l5-5 5 5",
  unfold: "m7 9 5-5 5 5M7 15l5 5 5-5",
  models: "m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5",
  chat: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Zm2 5h10M7 13h6",
  forward: "m9 5 7 7-7 7",
  filter: "M3 6h18M6 12h12m-9 6h6",
  eye: "M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  focus:
    "M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3m13 5h3a2 2 0 0 0 2-2v-3M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  grow: "M5 9V5h4m6 0h4v4M5 15v4h4m6 0h4v-4",
  shrink: "M5 9h4V5m6 0v4h4M5 15h4v4m6 0v-4h4",
  back: "m14.5 5-7 7 7 7",
  target:
    "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M12 2v4m0 12v4M2 12h4m12 0h4M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  plus: "M5 12h14M12 5v14",
  motion: "M3 12h2m2-5v10m4-14v18m4-14v10m4-8v6m3-3h-1",
  sidebar:
    "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16M5.7 8H6m-.3 4H6",
  layout: "M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 9h18M15 9v11",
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
