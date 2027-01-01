import React from 'react';
import { APP_NAME } from '@/config/appName';

/** The app's name at the bottom of the pages before sign-in. Nothing at all while it has no name. */
export const AppName: React.FC<{ name?: string }> = ({ name = APP_NAME }) =>
  name ? <p className="mt-6 text-center text-sm text-tx-muted">{name}</p> : null;
