import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  Car,
  Calendar,
  CreditCard,
  Settings,
  Award,
  Coins,
  DollarSign,
  Bell,
  History,
  GraduationCap,
  Archive,
  ClipboardCheck,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { approvalsApi } from '@/api';
import { useTenant } from '@/contexts/TenantContext';
import { useAuth } from '@/contexts/AuthContext';
import { AccountSwitcher } from './AccountSwitcher';
import clsx from 'clsx';
import type { TenantType } from '@/types';

interface NavItem {
  name: string;
  href: string;
  icon: React.ElementType;
  featureFlag?: string;
  // Which tenant types can see this nav item
  tenantTypes?: TenantType[];
  // Allowed roles to see this item. If empty, all roles can see it
  roles?: string[];
  // Group for visual organization
  group?: 'main' | 'operations' | 'financial' | 'communication' | 'system';
}

// Every page below except the Dashboard is limited to these roles in
// App.tsx (RequireRole); a link a role cannot open is not shown to it, so a
// viewer (Dashboard, Profile and certificate stock) never gets a link that bounces back
// (docs/ARCHITECTURE.md §71).
const OFFICE_ROLES = ['owner', 'admin', 'staff'];
const ADMIN_ROLES = ['owner', 'admin'];

// Full navigation - filtered by tenant type and feature flags
const allNavigation: NavItem[] = [
  // Main - Everyone sees these
  { name: 'Dashboard', href: '/', icon: LayoutDashboard, group: 'main' },

  // Operations - Different for school vs independent
  { name: 'My Schedule', href: '/lessons', icon: Calendar, tenantTypes: ['independent'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'My Students', href: '/students', icon: Users, tenantTypes: ['independent'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'My Vehicles', href: '/vehicles', icon: Car, tenantTypes: ['independent'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Scheduling', href: '/scheduling', icon: Calendar, tenantTypes: ['independent'], roles: OFFICE_ROLES, group: 'operations' },

  { name: 'Students', href: '/students', icon: Users, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Instructors', href: '/instructors', icon: UserCheck, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Vehicles', href: '/vehicles', icon: Car, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Lessons', href: '/lessons', icon: Calendar, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Scheduling', href: '/scheduling', icon: Calendar, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },

  // Financial
  // "Revenue from lessons" (§72): lesson prices, not instructor pay.
  { name: 'Revenue from lessons', href: '/instructor-earnings', icon: DollarSign, tenantTypes: ['independent'], roles: ADMIN_ROLES, group: 'financial' },
  { name: 'Payments', href: '/payments', icon: CreditCard, tenantTypes: ['independent'], roles: OFFICE_ROLES, group: 'financial' },

  { name: 'Revenue from lessons', href: '/instructor-earnings', icon: DollarSign, tenantTypes: ['school'], roles: ADMIN_ROLES, group: 'financial' },
  { name: 'Payments', href: '/payments', icon: CreditCard, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'financial' },
  // Approvals (§73): staff see their own requests; owner/admin what waits.
  { name: 'Approvals', href: '/approvals', icon: ClipboardCheck, roles: OFFICE_ROLES, group: 'financial' },
  { name: 'Treasury', href: '/treasury', icon: Coins, featureFlag: 'enableBlockchainPayments', roles: ADMIN_ROLES, group: 'financial' },

  // Communication
  { name: 'Notifications', href: '/notifications', icon: Bell, roles: OFFICE_ROLES, group: 'communication' },
  { name: 'Notification History', href: '/notification-history', icon: History, tenantTypes: ['school'], roles: ['owner', 'admin', 'staff'], group: 'communication' },
  
  // Certificates (school only for now)
  { name: 'Certificates', href: '/certificates', icon: Award, featureFlag: 'enableCertificates', tenantTypes: ['school'], roles: ['owner', 'admin', 'staff'], group: 'operations' },
  // §74: a viewer reads certificate stock (no student data), nothing else.
  { name: 'Certificate stock', href: '/certificate-stock', icon: Award, featureFlag: 'enableCertificates', tenantTypes: ['school'], roles: ['viewer'], group: 'operations' },

  // Driver education classroom tracking (school only, off by default)
  { name: 'Classroom', href: '/classroom', icon: GraduationCap, featureFlag: 'enableDriverEducation', tenantTypes: ['school'], roles: ['owner', 'admin', 'staff'], group: 'operations' },

  // Archive (Phase 4 of the compliance-records arc) - core compliance
  // retention, not optional, so no feature flag unlike Certificates/Classroom.
  { name: 'Archive', href: '/archive', icon: Archive, tenantTypes: ['school'], roles: ['owner', 'admin', 'staff'], group: 'operations' },

  // System
  { name: 'Settings', href: '/settings', icon: Settings, roles: ['owner', 'admin'], group: 'system' },
];

// Group labels for visual organization
const groupLabels: Record<string, string> = {
  main: '',
  operations: 'Operations',
  financial: 'Financial',
  communication: 'Communication',
  system: 'System',
};

interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ isOpen = false, onClose }) => {
  const location = useLocation();
  const { settings, tenant, tenantType } = useTenant();
  const { user, logout } = useAuth();

  // Filter navigation based on tenant type, feature flags, and roles
  const filteredNavigation = allNavigation.filter((item) => {
    // Check tenant type filter
    if (item.tenantTypes && !item.tenantTypes.includes(tenantType)) {
      return false;
    }

    // Check user role (if user and role restrictions exist)
    if (user?.role && item.roles && !item.roles.includes(user.role)) {
      return false;
    }
    
    // Check feature flags. GET /tenant/settings returns these camelCase
    // like every other field (see TenantSettings) - there is no
    // snake_case variant to handle here.
    if (!item.featureFlag) return true;

    if (item.featureFlag === 'enableBlockchainPayments') {
      return settings?.enableBlockchainPayments === true;
    }
    if (item.featureFlag === 'enableCertificates') {
      return settings?.enableCertificates === true;
    }
    if (item.featureFlag === 'enableDriverEducation') {
      return settings?.enableDriverEducation === true;
    }

    return true;
  });

  // Group the filtered navigation
  const groupedNavigation = filteredNavigation.reduce((acc, item) => {
    const group = item.group || 'main';
    if (!acc[group]) acc[group] = [];
    acc[group].push(item);
    return acc;
  }, {} as Record<string, NavItem[]>);

  // settings.businessName (tenant_settings.business_name) is the field the
  // Settings page actually writes to on a rename - tenant.businessName
  // (from GET /tenant/current) is a separate, not-kept-in-sync copy, and
  // localStorage('tenant_name') is written by nothing in the frontend at
  // all, so every school - not just new signups - was showing this
  // generic fallback regardless of its real name.
  const tenantName = settings?.businessName || tenant?.businessName || (tenantType === 'independent' ? 'My Business' : 'Driving School');

  // Mock data for account switcher - in real implementation, this would come from API/context
  const mockMemberships = [
    {
      id: '1',
      userId: 'user1',
      tenantId: tenant?.id || '1',
      role: 'owner' as const,
      status: 'active' as const,
      isDefaultTenant: true,
      tenantName: tenantName,
      tenantType: tenantType,
      businessName: tenantName,
      primaryColor: settings?.primaryColor || '#3B82F6',
    },
  ];

  const handleSwitchAccount = (tenantId: string) => {
    // TODO: Implement account switching
    console.log('Switch to tenant:', tenantId);
  };

  const handleCreateNewAccount = () => {
    // TODO: Implement new account creation flow
    console.log('Create new account');
  };

  const handleLogout = () => {
    logout();
  };

  return (
    <div className={clsx(
      // h-auto on phones: fixed top/bottom set its height (so the staging
      // banner offset below never pushes the bottom off screen).
      'flex h-auto lg:h-full w-64 flex-col bg-surface border-r border-edge text-tx-primary transition-colors',
      'fixed inset-y-0 left-0 z-50 transform transition-transform duration-300 ease-in-out',
      // Below the staging TEST banner on phones (0 in production, §88).
      'top-[var(--env-banner-h,0px)] lg:top-0',
      'lg:relative lg:translate-x-0',
      isOpen ? 'translate-x-0' : '-translate-x-full'
    )}>
      {/* Mobile close button */}
      <button
        type="button"
        onClick={onClose}
        className="absolute right-2 top-2 p-2 text-tx-muted hover:text-tx-primary lg:hidden"
        aria-label="Close menu"
      >
        <X className="h-6 w-6" />
      </button>

      {/* Account Switcher */}
      <div className="border-b border-edge p-3 pt-12 lg:pt-3">
        <AccountSwitcher
          currentTenant={{
            id: tenant?.id || '1',
            name: tenantName,
            type: tenantType,
            logoUrl: settings?.logoUrl,
            primaryColor: settings?.primaryColor || '#3B82F6',
          }}
          memberships={mockMemberships}
          onSwitchAccount={handleSwitchAccount}
          onCreateNewAccount={handleCreateNewAccount}
          onLogout={handleLogout}
        />
      </div>

      {/* Navigation */}
      <nav className="sidebar-nav flex-1 overflow-y-auto overscroll-contain px-3 py-4">
        {Object.entries(groupedNavigation).map(([group, items]) => (
          <div key={group} className="mb-4">
            {groupLabels[group] && (
              <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-tx-muted">
                {groupLabels[group]}
              </p>
            )}
            <div className="space-y-1">
              {items.map((item) => {
                const Icon = item.icon;
                const isActive = location.pathname === item.href;

                return (
                  <Link
                    key={item.name + item.href}
                    to={item.href}
                    onClick={() => onClose?.()}
                    className={clsx(
                      'flex items-center rounded-md px-3 py-2 text-sm font-medium transition-colors border',
                      isActive
                        ? 'bg-primary/10 text-primary border-primary/20'
                        : 'text-tx-secondary hover:bg-surface2 hover:text-tx-primary border-transparent'
                    )}
                  >
                    <Icon className="mr-3 h-5 w-5 flex-shrink-0" />
                    {item.name}
                    {item.href === '/approvals' && <ApprovalsBadge />}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer */}
      <div className="border-t border-edge p-4">
        <div className="flex items-center justify-between">
          <p className="text-xs text-tx-muted">
            {tenantType === 'independent' ? 'Independent Instructor' : 'Driving School'}
          </p>
          <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-primary/10 text-primary border border-primary/20">
            {tenantType === 'independent' ? 'Solo' : 'School'}
          </span>
        </div>
      </div>
    </div>
  );
};

/**
 * Count beside Approvals: for owner/admin (and staff allowed to approve
 * certificates) what is waiting for them; for staff, their own open requests.
 * Mounted only inside the Approvals link, which only office roles see.
 */
const ApprovalsBadge: React.FC = () => {
  const { data } = useQuery({
    queryKey: ['approvals', 'summary'],
    queryFn: () => approvalsApi.summary(),
    staleTime: 30_000,
  });
  const count = data ? data.waiting || data.myPending : 0;
  if (!count) return null;
  const label = data && data.waiting ? 'waiting for approval' : 'of your requests waiting';
  return (
    <span
      className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-white"
      title={`${count} ${label}`}
    >
      {count}
      <span className="sr-only"> {label}</span>
    </span>
  );
};
