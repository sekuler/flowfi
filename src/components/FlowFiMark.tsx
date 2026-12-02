import { useId } from "react";

// FlowFi's official F emblem (two blades on a FlowFi-blue tile), the same drawing as the app header's mark in App.tsx.
export default function FlowFiMark({ size = 32 }: { size?: number }) {
  const id = "ffm" + useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={{ flexShrink: 0, display: "block", overflow: "visible" }}>
      <defs>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5B78FF" /><stop offset="1" stopColor="#2238C9" /></linearGradient>
        <linearGradient id={`${id}h`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFFFFF" stopOpacity="0.28" /><stop offset="0.5" stopColor="#FFFFFF" stopOpacity="0" /></linearGradient>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFFFFF" /><stop offset="1" stopColor="#E4EAFF" /></linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#EEF2FF" /><stop offset="1" stopColor="#C9D5FF" /></linearGradient>
        <filter id={`${id}s`} x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="2" floodColor="#0B1680" floodOpacity="0.35" /></filter>
      </defs>
      <rect width="100" height="100" rx="26" fill={`url(#${id}t)`} />
      <rect width="100" height="100" rx="26" fill={`url(#${id}h)`} />
      <g filter={`url(#${id}s)`} transform="translate(-4.5 -1)">
        <path fill={`url(#${id}a)`} d="M24 30C24 22 30 16 38 16H80C84 16 85.5 20 83 23C77 32 68 38 56 38H41C33 38 27 41 24 47Z" />
        <path fill={`url(#${id}b)`} d="M24 60C24 51 30 45 39 45H68C72 45 73.5 49 71 52C66 59 58 63 49 63H46C38 63 33 67 31 74L28.8 83C28 86 24 86 24 82Z" />
      </g>
    </svg>
  );
}
