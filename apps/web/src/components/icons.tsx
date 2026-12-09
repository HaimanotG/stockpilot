import type { SVGProps } from 'react';

export type IconName =
  | 'overview'
  | 'inventory'
  | 'orders'
  | 'approvals'
  | 'agent'
  | 'reports'
  | 'settings'
  | 'sparkle'
  | 'arrowUpRight'
  | 'arrowRight'
  | 'check'
  | 'close'
  | 'chevronDown'
  | 'chevronRight'
  | 'search'
  | 'bell'
  | 'logout'
  | 'refresh'
  | 'send'
  | 'clock'
  | 'alert'
  | 'box'
  | 'truck'
  | 'brain'
  | 'command'
  | 'play'
  | 'menu'
  | 'external'
  | 'calendar'
  | 'mail'
  | 'sheet'
  | 'shield'
  | 'plus'
  | 'filter'
  | 'download'
  | 'receipt';

const PATHS: Record<IconName, string> = {
  overview: 'M3 12h7V3H3v9Zm0 9h7v-6H3v6Zm11 0h7V12h-7v9Zm0-18v6h7V3h-7Z',
  inventory: 'M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9Zm0 0 8 4.5m0 0 8-4.5M12 12v9',
  orders: 'M6 3h9l4 4v14H6V3Zm9 0v4h4M9 12h7M9 16h7',
  approvals: 'M9 11.5 11.5 14l4.5-5M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18Z',
  agent: 'M12 3v3m0 12v3M3 12h3m12 0h3M7.8 7.8l-2.1-2.1m12.6 12.6-2.1-2.1m0-8.4 2.1-2.1M5.7 18.3l2.1-2.1M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  reports: 'M7 3h10v18H7V3Zm3 5h4M10 12h4M10 16h4',
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm8-3.5c0-.5 0-1-.1-1.4l2-1.6-2-3.4-2.4 1a8 8 0 0 0-2.4-1.4L14.7 2h-4l-.4 2.7c-.9.3-1.7.8-2.4 1.4l-2.4-1-2 3.4 2 1.6c0 .4-.1.9-.1 1.4s0 1 .1 1.4l-2 1.6 2 3.4 2.4-1c.7.6 1.5 1.1 2.4 1.4l.4 2.7h4l.4-2.7c.9-.3 1.7-.8 2.4-1.4l2.4 1 2-3.4-2-1.6c.1-.4.1-.9.1-1.4Z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Zm7 11 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z',
  arrowUpRight: 'M7 17 17 7m0 0H8m9 0v9',
  arrowRight: 'M4 12h16m0 0-6-6m6 6-6 6',
  check: 'm5 13 4 4L19 7',
  close: 'M6 6l12 12M18 6 6 18',
  chevronDown: 'm6 9 6 6 6-6',
  chevronRight: 'm9 6 6 6-6 6',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.3-4.3',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4',
  logout: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l-5-5 5-5M5 12h11',
  refresh: 'M20 11a8 8 0 0 0-14-4L3 10m0 0V4m0 6h6M4 13a8 8 0 0 0 14 4l3-3m0 0v6m0-6h-6',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v5l3 2',
  alert: 'M12 3 2 21h20L12 3Zm0 6v5m0 3h.01',
  box: 'M21 8 12 3 3 8v8l9 5 9-5V8Zm-9 5L3 8m9 5 9-5m-9 5v8',
  truck: 'M3 6h11v11H3V6Zm11 4h4l3 3v4h-7v-7ZM7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  brain: 'M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8V15a3 3 0 0 0 4 2.8V20h3v-2.2A3 3 0 0 0 16 15v-2.2A3 3 0 0 0 15 7a3 3 0 0 0-3-3H9Zm3 0v16',
  command: 'M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6Z',
  play: 'M8 5v14l11-7L8 5Z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  external: 'M14 4h6v6m0-6-8 8M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5',
  calendar: 'M7 3v3m10-3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1Z',
  mail: 'M3 6h18v12H3V6Zm0 0 9 7 9-7',
  sheet: 'M5 3h14v18H5V3Zm0 6h14M5 15h14M10 3v18',
  shield: 'M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Zm-2 9 1.5 1.5L14 10',
  plus: 'M12 5v14M5 12h14',
  filter: 'M3 5h18l-7 8v6l-4-2v-4L3 5Z',
  download: 'M12 3v12m0 0 4-4m-4 4-4-4M4 21h16',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6M9 12h6M9 16h3',
};

export function Icon({
  name,
  className = 'h-4 w-4',
  ...props
}: { name: IconName; className?: string } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Logo({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true">
      <rect x="1" y="1" width="26" height="26" rx="7" fill="#D8FF4F" />
      <path d="M8 18.5V12h3v6.5H8Zm4.5 0V8h3v10.5h-3Zm4.5 0V14h3v4.5h-3Z" fill="#0A0B0C" />
    </svg>
  );
}
