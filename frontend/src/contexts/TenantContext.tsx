import React, { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { tenantsApi } from '@/api';
import type { TenantSettings, Tenant, TenantType, TenantNow } from '@/types';
import { withEnvTitle } from '@/config/appEnv';
import { setSchoolColor } from '@/utils/myLook';

// How often to re-fetch tenantNow so a long-open tab doesn't drift once
// midnight (or any other boundary) passes in the tenant's own timezone.
const TENANT_NOW_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

// index.html's own title, for when no school is open.
const SIGNED_OUT_TITLE = 'Budget Driving School - Management System';

interface TenantContextType {
  tenant: Tenant | null;
  tenantType: TenantType;
  settings: TenantSettings | null;
  tenantNow: TenantNow | null;
  loading: boolean;
  error: string | null;
  refreshSettings: () => Promise<void>;
  updateTheme: (settings: TenantSettings) => void;
}

const TenantContext = createContext<TenantContextType | undefined>(undefined);

function applyTheme(settings: TenantSettings, tenantName: string) {
  // Only reports it: a person with a color of their own keeps it (section 100).
  setSchoolColor(settings.primaryColor);

  // "[TEST] " first in the staging build only (config/appEnv.ts).
  document.title = withEnvTitle(`${tenantName} - Management System`);
}

export const TenantProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [tenantNow, setTenantNow] = useState<TenantNow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // False once this person has signed out: an answer still on its way must not
  // put their school's color and name on the next person's screen.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      document.title = withEnvTitle(SIGNED_OUT_TITLE);
    };
  }, []);

  const tenantType: TenantType = tenant?.tenantType || 'school';

  const updateTheme = (newSettings: TenantSettings) => {
    // settings.businessName (tenant_settings.business_name) is what a
    // rename in Settings actually writes - nothing in the frontend ever
    // writes localStorage('tenant_name'), so that fallback never fires
    // except as the final generic default.
    const name = newSettings.businessName || tenant?.businessName || 'Driving School';
    applyTheme(newSettings, name);
  };

  const refreshSettings = async () => {
    const token = localStorage.getItem('auth_token');
    if (!token) {
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const [tenantResponse, settingsResponse] = await Promise.all([
        tenantsApi.getCurrentTenant().catch(() => null),
        tenantsApi.getSettings(),
      ]);
      if (!mounted.current) return;

      const resolvedTenant = tenantResponse?.success ? tenantResponse.data ?? null : null;
      if (resolvedTenant) setTenant(resolvedTenant);

      if (settingsResponse.success && settingsResponse.data) {
        setSettings(settingsResponse.data);
        setTenantNow(settingsResponse.data.tenantNow ?? null);
        const name = settingsResponse.data.businessName || resolvedTenant?.businessName || 'Driving School';
        applyTheme(settingsResponse.data, name);
      }
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to load tenant settings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshSettings();
  }, []);

  // Keeps tenantNow from drifting across a long-open tab - re-fetches the
  // same GET /tenant/settings call refreshSettings already makes, so this
  // rides the existing request rather than adding a second endpoint.
  useEffect(() => {
    const interval = setInterval(refreshSettings, TENANT_NOW_REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  // A tab can sit backgrounded past a tenant-day boundary (e.g. left open
  // overnight) and only resolve the next day on the 5-minute interval's
  // next tick, or not at all if the tab was suspended - refresh immediately
  // whenever the tab regains focus so the tenant day is never stale for the
  // gap between resolving that and the next interval tick.
  useEffect(() => {
    const handleFocus = () => refreshSettings();
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, []);

  return (
    <TenantContext.Provider value={{ tenant, tenantType, settings, tenantNow, loading, error, refreshSettings, updateTheme }}>
      {children}
    </TenantContext.Provider>
  );
};

export const useTenant = (): TenantContextType => {
  const context = useContext(TenantContext);
  if (context === undefined) throw new Error('useTenant must be used within a TenantProvider');
  return context;
};
