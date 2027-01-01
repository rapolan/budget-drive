import React, { useEffect, useRef, useState } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { BackPlaces } from '@/components/common/BackPlaces';
import { onceOnThePage } from './useBackCloses';
import { useLeaving, type Held } from './useLeaving';

/** The ways off the page that the app itself can stop: the phone's Back, and every link. */
const Exits: React.FC<Held & { leaveFor: (then: () => void) => void; goBack: React.MutableRefObject<() => void> }> = ({ held, back, leaveFor, goBack }) => {
  const navigate = useNavigate();
  // While it goes, its own place in the history goes first.
  const [going, setGoing] = useState(false);
  const go = (run: () => void) => {
    setGoing(true);
    onceOnThePage(run);
  };
  goBack.current = () => go(() => navigate(-1));

  const ask = useRef(leaveFor);
  ask.current = leaveFor;
  useEffect(() => {
    // Before the link's own click, so that it doesn't go anywhere yet.
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      const to = new URL(link.href, window.location.href);
      if (to.origin !== window.location.origin || to.pathname === window.location.pathname) return;
      event.preventDefault();
      event.stopPropagation();
      ask.current(() => go(() => navigate(`${to.pathname}${to.search}${to.hash}`)));
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  });
  return going ? null : <BackPlaces places={1} held={held} back={back} />;
};

/**
 * For a form that is a part of the page itself, and not a window over it
 * (docs/ARCHITECTURE.md §116): the same question as useFormDialog asks, for the
 * phone's Back, for a link of the app, and for whatever calls `leaveFor`, such
 * as another tab. Reloading or closing: the browser asks.
 */
export function useAskBeforeLeavingPage({ dirty, saving }: { dirty: boolean; saving: boolean }) {
  const held = useRef(false);
  const back = useRef(() => {});
  const goBack = useRef(() => {});
  const nowhere = useRef<HTMLElement>(null);
  const inRouter = useInRouterContext();
  const { leaveFor, question } = useLeaving({ dirty, saving, onClose: () => goBack.current(), held, back, fallbackRef: nowhere });

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // What older browsers go by.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const guard = (
    <>
      {inRouter && dirty && <Exits held={held} back={back} leaveFor={leaveFor} goBack={goBack} />}
      {question}
    </>
  );
  return { leaveFor, guard };
}
