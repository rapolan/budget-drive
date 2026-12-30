import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType, type Location, type NavigateFunction } from 'react-router-dom';

/**
 * What is open over the page has places in the browser's history, so that the
 * phone's Back closes it and not the page (docs/ARCHITECTURE.md §104, §116).
 *
 * Every such place is at the page's own address and carries its number: 1 is
 * right on top of the page. `opened` says how many there should be. The two are
 * compared after every change, and the history follows: places are added, or
 * gone back over. A place that nothing open belongs to (after a reload, or
 * Forward) is gone back over at once, so it never uses up a Back.
 */
interface Opened {
  /** How many places it has: one, and one more for each step inside it. */
  places: number;
  /** It can't be closed now: Back is undone, and `onHeld` told. */
  held: () => boolean;
  onHeld: () => void;
  /** Back was pressed: its last place is gone already. */
  onBack: () => void;
  /** Another page took its place in the history (`replace`). */
  onReplaced?: () => void;
  /** The page it is over. Its places are only there. */
  path?: string;
}

const numberOf = (state: unknown): number => (state as { over?: number } | null)?.over ?? 0;

/** Something over the page has this place in the history, not the page itself. */
export const isOverPage = (state: unknown): boolean => numberOf(state) > 0;

/** The one opened last is on top, and is the one Back is for. */
const opened: Opened[] = [];
let at: { location: Location; over: number } | null = null;
let navigate: NavigateFunction | null = null;
/** We are going back over places ourselves, to this one: nobody pressed Back. */
let going: number | null = null;
/** Followed in a real browser, not in a test's memory. */
let inBrowser = false;
let followers = 0;
let waiting = false;
/** What waits until nothing open has a place any more. */
const onThePage: (() => void)[] = [];

const keyInBrowser = () => (window.history.state as { key?: string } | null)?.key ?? 'default';
const wanted = () => opened.reduce((sum, one) => sum + (one.path === at?.location.pathname ? one.places : 0), 0);

function settle() {
  if (!at || !navigate || going !== null) return;
  // On the way to another place already; this runs again once there.
  if (inBrowser && keyInBrowser() !== at.location.key) return;
  const { pathname, search, hash } = at.location;
  const extra = at.over - wanted();
  if (extra > 0) {
    going = at.over - extra;
    navigate(-extra);
  }
  // At once, so a second look before the router has moved doesn't add them again.
  while (at.over < wanted()) {
    at.over += 1;
    navigate({ pathname, search, hash }, { state: { over: at.over } });
  }
  if (at.over === 0 && going === null) onThePage.splice(0).forEach((run) => run());
}

/** After what is closing has closed and what opens instead is there: together they change nothing. */
function settleSoon() {
  if (waiting) return;
  waiting = true;
  queueMicrotask(() => {
    waiting = false;
    settle();
  });
}

/**
 * For leaving a page together with the window that is over it, such as the page
 * of a student who was just deleted: first the window's place goes, then this
 * runs. Otherwise `replace` would replace that place, and leave the page behind.
 */
export function onceOnThePage(run: () => void) {
  if (!at || !navigate) return run();
  onThePage.push(run);
  settleSoon();
}

function backPressed() {
  while (at && opened.length > 0 && wanted() > at.over) {
    const top = opened[opened.length - 1];
    if (top.held()) {
      top.onHeld();
      return;
    }
    top.places -= 1;
    if (top.places === 0) opened.pop();
    top.onBack();
  }
}

function arrive(location: Location, type: string) {
  if (at?.location === location) return;
  const was = at;
  const target = going;
  const ours = target !== null;
  going = null;
  at = { location, over: numberOf(location.state) };
  inBrowser ||= window.history.state !== null && keyInBrowser() === location.key;
  if (ours && was && at.over === was.over && at.over > 0) {
    // There is no page under it to go back to: the place becomes the page's own.
    at.over = 0;
    navigate?.({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state: null });
  } else if (type === 'POP' && was && at.over < (target ?? was.over) && location.pathname === was.location.pathname) {
    // Also when it came together with our own going back: then we are further back than we went.
    backPressed();
  } else if (type === 'REPLACE' && was && was.over > 0 && location.pathname !== was.location.pathname) {
    opened.filter((one) => one.path === was.location.pathname).forEach((one) => one.onReplaced?.());
  }
  settleSoon();
}

/**
 * Back before the router had drawn the place we just added (a slow phone): it is
 * then where it still was, and tells nobody that anything happened.
 */
function backBeforeArriving() {
  if (!at || !inBrowser || at.over === 0 || keyInBrowser() !== at.location.key) return;
  const over = numberOf(at.location.state);
  if (over >= at.over) return;
  at.over = over;
  backPressed();
  settleSoon();
}

/** Keeps the history and what is open together. The app has one always, for places left over from before a reload. */
export function useFollowHistory() {
  const go = useNavigate();
  const location = useLocation();
  const type = useNavigationType();
  useEffect(() => {
    navigate = go;
    arrive(location, type);
  }, [go, location, type]);
  useEffect(() => {
    followers += 1;
    if (followers === 1) window.addEventListener('popstate', backBeforeArriving);
    return () => {
      followers -= 1;
      if (followers > 0) return;
      at = null;
      navigate = null;
      going = null;
      inBrowser = false;
      window.removeEventListener('popstate', backBeforeArriving);
      onThePage.splice(0).forEach((run) => run());
    };
  }, []);
}

const open = (one: Opened) => {
  if (!opened.includes(one)) {
    one.path = at?.location.pathname;
    opened.push(one);
  }
  settleSoon();
};
const shut = (one: Opened) => {
  const index = opened.indexOf(one);
  if (index >= 0) opened.splice(index, 1);
  settleSoon();
};

/** For what is open as long as it is on the page. `places`: one, and one more for each step inside it. */
export function useBackPlaces(places: number, busyRef: React.RefObject<boolean>, back: React.RefObject<() => void>) {
  useFollowHistory();
  const [one] = useState<Opened>(() => ({
    places,
    held: () => Boolean(busyRef.current),
    onHeld: () => back.current?.(),
    onBack: () => back.current?.(),
  }));
  // Not after every render: the one that comes with a Back must not undo it.
  useEffect(() => {
    one.places = places;
    open(one);
  }, [one, places]);
  useEffect(() => () => shut(one), [one]);
}

/**
 * One panel at a time over the page, which the phone's Back button closes.
 * Closing it any other way takes its place in the history away again. While
 * `busyRef` is true it can't be closed, so Back is undone and `onHeld` told.
 */
export function useBackCloses<Panel extends string>(busyRef: React.RefObject<boolean>, { onHeld }: { onHeld?: () => void } = {}) {
  useFollowHistory();
  const [panel, setPanel] = useState<Panel | null>(null);
  const told = useRef(onHeld);
  told.current = onHeld;
  const [one] = useState<Opened>(() => ({
    places: 1,
    held: () => Boolean(busyRef.current),
    onHeld: () => told.current?.(),
    onBack: () => setPanel(null),
    onReplaced: () => {
      setPanel(null);
      shut(one);
    },
  }));
  useEffect(() => () => shut(one), [one]);

  return {
    open: panel,
    show: (next: Panel) => {
      setPanel(next);
      one.places = 1;
      open(one);
    },
    close: () => {
      setPanel(null);
      shut(one);
    },
  };
}
