import { useSyncExternalStore } from 'react';
import { getMyLook, subscribeMyLook, type MyLook } from '@/utils/myLook';

/** The look on the screen now, kept current. Change it with changeMyLook(). */
export const useMyLook = (): MyLook => useSyncExternalStore(subscribeMyLook, getMyLook);
