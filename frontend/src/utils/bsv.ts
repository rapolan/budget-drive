import type { TenantSettings } from '@/types';

/**
 * Whether anything about BSV may be shown (docs/ARCHITECTURE.md §23). Only the
 * server's BSV_ENABLED decides; a school's own enableBlockchain settings can
 * hide more, never bring it back. Not loaded, or an older server: off.
 */
export const isBsvOn = (settings: TenantSettings | null | undefined): boolean => settings?.bsvEnabled === true;
