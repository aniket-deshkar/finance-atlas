import type { ReactNode } from "react";

const paths = {
  overview: <>
    <rect x="3" y="3" width="7" height="9" rx="1.5" />
    <rect x="14" y="3" width="7" height="5" rx="1.5" />
    <rect x="14" y="12" width="7" height="9" rx="1.5" />
    <rect x="3" y="16" width="7" height="5" rx="1.5" />
  </>,
  dashboard: <>
    <rect x="3" y="3" width="7" height="9" rx="1.5" />
    <rect x="14" y="3" width="7" height="5" rx="1.5" />
    <rect x="14" y="12" width="7" height="9" rx="1.5" />
    <rect x="3" y="16" width="7" height="5" rx="1.5" />
  </>,
  movement: <>
    <path d="M7 16V4m0 0-3 3m3-3 3 3" />
    <path d="M17 8v12m0 0-3-3m3 3 3-3" />
  </>,
  vault: <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="12" cy="12" r="3" />
    <path d="M7 5V3m10 2V3" />
  </>,
  schedule: <>
    <rect x="3" y="4" width="18" height="17" rx="2" />
    <path d="M8 2v4m8-4v4M3 10h18" />
    <path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01" />
  </>,
  target: <>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.5" />
  </>,
  layers: <>
    <path d="m12 3 9 4.5-9 4.5-9-4.5Z" />
    <path d="m3 12 9 4.5 9-4.5" />
    <path d="m3 16.5 9 4.5 9-4.5" />
  </>,
  chart: <>
    <path d="M3 3v18h18" />
    <path d="M8 16v-5" />
    <path d="M13 16V8" />
    <path d="M18 16v-3" />
  </>,
  receipt: <>
    <path d="M5 3h14v18l-2.5-1.5-2.5 1.5-2-1.5-2 1.5-2.5-1.5L5 21Z" />
    <path d="M9 8h6M9 12h6M9 16h4" />
  </>,
  sliders: <>
    <path d="M4 7h4m4 0h8" />
    <circle cx="10" cy="7" r="2" />
    <path d="M4 17h8m4 0h4" />
    <circle cx="14" cy="17" r="2" />
  </>,
  compass: <>
    <circle cx="12" cy="12" r="9" />
    <polygon points="15.5,8.5 13.5,13.5 8.5,15.5 10.5,10.5" />
  </>,
  chat: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  eye: <>
    <path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
  </>,
  eyeOff: <>
    <path d="M9.9 4.2A9.1 9.1 0 0 1 12 4c6.5 0 10 8 10 8a17.2 17.2 0 0 1-2.6 3.5M6.6 6.6A17.7 17.7 0 0 0 2 12s3.5 8 10 8a9.8 9.8 0 0 0 5.4-1.6" />
    <path d="M2 2l20 20" />
  </>,
  file: <>
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z" />
    <path d="M14 3v6h6M8 13h8M8 17h5" />
  </>,
  vehicle: <>
    <path d="M5 11 6.8 6h10.4L19 11" />
    <rect x="3" y="11" width="18" height="6" rx="2" />
    <circle cx="7" cy="14" r="1" />
    <circle cx="17" cy="14" r="1" />
    <path d="M6 17v2m12-2v2" />
  </>,
  sun: <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4" />
  </>,
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />,
  activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  wallet: <>
    <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2" />
    <path d="M21 12h-5a2 2 0 0 0 0 4h5v-4Z" />
  </>,
  card: <>
    <rect x="2" y="5" width="20" height="14" rx="2.5" />
    <path d="M2 10h20M6 15h4" />
  </>,
  goals: <>
    <path d="M5 21V4" />
    <path d="M5 5h12l-2 4 2 4H5" />
  </>,
  settings: <>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
  </>,
  lock: <>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </>,
  unlock: <>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 7.6-1.7" />
  </>,
  search: <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-4.3-4.3" />
  </>,
  calendar: <>
    <rect x="3" y="4" width="18" height="17" rx="2" />
    <path d="M8 2v4m8-4v4M3 10h18" />
  </>,
  bell: <>
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </>,
  left: <path d="m14 6-6 6 6 6" />,
  right: <path d="m10 6 6 6-6 6" />,
  up: <path d="m18 15-6-6-6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  expand: <path d="M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7" />,
  send: <path d="m5 12 7-7 7 7m-7-7v15" />,
  sparkle: <>
    <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z" />
    <path d="M19 16v3m-1.5-1.5h3" />
  </>,
  bot: <>
    <path d="M12 8V4H9" />
    <rect x="4" y="8" width="16" height="11" rx="3" />
    <path d="M2 13h2m16 0h2M9.5 13.5v.01m5 0v.01" />
  </>,
  trash: <>
    <path d="M3 6h18M8 6V4h8v2" />
    <path d="m19 6-1 14H6L5 6M10 11v5m4-5v5" />
  </>,
  edit: <>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </>,
  filter: <path d="M3 6h18M7 12h10m-7 6h4" />,
  refresh: <>
    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.7 2.7L3 8" />
    <path d="M3 3v5h5" />
    <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.7-2.7L21 16" />
    <path d="M16 16h5v5" />
  </>,
  download: <>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="m7 10 5 5 5-5M12 15V3" />
  </>,
  print: <>
    <path d="M6 9V3h12v6" />
    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
    <rect x="6" y="14" width="12" height="7" />
  </>,
  globe: <>
    <circle cx="12" cy="12" r="9" />
    <path d="M3.6 9h16.8M3.6 15h16.8" />
    <path d="M12 3a14.5 14.5 0 0 1 0 18M12 3a14.5 14.5 0 0 0 0 18" />
  </>,
  clock: <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </>,
  external: <>
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <path d="M15 3h6v6M10 14 21 3" />
  </>,
  bank: <>
    <polygon points="3,9 12,4 21,9" />
    <path d="M6 11v6m4-6v6m4-6v6m4-6v6M3 20h18" />
  </>,
  income: <>
    <path d="M12 4v12m0 0-4.5-4.5M12 16l4.5-4.5" />
    <path d="M4 17v3h16v-3" />
  </>,
  expense: <>
    <path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5" />
    <path d="M4 17v3h16v-3" />
  </>,
  transfer: <>
    <path d="M4 8h16m-3.5-3.5L20 8l-3.5 3.5" />
    <path d="M20 16H4m3.5-3.5L4 16l3.5 3.5" />
  </>,
  house: <>
    <path d="M4 10v10h16V10" />
    <path d="m2.5 11 9.5-7.5 9.5 7.5" />
    <path d="M9.5 20v-6h5v6" />
  </>,
  shield: <>
    <path d="M12 3 4 6.5v5.2c0 5 3.4 8.5 8 9.8 4.6-1.3 8-4.8 8-9.8V6.5Z" />
    <path d="m9 12 2 2 4-4.2" />
  </>,
  fingerprint: <>
    <path d="M12 10a2 2 0 0 0-2 2c0 1-.1 2.5-.6 4M14 13.1c0 2.4 0 4.5-1 6.9" />
    <path d="M17.3 19c.4-1.7.7-3.4.7-7a6 6 0 0 0-10.3-4.2M6 12c0 1.4-.2 3-.8 4.4" />
    <path d="M2 12a10 10 0 0 1 18-6m1.8 4.2c.1.6.2 1.2.2 1.8 0 1.8-.1 3.3-.4 4.7" />
  </>,
  key: <>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m21 2-9.6 9.6M15.5 7.5l3 3L21 8l-3-3" />
  </>,
  logout: <>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <path d="M16 17l5-5-5-5M21 12H9" />
  </>,
  copy: <>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V5a2 2 0 0 1 2-2h10" />
  </>,
  check: <path d="m5 12 5 5 10-10" />,
  camera: <>
    <path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Z" />
    <circle cx="12" cy="13" r="3.5" />
  </>,
  pin: <>
    <path d="M12 17v5" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 2-2V3H6v1a2 2 0 0 0 2 2 1 1 0 0 1 1 1v3.76Z" />
  </>,
  undo: <>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </>,
  more: <>
    <circle cx="12" cy="5" r="1.2" />
    <circle cx="12" cy="12" r="1.2" />
    <circle cx="12" cy="19" r="1.2" />
  </>,
  mail: <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" />
  </>,
  mic: <>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 10a7 7 0 0 0 14 0M12 17v4m-3 0h6" />
  </>,
  sidebar: <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </>
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return <svg className={"icon " + className} data-icon={name} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export function GoogleMark({ className = "" }: { className?: string }) {
  return <svg className={"icon atlas-google-mark " + className} viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5c-.2 1.2-.9 2.3-2 3v2.5h3.2c1.9-1.7 3.1-4.3 3.1-7.4Z" />
    <path fill="#34A853" d="M12 22c2.7 0 5-1 6.7-2.6l-3.2-2.5c-.9.6-2.1 1-3.5 1-2.7 0-4.9-1.8-5.7-4.3H3v2.6C4.7 19.6 8.1 22 12 22Z" />
    <path fill="#FBBC05" d="M6.3 13.6a6.1 6.1 0 0 1 0-3.2V7.8H3A10 10 0 0 0 2 12c0 1.6.4 3.1 1 4.2l3.3-2.6Z" />
    <path fill="#EA4335" d="M12 6.1c1.5 0 2.8.5 3.9 1.5l2.9-2.9C17 3 14.7 2 12 2 8.1 2 4.7 4.4 3 7.8l3.3 2.6C7.1 7.9 9.3 6.1 12 6.1Z" />
  </svg>;
}
