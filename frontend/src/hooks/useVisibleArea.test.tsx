import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useVisibleArea } from './useVisibleArea';

const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 700, scale: 1 });
beforeEach(() => {
  Object.assign(viewport, { offsetTop: 0, height: 700, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
  Object.defineProperty(document.documentElement, 'clientHeight', { value: 700, configurable: true });
});
afterEach(() => {
  Reflect.deleteProperty(window, 'visualViewport');
  Reflect.deleteProperty(document.documentElement, 'clientHeight');
});
const becomes = (now: object) => act(() => {
  Object.assign(viewport, now);
  viewport.dispatchEvent(new Event('resize'));
});

it('is what the keyboard leaves free, and nothing without one', () => {
  const { result } = renderHook(() => useVisibleArea());
  expect(result.current).toBeUndefined();
  becomes({ height: 400 });
  expect(result.current).toEqual({ top: 0, bottom: 300 });
  // iOS moves the page up under it.
  becomes({ offsetTop: 120 });
  expect(result.current).toEqual({ top: 120, bottom: 180 });
  becomes({ offsetTop: 0, height: 700 });
  expect(result.current).toBeUndefined();
});

it('a toolbar that slides away or zooming in is no keyboard', () => {
  const { result } = renderHook(() => useVisibleArea());
  becomes({ height: 640 });
  expect(result.current).toBeUndefined();
  becomes({ height: 350, scale: 2 });
  expect(result.current).toBeUndefined();
});
