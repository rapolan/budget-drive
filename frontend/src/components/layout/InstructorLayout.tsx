import React, { ReactNode } from 'react';
import { AppLayout } from './AppLayout';

/**
 * The instructor pages' shell: the same frame as everyone's. The instructor
 * role gets its own items there (nav.ts), with no Book and no More.
 */
export const InstructorLayout: React.FC<{ children: ReactNode }> = ({ children }) => <AppLayout>{children}</AppLayout>;
