import { useEffect, useState } from 'react';
import { useTenant } from '@/contexts/TenantContext';
import type { TenantNow } from '@/types';
import { addCalendarDays } from '@/utils/timeFormat';

export interface SchoolClock {
  /** The school's day, YYYY-MM-DD. null until the settings have loaded. */
  today: string | null;
  /** The school's time, HH:MM. */
  time: string;
}

interface Anchor extends SchoolClock {
  capturedAt: number;
}

const anchorTo = (now: TenantNow | null): Anchor => ({
  today: now?.today ?? null,
  time: now?.currentTime ?? '00:00',
  capturedAt: Date.now(),
});

// Advances a tenant-resolved "HH:MM" wall-clock reading by the real
// milliseconds elapsed since it was captured - never re-reads the browser's
// own clock (see docs/ARCHITECTURE.md §7). Past midnight the day moves on too.
function advance({ today, time, capturedAt }: Anchor): SchoolClock {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + Math.floor((Date.now() - capturedAt) / 60000);
  const days = Math.floor(total / (24 * 60));
  const minutes = total - days * 24 * 60;
  return {
    today: today && days ? addCalendarDays(today, days) : today,
    time: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
  };
}

/**
 * The school's clock, ticking every minute between TenantContext's own
 * 5-minute refreshes. It starts again from every fresh tenantNow, which is
 * also how a daylight-saving change arrives: the zone's rules are never worked
 * out in the browser. Shared by Home, Lessons and the instructor's pages.
 */
export function useSchoolClock(): SchoolClock {
  const { tenantNow } = useTenant();
  const [anchor, setAnchor] = useState(() => anchorTo(tenantNow));
  useEffect(() => {
    if (tenantNow) setAnchor(anchorTo(tenantNow));
  }, [tenantNow]);

  const [now, setNow] = useState(() => advance(anchor));
  useEffect(() => {
    setNow(advance(anchor));
    const interval = setInterval(() => setNow(advance(anchor)), 60000);
    return () => clearInterval(interval);
  }, [anchor]);

  return now;
}
