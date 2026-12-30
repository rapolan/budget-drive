import { useFollowHistory } from '@/hooks/useBackCloses';

/** App.tsx has this always. */
export const FollowHistory = () => {
  useFollowHistory();
  return null;
};
