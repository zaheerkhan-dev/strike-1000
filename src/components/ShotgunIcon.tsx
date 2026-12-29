/** The pump shotgun from the side, in the colour of the text around it. */
export function ShotgunIcon({ width = 30 }: { width?: number }) {
  return (
    <svg width={width} height={(width * 14) / 60} viewBox="0 0 60 14" fill="currentColor" aria-hidden="true">
      <path d="M0 3.2 L14 2.6 L15.5 1.8 H29 V3 H60 V4.4 H29 V5.6 H54 V7 H45 V8 H32 V7 H29 L22 7.4 L21.5 9.4 H17.5 L17 7.6 L15.6 7.8 L14.2 13 H10.6 L11.8 7.4 L9 7.2 L0.6 10.8 Z" />
    </svg>
  );
}
