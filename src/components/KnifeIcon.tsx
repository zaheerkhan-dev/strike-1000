/** The knife's outline, for the ammo dock, the kill feed and the touch slot. */
export function KnifeIcon({ width = 44, className }: { width?: number; className?: string }) {
  return (
    <svg width={width} height={width * 0.25} viewBox="0 0 88 22" fill="currentColor" className={className} aria-label="Knife" role="img">
      <path d="M31 6h26q12 1 27 7q-12 5-24 4H31z" />
      <path d="M26 1h3v20h-3z" />
      <path d="M4 5q11 3 21 1v10q-10-2-21 1q-3-6 0-12z" opacity="0.72" />
    </svg>
  );
}
