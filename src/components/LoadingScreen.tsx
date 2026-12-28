/**
 * Shown from the click on Play until the match can run without loading
 * anything more: the map, how far along it is, and one thing worth knowing.
 */
import { useEffect, useState } from 'react';
import { mapCard } from '../game/map/map-list';
import type { MapId } from '../game/types';

const EVERY_MAP = ['Hold Shift to walk without a sound', 'Shots through thin cover still hurt', 'Headshots end fights early'];
const TIPS: Partial<Record<MapId, string[]>> = {
  'long-second': [
    'Parked cars start. Press E beside one and drive',
    'Kick a door with F. Anyone right behind it gets hurt',
    'Space takes you through windows and over railings',
    'A car that burns blows up a few seconds later. Get out, or aim it',
    'The siren means the bomb is coming. Leave the house',
    'Shoot the chandelier when someone stands under it',
    'The Stopwatch hangs bolts in the air. Release them all at once',
  ],
};
const TIP_SECONDS = 4.5;

export function LoadingScreen({ map, share, what, touch, onQuit }: { map: MapId; share: number; what: string; touch: boolean; onQuit: () => void }) {
  const card = mapCard(map);
  const tips = [...(TIPS[map] ?? []), ...EVERY_MAP].filter((t) => !touch || !/Shift|Space|Press E|with F/.test(t));
  const [n, setN] = useState(() => Math.floor(Math.random() * tips.length));

  useEffect(() => {
    const id = window.setInterval(() => setN((k) => k + 1), TIP_SECONDS * 1000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onQuit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onQuit]);

  const percent = Math.round(Math.min(1, share) * 100);
  return (
    <div data-testid="loading" className="absolute inset-0 z-40 overflow-hidden bg-[#07090d]">
      <img src={card.thumb} alt="" className="absolute inset-0 h-full w-full scale-105 object-cover" style={{ opacity: 0.2 + share * 0.45, transition: 'opacity 400ms linear' }} />
      <div className="absolute inset-0" style={{ background: 'linear-gradient(to top, rgba(5,7,10,0.94) 6%, rgba(5,7,10,0.35) 60%, rgba(5,7,10,0.55))' }} />
      <div className="absolute inset-x-0 bottom-0 px-6 pb-8 sm:px-14 sm:pb-14">
        <h1 className="font-heading text-[34px] font-bold leading-none text-white sm:text-[60px]">{card.name}</h1>
        <p className="mt-4 min-h-[22px] max-w-[560px] text-[15px] text-[#e4e8ee]">{tips[n % tips.length]}</p>
        <div className="mt-6 flex items-end justify-between gap-4 text-white">
          <span role="status" className="text-[13px] text-[#c4cbd5]">{what}</span>
          <span className="font-heading text-[22px] font-bold leading-none" aria-hidden="true">{percent}%</span>
        </div>
        <div role="progressbar" aria-label="Loading the match" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-2 h-[6px] w-full overflow-hidden rounded-full bg-[rgba(255,255,255,0.16)]">
          <div className="h-full origin-left rounded-full bg-[var(--orunk-accent)]" style={{ transform: `scaleX(${share})`, transition: 'transform 220ms ease-out' }} />
        </div>
        <button type="button" onClick={onQuit} className="mt-4 min-h-[44px] text-[13px] font-semibold text-[#c4cbd5] hover:text-white">
          Back to lobby
        </button>
      </div>
    </div>
  );
}
