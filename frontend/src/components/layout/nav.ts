import type React from 'react';
import {
  Archive,
  Award,
  Bell,
  Calendar,
  Car,
  Coins,
  CreditCard,
  DollarSign,
  GraduationCap,
  History,
  Home,
  Settings,
  User,
  UserCheck,
  Users,
} from 'lucide-react';
import type { Tenant, TenantSettings, TenantType } from '@/types';
import { isBsvOn } from '@/utils/bsv';

/**
 * Every page in the menus, once (docs/ARCHITECTURE.md section 103). The rail,
 * More, the phone bar and the phone sheet are all cut from this list, so a page
 * can't be in one and missing from another. frame.test.tsx holds it to the
 * pages each role had before the new frame.
 */
type FeatureFlag = 'enableBlockchainPayments' | 'enableCertificates' | 'enableDriverEducation';
type NavGroup = 'main' | 'operations' | 'financial' | 'communication' | 'system';

export interface NavItem {
  name: string;
  href: string;
  icon: React.ElementType;
  group: NavGroup;
  /** Shown only while the school has this switched on. */
  featureFlag?: FeatureFlag;
  /** Shown only while BSV is on at the server (§23). */
  needsBsv?: boolean;
  /** Absent: both kinds of tenant. */
  tenantTypes?: TenantType[];
  /** Absent: every role. */
  roles?: string[];
}

// Every page below except Home is limited to these roles in App.tsx
// (RequireRole); a link a role cannot open is not shown to it (section 71).
const OFFICE_ROLES = ['owner', 'admin', 'staff'];
const ADMIN_ROLES = ['owner', 'admin'];

const OFFICE_PAGES: NavItem[] = [
  { name: 'Home', href: '/', icon: Home, group: 'main' },

  { name: 'My Schedule', href: '/lessons', icon: Calendar, tenantTypes: ['independent'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'My Students', href: '/students', icon: User, tenantTypes: ['independent'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'My Vehicles', href: '/vehicles', icon: Car, tenantTypes: ['independent'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Lessons', href: '/lessons', icon: Calendar, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Students', href: '/students', icon: User, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Instructors', href: '/instructors', icon: UserCheck, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Vehicles', href: '/vehicles', icon: Car, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Scheduling', href: '/scheduling', icon: Calendar, roles: OFFICE_ROLES, group: 'operations' },
  { name: 'Certificates', href: '/certificates', icon: Award, featureFlag: 'enableCertificates', tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  // Section 74: a viewer reads certificate stock (no student data), nothing else.
  { name: 'Certificate stock', href: '/certificate-stock', icon: Award, featureFlag: 'enableCertificates', tenantTypes: ['school'], roles: ['viewer'], group: 'operations' },
  { name: 'Classroom', href: '/classroom', icon: GraduationCap, featureFlag: 'enableDriverEducation', tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },
  // Core compliance retention, not optional, so no feature flag.
  { name: 'Archive', href: '/archive', icon: Archive, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'operations' },

  // "Revenue from lessons" (section 72): lesson prices, not instructor pay.
  { name: 'Revenue from lessons', href: '/instructor-earnings', icon: DollarSign, roles: ADMIN_ROLES, group: 'financial' },
  { name: 'Payments', href: '/payments', icon: CreditCard, roles: OFFICE_ROLES, group: 'financial' },
  // Section 73: staff see their own requests; owner/admin what waits.
  { name: 'Approvals', href: '/approvals', icon: Users, roles: OFFICE_ROLES, group: 'financial' },
  { name: 'Treasury', href: '/treasury', icon: Coins, featureFlag: 'enableBlockchainPayments', needsBsv: true, roles: ADMIN_ROLES, group: 'financial' },

  { name: 'Notifications', href: '/notifications', icon: Bell, roles: OFFICE_ROLES, group: 'communication' },
  { name: 'Notification History', href: '/notification-history', icon: History, tenantTypes: ['school'], roles: OFFICE_ROLES, group: 'communication' },

  { name: 'Settings', href: '/settings', icon: Settings, roles: ADMIN_ROLES, group: 'system' },
];

// The instructor role's own pages; they open none of the office's.
const INSTRUCTOR_PAGES: NavItem[] = [
  { name: 'Today', href: '/my/today', icon: Calendar, group: 'main' },
  { name: 'Students', href: '/my/students', icon: Users, group: 'main' },
  // Section 74: their own certificate forms, read-only.
  { name: 'Certificates', href: '/my/certificates', icon: Award, featureFlag: 'enableCertificates', group: 'main' },
  { name: 'Profile', href: '/my/profile', icon: User, group: 'main' },
];

const GROUP_LABELS: Record<NavGroup, string> = {
  main: '',
  operations: 'Operations',
  financial: 'Financial',
  communication: 'Communication',
  system: 'System',
};

const RAIL = ['/', '/lessons', '/students', '/payments', '/certificates', '/certificate-stock', '/approvals'];
const BAR = ['/', '/lessons', '/students', '/payments', '/certificate-stock'];

interface Who {
  role: string | undefined;
  tenantType: TenantType;
  settings: TenantSettings | null;
}

export interface FrameNav {
  /** Always in sight: the rail, or the phone bar. */
  main: NavItem[];
  /** Everything else this person can open, by group. Empty when there is nothing. */
  rest: { label: string; items: NavItem[] }[];
}

export function frameNav({ role, tenantType, settings }: Who, place: 'rail' | 'bar'): FrameNav {
  const pages = (role === 'instructor' ? INSTRUCTOR_PAGES : OFFICE_PAGES).filter(
    (page) =>
      (!page.tenantTypes || page.tenantTypes.includes(tenantType)) &&
      (!page.roles || page.roles.includes(role ?? '')) &&
      (!page.featureFlag || settings?.[page.featureFlag] === true) &&
      (!page.needsBsv || isBsvOn(settings))
  );
  if (role === 'instructor') return { main: pages, rest: [] };

  const order = place === 'rail' ? RAIL : BAR;
  const main = order.flatMap((href) => pages.filter((page) => page.href === href));
  const rest = (Object.keys(GROUP_LABELS) as NavGroup[])
    .map((group) => ({ label: GROUP_LABELS[group], items: pages.filter((page) => page.group === group && !main.includes(page)) }))
    .filter((group) => group.items.length > 0);
  return { main, rest };
}

/** On that page, or on one inside it: a student's own page is in Students (§111). */
export const isAt = (pathname: string, href: string): boolean => pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));

/** Owner, admin and staff: who may book (POST /lessons, section 70) and read the Approvals count. */
export const isOffice = (role: string | undefined): boolean => OFFICE_ROLES.includes(role ?? '');

/**
 * settings.businessName is what a rename in Settings writes;
 * tenant.businessName is a separate copy that isn't kept in step.
 */
export const schoolName = (settings: TenantSettings | null, tenant: Tenant | null, tenantType: TenantType): string =>
  settings?.businessName || tenant?.businessName || (tenantType === 'independent' ? 'My Business' : 'Driving School');
