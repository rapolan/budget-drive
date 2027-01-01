import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/common/Button';
import { PageGlow } from '@/components/layout/PageGlow';
import { FocusTrap } from './FocusTrap';
import { StudentSearch } from './StudentSearch';

/** The part of the screen the on-screen keyboard leaves free; null where the browser doesn't say. */
function useFreeScreen() {
  const [free, setFree] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const measure = () => setFree({ top: viewport.offsetTop, height: viewport.height });
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
    };
  }, []);
  return free;
}

/** "Find a student" below 1024px: the search over the whole screen (docs/ARCHITECTURE.md §104). */
export const SearchScreen: React.FC<{
  fallbackRef: React.RefObject<HTMLElement | null>;
  onAddStudent: () => void;
  onClose: () => void;
}> = ({ fallbackRef, onAddStudent, onClose }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const free = useFreeScreen();
  return (
    <div data-modal className="fixed inset-0 z-50 bg-appbg">
      <PageGlow />
      <FocusTrap
        label="Find a student"
        onEscape={onClose}
        fallbackRef={fallbackRef}
        startRef={inputRef}
        className="search-screen absolute inset-x-0 bottom-0 top-[var(--env-banner-h,0px)] mx-auto max-w-2xl"
        style={free ? { top: `calc(${free.top}px + var(--env-banner-h, 0px))`, height: `calc(${free.height}px - var(--env-banner-h, 0px))`, bottom: 'auto' } : undefined}
      >
        <StudentSearch
          screen={{
            inputRef,
            onAddStudent,
            close: (
              <Button variant="ghost" onClick={onClose} className="shrink-0 !px-3 !text-base !font-semibold !text-primary">
                Close
              </Button>
            ),
          }}
        />
      </FocusTrap>
    </div>
  );
};
