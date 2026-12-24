import React, { createContext, useContext, useEffect, useState } from 'react';
import type { ColorMode } from '@/utils/accentColor';
import { changeMyLook, startMyLook, watchMyLook } from '@/utils/myLook';
import { useMyLook } from '@/hooks/useMyLook';

interface ThemeContextType {
  /** What is on the screen. */
  theme: ColorMode;
  /** The one-tap switch in the menus: Light or Dark, for the signed-in person. */
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

/** Starts "My look" with the page (utils/myLook.ts holds and applies it). */
export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Before the first paint, so not in an effect.
  useState(startMyLook);
  useEffect(watchMyLook, []);

  const { theme } = useMyLook();
  const toggleTheme = () => changeMyLook({ mode: theme === 'dark' ? 'light' : 'dark' });

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextType => {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within a ThemeProvider');
  return ctx;
};
