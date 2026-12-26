import React from 'react';
import { useBackPlaces } from '@/hooks/useBackCloses';
import type { Held } from '@/hooks/useLeaving';

/** Its places in the history, for a form that can also be drawn without a router. */
export const BackPlaces: React.FC<Held & { places: number }> = ({ places, held, back }) => {
  useBackPlaces(places, held, back);
  return null;
};
