import type { ReactNode } from "react";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function GearIcon() {
  return (
    <Icon>
      <path d="M10 3h4l.6 2.6 2 .9 2.3-1.3 2 3.5-1.9 1.8v3l1.9 1.8-2 3.5-2.3-1.3-2 .9-.6 2.6h-4l-.6-2.6-2-.9-2.3 1.3-2-3.5L5 13.5v-3L3.1 8.7l2-3.5 2.3 1.3 2-.9z" />
      <circle cx="12" cy="12" r="2.75" />
    </Icon>
  );
}

export function FullscreenIcon({ fullscreen }: { fullscreen: boolean }) {
  return (
    <Icon>
      <path
        d={
          fullscreen
            ? "M8 3v5H3m13-5v5h5M8 21v-5H3m13 5v-5h5"
            : "M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5"
        }
      />
    </Icon>
  );
}

export function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <Icon>
      <path d="M3 9h4l5-4v14l-5-4H3z" />
      <path d={muted ? "m16 9 5 6m0-6-5 6" : "M16 9a4.2 4.2 0 0 1 0 6m3-9a8.5 8.5 0 0 1 0 12"} />
    </Icon>
  );
}
