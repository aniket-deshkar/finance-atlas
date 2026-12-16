import type { ReactNode } from "react";

const c = {
  em: "#10b981",
  sky: "#0ea5e9",
  cyan: "#06b6d4",
  ind: "#6366f1",
  vio: "#8b5cf6",
  amb: "#f59e0b",
  org: "#f97316",
  rose: "#f43f5e",
  cob: "#3b82f6",
} as const;

const dashboardIcon = <>
  <rect x="3" y="3" width="18" height="18" rx="6" fill={c.ind} fillOpacity=".18" stroke={c.ind} />
  <path d="M7.5 14v2.5" stroke={c.sky} strokeWidth="2.1" />
  <path d="M12 10.5v6" stroke={c.em} strokeWidth="2.1" />
  <path d="M16.5 7.5v9" stroke={c.amb} strokeWidth="2.1" />
</>;

const paths = {
  overview: dashboardIcon,
  dashboard: dashboardIcon,
  movement: <>
    <rect x="2" y="4" width="20" height="16" rx="5.5" fill={c.sky} fillOpacity=".15" stroke={c.ind} />
    <path d="M6.5 9.2h8.5l-2-2" stroke={c.em} strokeWidth="1.9" />
    <path d="M17.5 14.8H9l2 2" stroke={c.rose} strokeWidth="1.9" />
  </>,
  vault: <>
    <rect x="3" y="4" width="18" height="17" rx="5" fill={c.amb} fillOpacity=".18" stroke={c.amb} />
    <circle cx="12" cy="12.5" r="4" fill={c.cyan} fillOpacity=".24" stroke={c.ind} />
    <circle cx="12" cy="12.5" r="1.4" fill={c.em} stroke="none" />
    <path d="M7 4V2m10 2V2" stroke={c.amb} />
  </>,
  schedule: <>
    <rect x="3" y="5" width="18" height="16" rx="4.5" fill={c.sky} fillOpacity=".16" stroke={c.cob} />
    <path d="M3 9.8h18" stroke={c.rose} strokeWidth="1.9" />
    <path d="M8 3v4m8-4v4" stroke={c.rose} />
    <circle cx="8.5" cy="14.5" r="1.3" fill={c.em} stroke="none" />
    <circle cx="12" cy="14.5" r="1.3" fill={c.amb} stroke="none" />
    <circle cx="15.5" cy="14.5" r="1.3" fill={c.vio} stroke="none" />
  </>,
  target: <>
    <circle cx="12" cy="12" r="8.5" fill={c.rose} fillOpacity=".15" stroke={c.rose} />
    <circle cx="12" cy="12" r="4.8" fill={c.amb} fillOpacity=".22" stroke={c.amb} />
    <circle cx="12" cy="12" r="2" fill={c.em} stroke="none" />
    <path d="m12.8 11.2 7.2-7.2m-3.6 0H20v3.6" stroke={c.em} />
  </>,
  layers: <>
    <path d="m3 8 9-4.5L21 8l-9 4.5z" fill={c.ind} fillOpacity=".26" stroke={c.ind} />
    <path d="m3 12 9 4.5L21 12" stroke={c.sky} />
    <path d="m3 16 9 4.5L21 16" stroke={c.em} />
  </>,
  chart: <>
    <rect x="3.5" y="10" width="3.2" height="9.5" rx="1.2" fill={c.sky} fillOpacity=".28" stroke={c.sky} />
    <rect x="8.8" y="6" width="3.2" height="13.5" rx="1.2" fill={c.em} fillOpacity=".28" stroke={c.em} />
    <rect x="14.1" y="12.5" width="3.2" height="7" rx="1.2" fill={c.amb} fillOpacity=".3" stroke={c.amb} />
    <rect x="19" y="4" width="2.2" height="15.5" rx="1.1" fill={c.vio} fillOpacity=".35" stroke={c.vio} />
  </>,
  receipt: <>
    <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" fill={c.sky} fillOpacity=".16" stroke={c.cob} />
    <path d="M9 8h6" stroke={c.em} strokeWidth="1.9" />
    <path d="M9 12h6" stroke={c.ind} />
    <path d="M9 16h3.5" stroke={c.amb} />
  </>,
  sliders: <>
    <path d="M4 7h5.5M14.5 7H20" stroke={c.ind} />
    <circle cx="12" cy="7" r="2.3" fill={c.vio} fillOpacity=".28" stroke={c.vio} />
    <path d="M4 17h9.5M18.5 17H20" stroke={c.em} />
    <circle cx="16" cy="17" r="2.3" fill={c.em} fillOpacity=".28" stroke={c.em} />
  </>,
  compass: <>
    <circle cx="12" cy="12" r="9" fill={c.cyan} fillOpacity=".16" stroke={c.cyan} />
    <path d="M12 3v1.8M21 12h-1.8M12 21v-1.8M3 12h1.8" stroke={c.sky} />
    <polygon points="15.6,8.4 13.4,13.4 10.6,10.6" fill={c.em} stroke={c.em} />
    <polygon points="8.4,15.6 10.6,10.6 13.4,13.4" fill={c.rose} stroke={c.rose} />
  </>,
  chat: <>
    <path d="M20 11.2a8 8 0 0 1-8 8H5.5L2.5 21.5V11.2a8.8 8.8 0 0 1 17.5 0Z" fill={c.em} fillOpacity=".18" stroke={c.em} />
    <circle cx="8" cy="11.2" r="1.25" fill={c.sky} stroke="none" />
    <circle cx="12" cy="11.2" r="1.25" fill={c.vio} stroke="none" />
    <circle cx="16" cy="11.2" r="1.25" fill={c.amb} stroke="none" />
  </>,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  eye: <>
    <path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z" fill={c.sky} fillOpacity=".15" stroke={c.ind} />
    <circle cx="12" cy="12" r="2.7" fill={c.sky} fillOpacity=".35" stroke={c.sky} />
  </>,
  eyeOff: <>
    <path d="M10.7 5.1A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a13.2 13.2 0 0 1-1.7 2.7" stroke={c.ind} />
    <path d="M6.6 6.6A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.4-1.6" stroke={c.sky} />
    <path d="m2.5 2.5 19 19" stroke={c.rose} strokeWidth="1.9" />
  </>,
  file: <>
    <path d="M5 3h9l5 5v13H5z" fill={c.sky} fillOpacity=".16" stroke={c.cob} />
    <path d="M14 3v5h5" fill={c.amb} fillOpacity=".32" stroke={c.amb} />
    <path d="M8 12.5h8" stroke={c.em} />
    <path d="M8 16.5h6" stroke={c.ind} />
  </>,
  vehicle: <>
    <path d="m4.5 11 2-5.5h11l2 5.5H4.5z" fill={c.cyan} fillOpacity=".22" stroke={c.cob} />
    <rect x="3" y="11" width="18" height="6.5" rx="1.8" fill={c.cob} fillOpacity=".2" stroke={c.ind} />
    <circle cx="7" cy="14.2" r="1.1" fill={c.amb} stroke="none" />
    <circle cx="17" cy="14.2" r="1.1" fill={c.amb} stroke="none" />
    <path d="M5.5 17.5V20m13-2.5V20" stroke={c.ind} />
  </>,
  sun: <>
    <circle cx="12" cy="12" r="4.3" fill={c.amb} fillOpacity=".35" stroke={c.amb} />
    <path d="M12 2.2v2.1M12 19.7v2.1M2.2 12h2.1M19.7 12h2.1M5.1 5.1l1.5 1.5M17.4 17.4l1.5 1.5M5.1 18.9l1.5-1.5M17.4 6.6l1.5-1.5" stroke={c.org} />
  </>,
  moon: <>
    <path d="M20.5 13.5A8.5 8.5 0 0 1 10.5 3.5a8.5 8.5 0 1 0 10 10Z" fill={c.ind} fillOpacity=".26" stroke={c.ind} />
    <circle cx="17.5" cy="6.2" r="1.2" fill={c.amb} stroke="none" />
    <circle cx="19.5" cy="9.5" r=".8" fill={c.cyan} stroke="none" />
  </>,
  activity: <>
    <path d="M3 3v18h18" stroke={c.sky} />
    <path d="m5.5 15 4.5-5.5 4.2 3.5L20 5.5" stroke={c.em} strokeWidth="2" />
    <circle cx="20" cy="5.5" r="1.6" fill={c.amb} stroke="none" />
  </>,
  wallet: <>
    <path d="M19 7V4.5H5.5a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h14.5V7H5.5a1.2 1.2 0 0 1 0-2.4" fill={c.amb} fillOpacity=".2" stroke={c.amb} />
    <rect x="14.5" y="11" width="6.5" height="6" rx="1.4" fill={c.em} fillOpacity=".28" stroke={c.em} />
    <circle cx="17.5" cy="14" r="1" fill={c.em} stroke="none" />
  </>,
  card: <>
    <rect x="2" y="5" width="20" height="14" rx="3" fill={c.ind} fillOpacity=".2" stroke={c.ind} />
    <path d="M2 10h20" stroke={c.sky} strokeWidth="2" />
    <rect x="5.5" y="13.5" width="3.8" height="2.6" rx=".7" fill={c.amb} stroke="none" />
    <circle cx="16.2" cy="14.8" r="1.4" fill={c.rose} stroke="none" />
    <circle cx="18.2" cy="14.8" r="1.4" fill={c.amb} fillOpacity=".85" stroke="none" />
  </>,
  goals: <>
    <path d="M5.5 21V3.5" stroke={c.amb} strokeWidth="2" />
    <path d="M5.5 4.5c4.5-3.2 8.5 3.2 14 0v9c-5.5 3.2-9.5-3.2-14 0z" fill={c.rose} fillOpacity=".22" stroke={c.rose} />
    <circle cx="12.2" cy="9" r="1.5" fill={c.amb} stroke="none" />
  </>,
  settings: <>
    <path d="m10 3-.6 2.2-1.6.9-2.2-.6-2 3.4L5.2 11v2l-1.6 2.1 2 3.4 2.2-.6 1.6.9.6 2.2h4l.6-2.2 1.6-.9 2.2.6 2-3.4-1.6-2.1v-2l1.6-2.1-2-3.4-2.2.6-1.6-.9L14 3z" fill={c.ind} fillOpacity=".18" stroke={c.ind} />
    <circle cx="12" cy="12" r="3.1" fill={c.cyan} fillOpacity=".3" stroke={c.cyan} />
  </>,
  lock: <>
    <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke={c.amb} />
    <rect x="5" y="10" width="14" height="11" rx="2.5" fill={c.amb} fillOpacity=".22" stroke={c.amb} />
    <circle cx="12" cy="15.5" r="1.5" fill={c.em} stroke="none" />
  </>,
  unlock: <>
    <path d="M8 11V7a4 4 0 0 1 7.6-1.7" stroke={c.em} />
    <rect x="5" y="11" width="14" height="10" rx="2.5" fill={c.em} fillOpacity=".22" stroke={c.em} />
    <circle cx="12" cy="16" r="1.4" fill={c.sky} stroke="none" />
  </>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" fill={c.sky} fillOpacity=".12" /><path d="m16 16 5 5" /></>,
  calendar: <>
    <rect x="3" y="5" width="18" height="16" rx="3" fill={c.sky} fillOpacity=".15" stroke={c.cob} />
    <path d="M3 10h18" stroke={c.rose} strokeWidth="1.9" />
    <path d="M7.5 3v4M16.5 3v4" stroke={c.rose} />
    <circle cx="8" cy="14" r="1.2" fill={c.em} stroke="none" />
    <circle cx="12" cy="14" r="1.2" fill={c.amb} stroke="none" />
    <circle cx="16" cy="14" r="1.2" fill={c.ind} stroke="none" />
    <circle cx="8" cy="17.5" r="1.2" fill={c.sky} stroke="none" />
  </>,
  bell: <>
    <path d="M18 8.2a6 6 0 0 0-12 0c0 6.8-3 6.8-3 8.8h18c0-2-3-2-3-8.8" fill={c.amb} fillOpacity=".22" stroke={c.amb} />
    <path d="M10 20.8h4" stroke={c.org} />
    <circle cx="18.2" cy="5.5" r="2.1" fill={c.rose} stroke="none" />
  </>,
  left: <path d="m14 6-6 6 6 6" />,
  right: <path d="m10 6 6 6-6 6" />,
  up: <path d="m18 15-6-6-6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  expand: <path d="M13 5h6v6m0-6-7 7M11 19H5v-6m0 6 7-7" />,
  send: <path d="m5 12 7-7 7 7m-7-7v15" />,
  sparkle: <>
    <path d="M12 2c1.3 6.4 3.6 8.7 10 10-6.4 1.3-8.7 3.6-10 10C10.7 15.6 8.4 13.3 2 12c6.4-1.3 8.7-3.6 10-10Z" fill={c.vio} fillOpacity=".26" stroke={c.vio} />
    <circle cx="18.5" cy="5.5" r="1.4" fill={c.cyan} stroke="none" />
    <circle cx="5.5" cy="18.5" r="1.1" fill={c.amb} stroke="none" />
  </>,
  bot: <>
    <path d="M12 8V4.2H8.5" stroke={c.cyan} />
    <circle cx="8" cy="4.2" r="1.3" fill={c.cyan} stroke="none" />
    <rect x="4" y="8" width="16" height="12" rx="4.2" fill={c.ind} fillOpacity=".2" stroke={c.ind} />
    <path d="M2 14h2M20 14h2" stroke={c.vio} />
    <circle cx="9.4" cy="13.8" r="1.3" fill={c.em} stroke="none" />
    <circle cx="14.6" cy="13.8" r="1.3" fill={c.em} stroke="none" />
  </>,
  trash: <>
    <path d="M4 7h16" stroke={c.rose} />
    <path d="M9 7V4h6v3" stroke={c.amb} />
    <path d="m19 7-1 13H6L5 7" fill={c.rose} fillOpacity=".15" stroke={c.rose} />
    <path d="M10 11v5m4-5v5" stroke={c.rose} />
  </>,
  edit: <>
    <path d="M12 20h9" stroke={c.sky} />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" fill={c.amb} fillOpacity=".24" stroke={c.ind} />
  </>,
  filter: <><path d="M3 6h18" stroke={c.sky} /><path d="M7 12h10" stroke={c.vio} /><path d="M10 18h4" stroke={c.em} /></>,
  refresh: <>
    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.7 2.7L3 8" stroke={c.sky} />
    <path d="M3 3v5h5" stroke={c.sky} />
    <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.7-2.7L21 16" stroke={c.em} />
    <path d="M16 16h5v5" stroke={c.em} />
  </>,
  download: <>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" stroke={c.cob} />
    <path d="m7 10 5 5 5-5M12 15V3" stroke={c.em} strokeWidth="2" />
  </>,
  print: <>
    <path d="M6 9V2h12v7" fill={c.sky} fillOpacity=".18" stroke={c.cob} />
    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" fill={c.vio} fillOpacity=".16" stroke={c.ind} />
    <rect x="6" y="14" width="12" height="8" fill={c.em} fillOpacity=".2" stroke={c.em} />
  </>,
  globe: <>
    <circle cx="12" cy="12" r="9" fill={c.sky} fillOpacity=".18" stroke={c.sky} />
    <path d="M3.6 9h16.8M3.6 15h16.8" stroke={c.cyan} />
    <path d="M12 3a14.5 14.5 0 0 1 0 18M12 3a14.5 14.5 0 0 0 0 18" stroke={c.em} />
  </>,
  clock: <>
    <circle cx="12" cy="12" r="9" fill={c.vio} fillOpacity=".16" stroke={c.vio} />
    <path d="M12 7v5l3.2 2" stroke={c.amb} strokeWidth="2" />
  </>,
  external: <><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><path d="M15 3h6v6M10 14 21 3" /></>,
  bank: <>
    <polygon points="3,9 12,4 21,9" fill={c.sky} fillOpacity=".26" stroke={c.cob} />
    <path d="M5.5 10.5V17m4.3-6.5V17m4.4-6.5V17m4.3-6.5V17" stroke={c.ind} />
    <path d="M3 20h18" stroke={c.em} strokeWidth="2" />
  </>,
  income: <>
    <path d="M4 16v5h16v-5" stroke={c.cob} />
    <path d="M12 3v12m-5-5 5 5 5-5" stroke={c.em} strokeWidth="2" />
  </>,
  expense: <>
    <path d="M4 16v5h16v-5" stroke={c.amb} />
    <path d="M12 15V3m-5 5 5-5 5 5" stroke={c.rose} strokeWidth="2" />
  </>,
  transfer: <>
    <path d="M3 7h18m-4-4 4 4-4 4" stroke={c.sky} strokeWidth="1.9" />
    <path d="M21 17H3m4-4-4 4 4 4" stroke={c.em} strokeWidth="1.9" />
  </>,
  house: <>
    <path d="M5 9.5V21h14V9.5" fill={c.amb} fillOpacity=".18" stroke={c.amb} />
    <path d="m3 10 9-7 9 7" stroke={c.rose} strokeWidth="2" />
    <rect x="9.5" y="14" width="5" height="7" fill={c.sky} fillOpacity=".3" stroke={c.sky} />
  </>,
  shield: <>
    <path d="M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7z" fill={c.em} fillOpacity=".22" stroke={c.em} />
    <path d="m8.2 12 2.8 2.8 5-5.5" stroke={c.amb} strokeWidth="2" />
  </>,
  fingerprint: <>
    <path d="M12 10a2 2 0 0 0-2 2c0 1-.1 2.5-.6 4M14 13.1c0 2.4 0 4.5-1 6.9" stroke={c.cyan} />
    <path d="M17.3 19c.4-1.7.7-3.4.7-7a6 6 0 0 0-10.3-4.2M6 12c0 1.4-.2 3-.8 4.4" stroke={c.ind} />
    <path d="M2 12a10 10 0 0 1 18-6m1.8 4.2c.1.6.2 1.2.2 1.8 0 1.8-.1 3.3-.4 4.7" stroke={c.em} />
  </>,
  key: <>
    <circle cx="7.5" cy="15.5" r="4.5" fill={c.amb} fillOpacity=".28" stroke={c.amb} />
    <path d="m21 2-9.6 9.6M15.5 7.5l3 3L21 8l-3-3" stroke={c.org} strokeWidth="1.9" />
  </>,
  logout: <>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" stroke={c.amb} />
    <path d="M16 17l5-5-5-5M21 12H9" stroke={c.rose} strokeWidth="1.9" />
  </>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" fill={c.sky} fillOpacity=".15" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></>,
  check: <path d="m5 12 5 5 10-10" />,
  more: <><circle cx="12" cy="5" r="1" fill={c.ind} stroke="none" /><circle cx="12" cy="12" r="1" fill={c.sky} stroke="none" /><circle cx="12" cy="19" r="1" fill={c.em} stroke="none" /></>
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return <svg className={"icon " + className} data-icon={name} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
