/** Lobby cards for the playable maps. Light data only; geometry loads later. */
import { MAP_VAULT_THUMB_URL } from '../assets/ui/lobby-art-data';
import type { MapId } from '../types';

export interface MapCard {
  id: MapId;
  name: string;
  blurb: string;
  thumb: string;
}

export const MAP_CARDS: MapCard[] = [
  { id: 'vault', name: 'Sandstone Vault', blurb: 'Close-quarters arena · Breakable masonry cover', thumb: MAP_VAULT_THUMB_URL },
  { id: 'long-second', name: 'The Long Second', blurb: 'Cliffside estate · 3 lanes · Built for 10v10', thumb: '/images/map-long-second-thumb.webp' },
];

export const mapCard = (id: MapId): MapCard => MAP_CARDS.find((m) => m.id === id) ?? MAP_CARDS[0];
