import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { UserX } from 'lucide-react';
import { isTakenOver, openTabSession, subscribeTakenOver, watchTabSession } from '@/api/tabSession';
import { reloadPage } from '@/utils/reloadPage';
import { Button } from './Button';

/**
 * Someone else signed in from another tab (docs/ARCHITECTURE.md section 101).
 * The message takes the page's place instead of lying over it: with the page
 * gone, nothing behind can be clicked, reached by keyboard, read aloud or
 * printed. It names no one.
 */
const SomeoneElseSignedIn: React.FC = () => {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);

  const onContinue = () => {
    // The address and its history entry may point at the last person's student.
    window.history.replaceState(null, '', '/');
    reloadPage();
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="shared-browser-title"
      aria-describedby="shared-browser-text"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-appbg p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-edge bg-surface p-6 text-center shadow-lg sm:p-8">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-status-warning-bg">
          <UserX className="h-7 w-7 text-status-warning-text" aria-hidden="true" />
        </div>
        <h1 id="shared-browser-title" className="text-xl font-bold text-tx-primary">
          Someone else signed in on this browser
        </h1>
        <p id="shared-browser-text" className="mb-6 mt-2 text-sm text-tx-secondary">
          This page was open for a different sign-in, so it was closed. Anything not saved was not sent. If a save was in
          progress, check for it before entering it again.
        </p>
        <Button ref={button} onClick={onContinue} className="w-full">
          Continue as the person now signed in
        </Button>
      </div>
    </div>
  );
};

/** The app, until someone else takes over the browser. */
export const SharedBrowserGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Page load: before anything inside can send a request.
  useState(openTabSession);
  useEffect(watchTabSession, []);
  const takenOver = useSyncExternalStore(subscribeTakenOver, isTakenOver);
  return takenOver ? <SomeoneElseSignedIn /> : <>{children}</>;
};
