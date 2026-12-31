/**
 * Settings Page
 * School-level settings and configuration
 */

import React, { useState } from 'react';
import { PageHeader } from '@/components/common';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTenant } from '@/contexts/TenantContext';
import { isBsvOn } from '@/utils/bsv';
import { useAuth } from '@/contexts/AuthContext';
import { useSavedForm } from '@/hooks/useSavedForm';
import { tenantsApi, schedulingApi } from '@/api';
import { Settings as SettingsIcon, Sparkles, Bell, Palette, Info, Calendar, Users } from 'lucide-react';
import { TeamSettings } from './TeamSettings';
import { NumberInput } from '@/components/common/NumberInput';
import { formatHours } from '@/utils/formatHours';
import { TRAINING_HOURS_MAX } from '@/utils/trainingHours';
import { Button } from '@/components/common/Button';
import { DEFAULT_SCHOOL_COLOR, isHexColor } from '@/utils/accentColor';
import { accentVars } from '@/utils/applyAccent';
import { getMyLook } from '@/utils/myLook';
import { COLOR_PRESETS } from '@/utils/colorPresets';

// Shared shape for every sub-tab's save-result banner below.
type SaveMessage = { type: 'success' | 'error'; text: string } | null;

/** Same '{response body's own error, or a generic fallback}' extraction
 * this app already uses elsewhere (e.g. TeamSettings.tsx) for a failed
 * mutation - never just "Failed to save. Please try again." with no real
 * reason when the backend actually returned one. */
const mutationErrorText = (error: unknown, fallback: string): string =>
  (error as Error & { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

// Backend-validated (backend/src/services/tenantService.ts checks against
// Intl.supportedValuesOf('timeZone')) but this list is curated to the ~30
// zones a US-focused driving-school customer plausibly needs, rather than
// the full ~418-zone IANA set - keeps the dropdown usable. Must match the
// DB column's default (backend/database/migrations/001_baseline.sql).
const DEFAULT_TIMEZONE = 'America/Los_Angeles';
const TIMEZONE_OPTIONS: { value: string; label: string }[] = [
  { value: 'America/New_York', label: 'Eastern Time (New York)' },
  { value: 'America/Detroit', label: 'Eastern Time (Detroit)' },
  { value: 'America/Indiana/Indianapolis', label: 'Eastern Time (Indianapolis)' },
  { value: 'America/Chicago', label: 'Central Time (Chicago)' },
  { value: 'America/Menominee', label: 'Central Time (Menominee, WI)' },
  { value: 'America/North_Dakota/Center', label: 'Central Time (ND)' },
  { value: 'America/Denver', label: 'Mountain Time (Denver)' },
  { value: 'America/Boise', label: 'Mountain Time (Boise)' },
  { value: 'America/Phoenix', label: 'Mountain Time - no DST (Arizona)' },
  { value: 'America/Los_Angeles', label: 'Pacific Time (Los Angeles)' },
  { value: 'America/Anchorage', label: 'Alaska Time (Anchorage)' },
  { value: 'America/Juneau', label: 'Alaska Time (Juneau)' },
  { value: 'America/Sitka', label: 'Alaska Time (Sitka)' },
  { value: 'America/Metlakatla', label: 'Alaska Time (Metlakatla)' },
  { value: 'America/Yakutat', label: 'Alaska Time (Yakutat)' },
  { value: 'America/Nome', label: 'Alaska Time (Nome)' },
  { value: 'America/Adak', label: 'Hawaii-Aleutian Time (Adak)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii Time (Honolulu)' },
  { value: 'America/Puerto_Rico', label: 'Atlantic Time (Puerto Rico)' },
  { value: 'America/St_Thomas', label: 'Atlantic Time (US Virgin Islands)' },
  { value: 'Pacific/Guam', label: 'Chamorro Time (Guam)' },
  { value: 'Pacific/Pago_Pago', label: 'Samoa Time (American Samoa)' },
  { value: 'America/Toronto', label: 'Eastern Time (Toronto, Canada)' },
  { value: 'America/Vancouver', label: 'Pacific Time (Vancouver, Canada)' },
  { value: 'UTC', label: 'UTC' },
];

// Number boxes with a floor (fix/112-followups, docs/ARCHITECTURE.md §87).
// An emptied box is 0 - never a hidden fallback (it used to save 150/24/120
// in its place). Where 0 means something it saves; where it never does, Save
// is refused with the same plain-words message the server gives
// (backend: TENANT_SETTINGS_NUMBER_FLOORS, SCHEDULING_SETTINGS_NUMBER_FLOORS).
interface NumberFloor {
  label: string;
  min: number;
  allowMin: boolean;
  hint?: string;
  /** Optional ceiling, allowed itself (section 91). */
  max?: number;
}
// The default-hours boxes share the training-hours ceiling (section 91).
const GENERAL_NUMBER_FLOORS: Record<string, NumberFloor> = {
  defaultHoursRequired: { label: 'Default Hours Required per Student', min: 0, allowMin: false, max: TRAINING_HOURS_MAX },
  defaultDeHoursRequired: {
    label: 'Default Hours Required per Driver Education Enrollment',
    min: 0,
    allowMin: false,
    max: TRAINING_HOURS_MAX,
  },
  defaultDeClassroomCost: { label: 'Default Classroom Driver Education Cost', min: 0, allowMin: false },
  defaultDeOnlineCost: { label: 'Default Online Driver Education Cost', min: 0, allowMin: false },
  archiveInactivityGraceDays: { label: 'Archive Inactivity Grace Period', min: 1, allowMin: true },
  standardLessonLengthMinutes: { label: 'Standard Lesson Length', min: 0, allowMin: false },
  defaultLessonCost: { label: 'Default Lesson Cost', min: 0, allowMin: false },
  maxLessonsPerStudentPerDay: { label: 'Max Lessons per Student per Day', min: 1, allowMin: true },
  // $0 = no fee for no-shows and late cancellations (section 91).
  cancellationFeeAmount: { label: 'Cancellation / No-Show Fee', min: 0, allowMin: true },
  cancellationFeeWindowHours: { label: 'Late Cancellation Window', min: 0, allowMin: true },
};
const SCHEDULING_NUMBER_FLOORS: Record<string, NumberFloor> = {
  defaultLessonDuration: { label: 'Default Lesson Duration', min: 0, allowMin: false },
  bufferTimeBetweenLessons: { label: 'Buffer Time Between Lessons', min: 0, allowMin: true },
  defaultMaxStudentsPerDay: { label: 'Default Max Students Per Instructor Per Day', min: 1, allowMin: true },
};

/** Field -> message, for every box below its floor. */
const numberFloorProblems = (values: Record<string, unknown>, floors: Record<string, NumberFloor>) => {
  const problems: Record<string, string> = {};
  for (const [field, { label, min, allowMin, hint, max }] of Object.entries(floors)) {
    const value = Number(values[field]);
    if (Number.isNaN(value)) {
      problems[field] = `${label} must be a number.`;
    } else if (allowMin ? value < min : value <= min) {
      const rule =
        allowMin && min === 0 ? "can't be less than 0" : allowMin ? `must be at least ${min}` : `must be more than ${min}`;
      problems[field] = `${label} ${rule}.${hint ? ` ${hint}` : ''}`;
    } else if (max !== undefined && value > max) {
      problems[field] = `${label} must be ${max} or less.`;
    }
  }
  return problems;
};

/** The red line under a box whose number Save refused. */
const FloorError: React.FC<{ message?: string }> = ({ message }) =>
  message ? <p className="mt-2 text-xs text-status-danger-text">{message}</p> : null;

/** By the Save button, so a phone user sees why nothing saved. */
const FloorSummary: React.FC<{ problems: Record<string, string> }> = ({ problems }) => {
  const messages = Object.values(problems);
  return messages.length > 0 ? (
    <p role="alert" className="text-sm text-status-danger-text">
      Not saved: {messages.join(' ')}
    </p>
  ) : null;
};

type SettingsTab = 'general' | 'team' | 'features' | 'scheduling' | 'branding' | 'notifications';

/**
 * The school's own settings (General, Features, Branding - all saved through
 * PUT /tenant/settings) are owner-only (§72). An admin still sees them, read
 * only: a disabled fieldset turns off every input and button inside.
 * Scheduling (availability) settings stay editable for an admin.
 */
const OwnerOnly: React.FC<{ isOwner: boolean; children: React.ReactNode }> = ({ isOwner, children }) =>
  isOwner ? (
    <>{children}</>
  ) : (
    <div className="space-y-4">
      <p className="rounded-md bg-status-info-bg p-3 text-sm text-status-info-text">
        Only the school's owner can change these settings.
      </p>
      <fieldset disabled className="min-w-0 opacity-75">
        {children}
      </fieldset>
    </div>
  );

export const SettingsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('scheduling');
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';

  const tabs = [
    { id: 'general' as SettingsTab, name: 'General', icon: Info },
    { id: 'team' as SettingsTab, name: 'Team', icon: Users },
    { id: 'scheduling' as SettingsTab, name: 'Scheduling', icon: Calendar },
    { id: 'features' as SettingsTab, name: 'Features', icon: Sparkles },
    { id: 'branding' as SettingsTab, name: 'Branding', icon: Palette },
    { id: 'notifications' as SettingsTab, name: 'Notifications', icon: Bell },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader title="Settings" subtitle="Manage your school's configuration and preferences" />

      {/* Tabs */}
      <div className="border-b border-edge">
        <nav className="-mb-px flex space-x-4 sm:space-x-8 overflow-x-auto overscroll-x-contain">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`
                  flex items-center border-b-2 py-4 px-1 text-sm font-medium transition-colors
                  ${isActive
                    ? 'border-primary text-primary'
                    : 'border-transparent text-tx-muted hover:border-edge-strong hover:text-tx-secondary'
                  }
                `}
              >
                <Icon className="mr-2 h-5 w-5" />
                {tab.name}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab Content */}
      <div className="page-card p-6">
        {activeTab === 'general' && <OwnerOnly isOwner={isOwner}><GeneralSettings /></OwnerOnly>}
        {activeTab === 'team' && <TeamSettings />}
        {activeTab === 'scheduling' && <SchedulingSettings />}
        {activeTab === 'features' && <OwnerOnly isOwner={isOwner}><FeaturesSettings /></OwnerOnly>}
        {activeTab === 'branding' && <OwnerOnly isOwner={isOwner}><BrandingSettings /></OwnerOnly>}
        {activeTab === 'notifications' && <NotificationsSettings />}
      </div>
    </div>
  );
};

/**
 * General Settings Tab
 * Full school info: name, tagline, address, contact, default hours
 */
const GeneralSettings: React.FC = () => {
  const { settings, refreshSettings, loading } = useTenant();
  const [message, setMessage] = useState<SaveMessage>(null);

  // Fallbacks below match what the SERVER does when no value is saved
  // (fix/118-followups, ARCHITECTURE section 92): no fee, no late window and no
  // DE discount. The screen must never show a fee that won't be charged.
  const { form, setForm, follow, sent } = useSavedForm({
    businessName:        settings?.businessName        || '',
    businessTagline:     settings?.businessTagline     || '',
    licenseNumber:       (settings as any)?.license_number || settings?.licenseNumber || '',
    supportPhone:        (settings as any)?.support_phone   || settings?.supportPhone   || '',
    supportEmail:        (settings as any)?.support_email   || settings?.supportEmail   || '',
    websiteUrl:          (settings as any)?.website_url     || settings?.websiteUrl     || '',
    addressLine1:        (settings as any)?.address_line1   || settings?.addressLine1   || '',
    addressLine2:        (settings as any)?.address_line2   || settings?.addressLine2   || '',
    city:                settings?.city                || '',
    state:               settings?.state               || '',
    zipCode:             (settings as any)?.zip_code        || settings?.zipCode        || '',
    // Postgres numeric columns come back as strings (e.g. "150.00") - must
    // coerce with Number() or the quick-select buttons' === comparison
    // below never matches and the field silently never shows as "active".
    defaultHoursRequired: settings?.defaultHoursRequired != null ? Number(settings.defaultHoursRequired) : 6,
    standardLessonLengthMinutes: settings?.standardLessonLengthMinutes != null ? Number(settings.standardLessonLengthMinutes) : 120,
    defaultLessonCost:   settings?.defaultLessonCost != null ? Number(settings.defaultLessonCost) : 150,
    maxLessonsPerStudentPerDay: settings?.maxLessonsPerStudentPerDay != null ? Number(settings.maxLessonsPerStudentPerDay) : 1,
    lessonCompletionMode: settings?.lessonCompletionMode || 'manual',
    cancellationFeeAmount: settings?.cancellationFeeAmount != null ? Number(settings.cancellationFeeAmount) : 0,
    cancellationFeeWindowHours: settings?.cancellationFeeWindowHours != null ? Number(settings.cancellationFeeWindowHours) : 0,
    cancellationFeePayee: settings?.cancellationFeePayee || 'instructor',
    timezone:            settings?.timezone || DEFAULT_TIMEZONE,
    enableDriverEducation: settings?.enableDriverEducation === true,
    deDiscountAmount:    settings?.deDiscountAmount != null ? Number(settings.deDiscountAmount) : 0,
    defaultDeHoursRequired: settings?.defaultDeHoursRequired != null ? Number(settings.defaultDeHoursRequired) : 30,
    defaultDeClassroomCost: settings?.defaultDeClassroomCost != null ? Number(settings.defaultDeClassroomCost) : 150,
    defaultDeOnlineCost: settings?.defaultDeOnlineCost != null ? Number(settings.defaultDeOnlineCost) : 150,
    archiveInactivityGraceDays: settings?.archiveInactivityGraceDays != null ? Number(settings.archiveInactivityGraceDays) : 90,
  });

  React.useEffect(() => {
    if (!settings) return;
    follow({
      businessName:        (settings as any).business_name    || settings.businessName    || '',
      businessTagline:     (settings as any).business_tagline || settings.businessTagline || '',
      licenseNumber:       (settings as any).license_number   || settings.licenseNumber   || '',
      supportPhone:        (settings as any).support_phone    || settings.supportPhone    || '',
      supportEmail:        (settings as any).support_email    || settings.supportEmail    || '',
      websiteUrl:          (settings as any).website_url      || settings.websiteUrl      || '',
      addressLine1:        (settings as any).address_line1    || settings.addressLine1    || '',
      addressLine2:        (settings as any).address_line2    || settings.addressLine2    || '',
      city:                settings.city  || '',
      state:               settings.state || '',
      zipCode:             (settings as any).zip_code         || settings.zipCode         || '',
      defaultHoursRequired: settings.defaultHoursRequired != null ? Number(settings.defaultHoursRequired) : 6,
      standardLessonLengthMinutes: settings.standardLessonLengthMinutes != null ? Number(settings.standardLessonLengthMinutes) : 120,
      defaultLessonCost:   settings.defaultLessonCost != null ? Number(settings.defaultLessonCost) : 150,
      maxLessonsPerStudentPerDay: settings.maxLessonsPerStudentPerDay != null ? Number(settings.maxLessonsPerStudentPerDay) : 1,
      lessonCompletionMode: settings.lessonCompletionMode || 'manual',
      cancellationFeeAmount: settings.cancellationFeeAmount != null ? Number(settings.cancellationFeeAmount) : 0,
      cancellationFeeWindowHours: settings.cancellationFeeWindowHours != null ? Number(settings.cancellationFeeWindowHours) : 0,
      cancellationFeePayee: settings.cancellationFeePayee || 'instructor',
      timezone:            settings.timezone || DEFAULT_TIMEZONE,
      enableDriverEducation: settings.enableDriverEducation === true,
      deDiscountAmount:    settings.deDiscountAmount != null ? Number(settings.deDiscountAmount) : 0,
      defaultDeHoursRequired: settings.defaultDeHoursRequired != null ? Number(settings.defaultDeHoursRequired) : 30,
      defaultDeClassroomCost: settings.defaultDeClassroomCost != null ? Number(settings.defaultDeClassroomCost) : 150,
      defaultDeOnlineCost: settings.defaultDeOnlineCost != null ? Number(settings.defaultDeOnlineCost) : 150,
      archiveInactivityGraceDays: settings.archiveInactivityGraceDays != null ? Number(settings.archiveInactivityGraceDays) : 90,
    });
  }, [settings, follow]);

  const set = (field: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm(f => ({ ...f, [field]: e.target.value }));

  // Only offer the browser-detected suggestion while the tenant has NEVER
  // explicitly saved a timezone (settings.timezone is still null server-side
  // - see backend/database/migrations/011_timezone_default_nullable.sql).
  // Once any timezone is saved (including accepting this very suggestion),
  // settings.timezone becomes non-null and this banner never appears again.
  const timezoneIsUnset = !settings?.timezone;
  // Intl.DateTimeFormat().resolvedOptions().timeZone is a browser API call,
  // not tenant-timezone date math - this is the one place in the frontend
  // that's allowed to call it, and its result is only ever used to
  // pre-populate a suggestion the admin explicitly accepts via the normal
  // save path below, never to compute or display an actual date/time.
  const detectedTimezone = React.useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      return null;
    }
  }, []);
  const detectedTimezoneLabel =
    TIMEZONE_OPTIONS.find(tz => tz.value === detectedTimezone)?.label || detectedTimezone;
  // The curated list may not include the currently-saved or detected zone
  // (older data, or a zone outside the curated ~30) - append it as a real
  // option rather than letting the <select> coerce away from it.
  const timezoneOptionsWithCurrent = React.useMemo(() => {
    const known = new Set(TIMEZONE_OPTIONS.map(tz => tz.value));
    const extra = [form.timezone, detectedTimezone].filter(
      (tz): tz is string => !!tz && !known.has(tz)
    );
    return [
      ...TIMEZONE_OPTIONS,
      ...Array.from(new Set(extra)).map(value => ({ value, label: value })),
    ];
  }, [form.timezone, detectedTimezone]);

  const saveMutation = useMutation({
    mutationFn: (toSave: typeof form) => tenantsApi.updateSettings(toSave),
    onSuccess: async (_saved, toSave) => {
      sent(toSave);
      await refreshSettings();
      setMessage({ type: 'success', text: 'General settings saved!' });
      setTimeout(() => setMessage(null), 3000);
    },
    onError: (error) => {
      setMessage({ type: 'error', text: mutationErrorText(error, 'Failed to save. Please try again.') });
    },
  });

  // After a refused Save, the floor messages follow the boxes live (§87).
  const [checkFloors, setCheckFloors] = useState(false);
  const floorProblems = checkFloors ? numberFloorProblems(form, GENERAL_NUMBER_FLOORS) : {};

  const handleSave = () => {
    setMessage(null);
    if (Object.keys(numberFloorProblems(form, GENERAL_NUMBER_FLOORS)).length > 0) {
      setCheckFloors(true);
      return;
    }
    saveMutation.mutate(form);
  };

  // While the school's settings first load, show a loading state rather than
  // the fallbacks above (they would flash as if they were saved values). Only
  // the FIRST load: TenantContext also sets loading on every refresh (after
  // Save, on tab focus, on its timer), and the form must not blank then.
  if (loading && !settings) {
    return (
      <div className="space-y-6" role="status" aria-label="Loading general settings">
        <span className="sr-only">Loading general settings...</span>
        <div className="animate-pulse">
          <div className="h-8 bg-surface3 rounded w-1/3 mb-4"></div>
          <div className="h-4 bg-surface3 rounded w-2/3"></div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-tx-primary">General Settings</h2>
        <p className="mt-1 text-sm text-tx-muted">School information, contact details, and training defaults.</p>
      </div>

      {message && (
        <div className={`rounded-md p-4 text-sm font-medium ${
          message.type === 'success' ? 'bg-status-success-bg text-status-success-text border border-status-success-border' : 'bg-status-danger-bg text-status-danger-text border border-status-danger-border'
        }`}>
          {message.type === 'success' ? '✓ ' : '✗ '}{message.text}
        </div>
      )}

      {/* School Identity */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">School Identity</h3>
        <div>
          <label htmlFor="settings-business-name" className="block text-sm font-medium text-tx-secondary mb-1">School Name</label>
          <input
            id="settings-business-name"
            type="text"
            value={form.businessName}
            onChange={set('businessName')}
            placeholder="Budget Driving School"
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
          />
        </div>
        <div>
          <label htmlFor="settings-license-number" className="block text-sm font-medium text-tx-secondary mb-1">
            DMV Driving School License Number <span className="text-tx-muted font-normal">(optional)</span>
          </label>
          <input
            id="settings-license-number"
            type="text"
            value={form.licenseNumber}
            onChange={set('licenseNumber')}
            placeholder="E1234"
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
          />
        </div>
        <div>
          <label htmlFor="settings-business-tagline" className="block text-sm font-medium text-tx-secondary mb-1">Tagline <span className="text-tx-muted font-normal">(optional)</span></label>
          <input
            id="settings-business-tagline"
            type="text"
            value={form.businessTagline}
            onChange={set('businessTagline')}
            placeholder="Learn to Drive with Confidence"
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
          />
        </div>
      </div>

      {/* Contact Info */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">Contact Information</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="settings-support-phone" className="block text-sm font-medium text-tx-secondary mb-1">Phone</label>
            <input
              id="settings-support-phone"
              type="tel"
              value={form.supportPhone}
              onChange={set('supportPhone')}
              placeholder="(619) 555-0100"
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
          <div>
            <label htmlFor="settings-support-email" className="block text-sm font-medium text-tx-secondary mb-1">Email</label>
            <input
              id="settings-support-email"
              type="email"
              value={form.supportEmail}
              onChange={set('supportEmail')}
              placeholder="info@myschool.com"
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
        </div>
        <div>
          <label htmlFor="settings-website-url" className="block text-sm font-medium text-tx-secondary mb-1">Website <span className="text-tx-muted font-normal">(optional)</span></label>
          <input
            id="settings-website-url"
            type="url"
            value={form.websiteUrl}
            onChange={set('websiteUrl')}
            placeholder="https://myschool.com"
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
          />
        </div>
      </div>

      {/* Physical Address */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">Physical Address</h3>
        <div>
          <label htmlFor="settings-address-line1" className="block text-sm font-medium text-tx-secondary mb-1">Street Address</label>
          <input
            id="settings-address-line1"
            type="text"
            value={form.addressLine1}
            onChange={set('addressLine1')}
            placeholder="123 Main Street"
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
          />
        </div>
        <div>
          <label htmlFor="settings-address-line2" className="block text-sm font-medium text-tx-secondary mb-1">Suite / Unit <span className="text-tx-muted font-normal">(optional)</span></label>
          <input
            id="settings-address-line2"
            type="text"
            value={form.addressLine2}
            onChange={set('addressLine2')}
            placeholder="Suite 100"
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
          />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div className="col-span-1 sm:col-span-1">
            <label htmlFor="settings-city" className="block text-sm font-medium text-tx-secondary mb-1">City</label>
            <input
              id="settings-city"
              type="text"
              value={form.city}
              onChange={set('city')}
              placeholder="San Diego"
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
          <div>
            <label htmlFor="settings-state" className="block text-sm font-medium text-tx-secondary mb-1">State</label>
            <select
              id="settings-state"
              value={form.state}
              onChange={set('state')}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent bg-surface"
            >
              <option value="">—</option>
              {['AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'].map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="settings-zip-code" className="block text-sm font-medium text-tx-secondary mb-1">ZIP Code</label>
            <input
              id="settings-zip-code"
              type="text"
              value={form.zipCode}
              onChange={set('zipCode')}
              placeholder="92101"
              maxLength={10}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
        </div>
      </div>

      {/* Localization */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">Localization</h3>
        <div>
          <label htmlFor="settings-timezone" className="block text-sm font-medium text-tx-secondary mb-1">School Timezone</label>
          <p className="text-xs text-tx-muted mb-3">
            Every scheduled lesson time, "today"/"tomorrow" calculation, and student age is resolved in this
            timezone - not the server's or your browser's.
          </p>
          {/* Detection is a CONVENIENCE ONLY, offered exactly once while the
              tenant has never explicitly set a timezone (settings.timezone
              is still null server-side) - it never auto-applies, and once
              the admin saves any timezone (including this suggestion) the
              banner never appears again. Nothing here feeds real date math;
              detectedTimezone only ever becomes the ordinary form.timezone
              value a save would send through the normal validated path. */}
          {timezoneIsUnset && detectedTimezone && detectedTimezone !== form.timezone && (
            <div
              role="status"
              className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-status-info-border bg-status-info-bg px-3 py-2 text-sm text-status-info-text"
            >
              <span>
                Suggested, based on your browser: <strong>{detectedTimezoneLabel}</strong>
              </span>
              <button
                type="button"
                onClick={() => setForm(f => ({ ...f, timezone: detectedTimezone }))}
                className="rounded-full border border-status-info-border bg-surface px-3 py-1 text-xs font-medium text-status-info-text transition-colors hover:brightness-95"
              >
                Use this timezone
              </button>
            </div>
          )}
          <select
            id="settings-timezone"
            value={form.timezone}
            onChange={set('timezone')}
            className="w-full sm:w-96 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent bg-surface"
          >
            {/* The curated list is US-focused and may not include whatever
                IANA zone the browser detects (or an already-saved zone from
                before this list existed) - render it as a real, selectable
                option rather than letting the <select> silently coerce to
                a different value than what's actually stored/suggested. */}
            {timezoneOptionsWithCurrent.map(tz => (
              <option key={tz.value} value={tz.value}>{tz.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Default Training Hours */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">Training Defaults</h3>
        <div>
          <label htmlFor="settings-default-hours-required" className="block text-sm font-medium text-tx-secondary mb-1">Default Hours Required per Student</label>
          <p className="text-xs text-tx-muted mb-3">Applies to new enrollments. California requires 6 hours for students under 18.</p>
          <div className="flex items-center gap-3">
            <NumberInput
              id="settings-default-hours-required"
              aria-invalid={!!floorProblems.defaultHoursRequired}
              value={form.defaultHoursRequired}
              onValueChange={defaultHoursRequired => setForm(f => ({ ...f, defaultHoursRequired }))}
              parse={text => parseFloat(text) || 0}
              min="1" max="100" step="0.5"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-sm text-tx-secondary">hours</span>
            <div className="flex gap-2">
              {[6, 8, 10, 12].map(h => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={form.defaultHoursRequired === h}
                  onClick={() => setForm(f => ({ ...f, defaultHoursRequired: h }))}
                  className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                    form.defaultHoursRequired === h
                      ? 'bg-accent-soft text-primary border-primary'
                      : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                  }`}
                >
                  {h}h{h === 6 ? ' ⭐' : ''}
                </button>
              ))}
            </div>
          </div>
          <FloorError message={floorProblems.defaultHoursRequired} />
        </div>
        <div>
          <label htmlFor="settings-default-de-hours-required" className="block text-sm font-medium text-tx-secondary mb-1">Default Hours Required per Driver Education Enrollment</label>
          <p className="text-xs text-tx-muted mb-3">Applies to new driver_education enrollments. California requires 30 hours of classroom instruction.</p>
          <div className="flex items-center gap-3">
            <NumberInput
              id="settings-default-de-hours-required"
              aria-invalid={!!floorProblems.defaultDeHoursRequired}
              value={form.defaultDeHoursRequired}
              onValueChange={defaultDeHoursRequired => setForm(f => ({ ...f, defaultDeHoursRequired }))}
              parse={text => parseFloat(text) || 0}
              min="1" max="100" step="0.5"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-sm text-tx-secondary">hours</span>
          </div>
          <FloorError message={floorProblems.defaultDeHoursRequired} />
        </div>
        <div>
          <label htmlFor="settings-default-de-classroom-cost" className="block text-sm font-medium text-tx-secondary mb-1">Default Classroom Driver Education Cost</label>
          <p className="text-xs text-tx-muted mb-3">Prefills the course fee when enrolling a new classroom driver education student - one flat fee at enrollment, not per class day. Still editable per enrollment.</p>
          <div className="flex items-center gap-3">
            <span className="text-sm text-tx-secondary">$</span>
            <NumberInput
              id="settings-default-de-classroom-cost"
              aria-invalid={!!floorProblems.defaultDeClassroomCost}
              value={form.defaultDeClassroomCost}
              onValueChange={defaultDeClassroomCost => setForm(f => ({ ...f, defaultDeClassroomCost }))}
              parse={text => parseFloat(text) || 0}
              min="0" step="0.01"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
          <FloorError message={floorProblems.defaultDeClassroomCost} />
        </div>
        <div>
          <label htmlFor="settings-default-de-online-cost" className="block text-sm font-medium text-tx-secondary mb-1">Default Online Driver Education Cost</label>
          <p className="text-xs text-tx-muted mb-3">Prefills the course fee when enrolling a new online driver education student. Still editable per enrollment.</p>
          <div className="flex items-center gap-3">
            <span className="text-sm text-tx-secondary">$</span>
            <NumberInput
              id="settings-default-de-online-cost"
              aria-invalid={!!floorProblems.defaultDeOnlineCost}
              value={form.defaultDeOnlineCost}
              onValueChange={defaultDeOnlineCost => setForm(f => ({ ...f, defaultDeOnlineCost }))}
              parse={text => parseFloat(text) || 0}
              min="0" step="0.01"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
          <FloorError message={floorProblems.defaultDeOnlineCost} />
        </div>
        <div>
          <label htmlFor="settings-archive-inactivity-grace-days" className="block text-sm font-medium text-tx-secondary mb-1">Archive Inactivity Grace Period</label>
          <p className="text-xs text-tx-muted mb-3">A completed Behind-the-Wheel student with no learner's permit on file becomes archive-eligible after this many days of no lesson activity.</p>
          <div className="flex items-center gap-3">
            <NumberInput
              id="settings-archive-inactivity-grace-days"
              aria-invalid={!!floorProblems.archiveInactivityGraceDays}
              value={form.archiveInactivityGraceDays}
              onValueChange={archiveInactivityGraceDays => setForm(f => ({ ...f, archiveInactivityGraceDays }))}
              parse={text => parseInt(text, 10) || 0}
              min="1" max="3650" step="1"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-sm text-tx-secondary">days</span>
          </div>
          <FloorError message={floorProblems.archiveInactivityGraceDays} />
        </div>
        <div>
          <label htmlFor="settings-standard-lesson-length" className="block text-sm font-medium text-tx-secondary mb-1">Standard Lesson Length</label>
          <p className="text-xs text-tx-muted mb-3">Used to show a minor's required hours as an equivalent lesson count in the Students list.</p>
          <div className="flex items-center gap-3">
            <NumberInput
              id="settings-standard-lesson-length"
              aria-invalid={!!floorProblems.standardLessonLengthMinutes}
              value={form.standardLessonLengthMinutes}
              onValueChange={standardLessonLengthMinutes => setForm(f => ({ ...f, standardLessonLengthMinutes }))}
              parse={text => parseInt(text, 10) || 0}
              min="30" max="240" step="15"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-sm text-tx-secondary">minutes</span>
            <div className="flex gap-2">
              {[60, 90, 120, 180].map(m => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={form.standardLessonLengthMinutes === m}
                  onClick={() => setForm(f => ({ ...f, standardLessonLengthMinutes: m }))}
                  className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                    form.standardLessonLengthMinutes === m
                      ? 'bg-accent-soft text-primary border-primary'
                      : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                  }`}
                >
                  {m}m{m === 120 ? ' ⭐' : ''}
                </button>
              ))}
            </div>
          </div>
          <FloorError message={floorProblems.standardLessonLengthMinutes} />
        </div>
        <div>
          <label htmlFor="settings-default-lesson-cost" className="block text-sm font-medium text-tx-secondary mb-1">Default Lesson Cost</label>
          <p className="text-xs text-tx-muted mb-3">Prefills the cost field when booking a new lesson - still editable per lesson.</p>
          <div className="flex items-center gap-3">
            <span className="text-sm text-tx-secondary">$</span>
            <NumberInput
              id="settings-default-lesson-cost"
              aria-invalid={!!floorProblems.defaultLessonCost}
              value={form.defaultLessonCost}
              onValueChange={defaultLessonCost => setForm(f => ({ ...f, defaultLessonCost }))}
              parse={text => parseFloat(text) || 0}
              min="0" step="0.01"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <div className="flex gap-2">
              {[75, 100, 150, 200].map(c => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={form.defaultLessonCost === c}
                  onClick={() => setForm(f => ({ ...f, defaultLessonCost: c }))}
                  className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                    form.defaultLessonCost === c
                      ? 'bg-accent-soft text-primary border-primary'
                      : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                  }`}
                >
                  ${c}{c === 150 ? ' ⭐' : ''}
                </button>
              ))}
            </div>
          </div>
          <FloorError message={floorProblems.defaultLessonCost} />
        </div>
        <div>
          <label htmlFor="settings-max-lessons-per-student-per-day" className="block text-sm font-medium text-tx-secondary mb-1">Max Lessons per Student per Day</label>
          <p className="text-xs text-tx-muted mb-3">Limits how many lessons a single student can have booked on the same day. Applies to new bookings, edits, and reschedules.</p>
          <div className="flex items-center gap-3">
            <NumberInput
              id="settings-max-lessons-per-student-per-day"
              aria-invalid={!!floorProblems.maxLessonsPerStudentPerDay}
              value={form.maxLessonsPerStudentPerDay}
              onValueChange={maxLessonsPerStudentPerDay => setForm(f => ({ ...f, maxLessonsPerStudentPerDay }))}
              parse={text => parseInt(text, 10) || 0}
              min="1" max="10" step="1"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-sm text-tx-secondary">lesson{form.maxLessonsPerStudentPerDay === 1 ? '' : 's'}</span>
            <div className="flex gap-2">
              {[1, 2, 3].map(n => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={form.maxLessonsPerStudentPerDay === n}
                  onClick={() => setForm(f => ({ ...f, maxLessonsPerStudentPerDay: n }))}
                  className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                    form.maxLessonsPerStudentPerDay === n
                      ? 'bg-accent-soft text-primary border-primary'
                      : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                  }`}
                >
                  {n}{n === 1 ? ' ⭐' : ''}
                </button>
              ))}
            </div>
          </div>
          <FloorError message={floorProblems.maxLessonsPerStudentPerDay} />
        </div>
      </div>

      {/* Driver Education */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">Driver Education</h3>
        <div className="flex items-start gap-3">
          <input
            id="settings-enable-driver-education"
            type="checkbox"
            checked={form.enableDriverEducation}
            onChange={e => setForm(f => ({ ...f, enableDriverEducation: e.target.checked }))}
            className="mt-1 h-4 w-4 rounded border-edge-strong text-primary focus:ring-primary"
          />
          <div>
            <label htmlFor="settings-enable-driver-education" className="block text-sm font-medium text-tx-secondary">Enable classroom driver education tracking</label>
            <p className="text-xs text-tx-muted mt-1">Adds a Classroom nav page for scheduling classes and tracking attendance toward a DL 400B certificate. Off by default.</p>
          </div>
        </div>
        <div>
          <label htmlFor="settings-de-discount-amount" className="block text-sm font-medium text-tx-secondary mb-1">Driver Education Discount</label>
          <p className="text-xs text-tx-muted mb-3">Automatically subtracted from each behind-the-wheel lesson's cost for a student who completed this school's own (internal) driver education.</p>
          <div className="flex items-center gap-3">
            <span className="text-sm text-tx-secondary">$</span>
            <NumberInput
              id="settings-de-discount-amount"
              value={form.deDiscountAmount}
              onValueChange={deDiscountAmount => setForm(f => ({ ...f, deDiscountAmount }))}
              parse={text => parseFloat(text) || 0}
              min="0" step="0.01"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-sm text-tx-secondary">off per lesson</span>
          </div>
        </div>
      </div>

      {/* Lesson Review & Cancellation Policy */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">Lesson Review &amp; Cancellation Policy</h3>
        <div>
          <span id="settings-lesson-completion-mode-label" className="block text-sm font-medium text-tx-secondary mb-1">Lesson Completion Mode</span>
          <p className="text-xs text-tx-muted mb-3">
            Manual: staff review and mark the outcome of each past lesson from the Review Queue. Auto: reserved for a future automated job
            &mdash; selecting it only saves the setting, nothing acts on it yet.
          </p>
          <div role="group" aria-labelledby="settings-lesson-completion-mode-label" className="flex gap-2">
            {(['manual', 'auto'] as const).map(mode => (
              <button
                key={mode}
                type="button"
                aria-pressed={form.lessonCompletionMode === mode}
                onClick={() => setForm(f => ({ ...f, lessonCompletionMode: mode }))}
                className={`px-3 py-1 text-xs rounded-full border transition-colors capitalize ${
                  form.lessonCompletionMode === mode
                    ? 'bg-accent-soft text-primary border-primary'
                    : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                }`}
              >
                {mode}{mode === 'manual' ? ' ⭐' : ''}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label htmlFor="settings-cancellation-fee-amount" className="block text-sm font-medium text-tx-secondary mb-1">Cancellation / No-Show Fee</label>
          <p className="text-xs text-tx-muted mb-3">Flagged on the student's record for a no-show or a cancellation inside the window below &mdash; never charged automatically or billed. $0 = no fee: no-shows and late cancellations flag nothing.</p>
          <div className="flex items-center gap-3">
            <span className="text-sm text-tx-secondary">$</span>
            <NumberInput
              id="settings-cancellation-fee-amount"
              aria-invalid={!!floorProblems.cancellationFeeAmount}
              value={form.cancellationFeeAmount}
              onValueChange={cancellationFeeAmount => setForm(f => ({ ...f, cancellationFeeAmount }))}
              parse={text => parseFloat(text) || 0}
              min="0" step="0.01"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <div className="flex gap-2">
              {[25, 50, 75, 100].map(c => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={form.cancellationFeeAmount === c}
                  onClick={() => setForm(f => ({ ...f, cancellationFeeAmount: c }))}
                  className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                    form.cancellationFeeAmount === c
                      ? 'bg-accent-soft text-primary border-primary'
                      : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                  }`}
                >
                  ${c}{c === 50 ? ' ⭐' : ''}
                </button>
              ))}
            </div>
          </div>
          {form.cancellationFeeAmount === 0 && (
            <p className="mt-2 text-xs text-tx-muted">No fee is saved: no-shows and late cancellations flag nothing. Enter an amount and Save to turn the fee on.</p>
          )}
          <FloorError message={floorProblems.cancellationFeeAmount} />
        </div>
        <div>
          <label htmlFor="settings-cancellation-fee-window-hours" className="block text-sm font-medium text-tx-secondary mb-1">Late Cancellation Window</label>
          <p className="text-xs text-tx-muted mb-3">Cancelling within this many hours of the lesson's start flags the fee above. Cancelling earlier flags nothing. 0 hours = no late-cancellation fee (a no-show is still flagged unless the fee is $0).</p>
          <div className="flex items-center gap-3">
            <NumberInput
              id="settings-cancellation-fee-window-hours"
              aria-invalid={!!floorProblems.cancellationFeeWindowHours}
              value={form.cancellationFeeWindowHours}
              onValueChange={cancellationFeeWindowHours => setForm(f => ({ ...f, cancellationFeeWindowHours }))}
              parse={text => parseInt(text, 10) || 0}
              min="0" max="168" step="1"
              className="w-28 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-sm text-tx-secondary">hours</span>
            <div className="flex gap-2">
              {[12, 24, 48].map(h => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={form.cancellationFeeWindowHours === h}
                  onClick={() => setForm(f => ({ ...f, cancellationFeeWindowHours: h }))}
                  className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                    form.cancellationFeeWindowHours === h
                      ? 'bg-accent-soft text-primary border-primary'
                      : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                  }`}
                >
                  {h}h{h === 24 ? ' ⭐' : ''}
                </button>
              ))}
            </div>
          </div>
          <FloorError message={floorProblems.cancellationFeeWindowHours} />
        </div>
        <div>
          <span id="settings-cancellation-fee-payee-label" className="block text-sm font-medium text-tx-secondary mb-1">Who Collects the Fee</span>
          <p className="text-xs text-tx-muted mb-3">
            <span className="block">Instructor: The instructor whose lesson was missed keeps the fee. It is never counted as the school&apos;s money. Whoever teaches the student next is asked to collect it.</span>
            <span className="block">School: The school keeps the fee and records it as a payment.</span>
            <span className="block">Applies to new fees.</span>
          </p>
          <div role="group" aria-labelledby="settings-cancellation-fee-payee-label" className="flex gap-2">
            {(['instructor', 'school'] as const).map(payee => (
              <button
                key={payee}
                type="button"
                aria-pressed={form.cancellationFeePayee === payee}
                onClick={() => setForm(f => ({ ...f, cancellationFeePayee: payee }))}
                className={`px-3 py-1 text-xs rounded-full border transition-colors capitalize ${
                  form.cancellationFeePayee === payee
                    ? 'bg-accent-soft text-primary border-primary'
                    : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                }`}
              >
                {payee}{payee === 'instructor' ? ' ⭐' : ''}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-col items-end gap-2 pt-2">
        <FloorSummary problems={floorProblems} />
        <Button
          type="button"
          onClick={handleSave}
          disabled={saveMutation.isPending}
        >
          {saveMutation.isPending ? 'Saving…' : 'Save General Settings'}
        </Button>
      </div>
    </div>
  );
};

/**
 * Scheduling Settings Tab
 */
const SchedulingSettings: React.FC = () => {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<SaveMessage>(null);

  // Form state
  // The database defaults (buffer 15, max students 3); never shown before
  // the saved values are in (section 91: no 30-minute flash while loading).
  const [defaultLessonDuration, setDefaultLessonDuration] = useState(120);
  const [bufferTimeBetweenLessons, setBufferTimeBetweenLessons] = useState(15);
  const [defaultMaxStudentsPerDay, setDefaultMaxStudentsPerDay] = useState(3);
  const [seeded, setSeeded] = useState(false);

  const { data: settingsData, isLoading: loading, isError: loadFailed } = useQuery({
    queryKey: ['scheduling-settings'],
    queryFn: () => schedulingApi.getSchedulingSettings(),
  });

  // Seed the individually-editable fields above once the fetched settings
  // arrive (or change out from under this tab - e.g. after a save
  // elsewhere invalidates the query). The form waits for this (`seeded`).
  React.useEffect(() => {
    if (!settingsData) return;
    // `??`, not `||`: a saved 0 buffer ("None") must load as 0, not 15 (§87).
    setDefaultLessonDuration(settingsData.defaultLessonDuration ?? 120);
    setBufferTimeBetweenLessons(settingsData.bufferTimeBetweenLessons ?? 15);
    setDefaultMaxStudentsPerDay(settingsData.defaultMaxStudentsPerDay ?? 3);
    setSeeded(true);
  }, [settingsData]);

  const saveMutation = useMutation({
    mutationFn: () =>
      schedulingApi.updateSchedulingSettings({
        defaultLessonDuration,
        bufferTimeBetweenLessons,
        defaultMaxStudentsPerDay,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['scheduling-settings'] });
      setMessage({ type: 'success', text: 'Scheduling settings saved successfully!' });
      setTimeout(() => setMessage(null), 3000);
    },
    onError: (error) => {
      setMessage({ type: 'error', text: mutationErrorText(error, 'Failed to save settings. Please try again.') });
    },
  });

  // Same check as General (§87): 0 buffer saves; 0 duration or 0 students is
  // refused with a message, live once a Save has been refused.
  const [checkFloors, setCheckFloors] = useState(false);
  const schedulingValues = { defaultLessonDuration, bufferTimeBetweenLessons, defaultMaxStudentsPerDay };
  const floorProblems = checkFloors ? numberFloorProblems(schedulingValues, SCHEDULING_NUMBER_FLOORS) : {};

  const handleSave = () => {
    setMessage(null);
    if (Object.keys(numberFloorProblems(schedulingValues, SCHEDULING_NUMBER_FLOORS)).length > 0) {
      setCheckFloors(true);
      return;
    }
    saveMutation.mutate();
  };

  // The example schedule: a whole number of lessons, 0 to 10 (the box's own
  // range), whatever is typed - a negative or partial value ("-", "-3") or a
  // huge one must never crash or hang the preview (section 91). Save is
  // refused separately by the floor check above.
  const previewLessonCount = Number.isFinite(defaultMaxStudentsPerDay)
    ? Math.min(10, Math.max(0, Math.floor(defaultMaxStudentsPerDay)))
    : 0;

  // Calculate example day end time
  const calculateDayEndTime = () => {
    const startHour = 9; // Example: 9 AM
    const totalMinutes = (defaultLessonDuration * previewLessonCount) +
      (bufferTimeBetweenLessons * (previewLessonCount - 1));
    const endTotalMinutes = (startHour * 60) + totalMinutes;
    const endHour = Math.floor(endTotalMinutes / 60);
    const endMinute = endTotalMinutes % 60;
    return `${endHour > 12 ? endHour - 12 : endHour}:${endMinute.toString().padStart(2, '0')} ${endHour >= 12 ? 'PM' : 'AM'}`;
  };

  if (loadFailed && !seeded) {
    return (
      <div className="rounded-md p-4 bg-status-danger-bg text-status-danger-text">
        We couldn't load the scheduling settings. Refresh the page to try again.
      </div>
    );
  }

  if (loading || !seeded) {
    return (
      <div className="space-y-6" role="status" aria-label="Loading scheduling settings">
        <span className="sr-only">Loading scheduling settings...</span>
        <div className="animate-pulse">
          <div className="h-8 bg-surface3 rounded w-1/3 mb-4"></div>
          <div className="h-4 bg-surface3 rounded w-2/3"></div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-tx-primary">Capacity-Based Scheduling</h2>
        <p className="mt-1 text-sm text-tx-muted">
          Configure default scheduling parameters for your driving school
        </p>
      </div>

      {/* Success/Error Message */}
      {message && (
        <div
          className={`rounded-md p-4 ${message.type === 'success' ? 'bg-status-success-bg text-status-success-text' : 'bg-status-danger-bg text-status-danger-text'
            }`}
        >
          {message.text}
        </div>
      )}

      {/* Settings Form */}
      <div className="space-y-6">
        {/* Default Lesson Duration */}
        <div className="border border-edge rounded-lg p-6">
          <label htmlFor="lesson-duration" className="block text-base font-medium text-tx-primary mb-2">
            Default Lesson Duration
          </label>
          <p className="text-sm text-tx-muted mb-4">
            How long is a standard lesson? This will be the default when booking new lessons.
          </p>
          <div className="flex items-center space-x-4">
            <NumberInput
              id="lesson-duration"
              aria-invalid={!!floorProblems.defaultLessonDuration}
              value={defaultLessonDuration}
              onValueChange={setDefaultLessonDuration}
              parse={text => parseInt(text) || 0}
              min="30"
              max="240"
              step="30"
              autoComplete="nope"
              className="w-32 px-4 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-tx-secondary">minutes</span>
            <span className="text-sm text-tx-muted">
              ({formatHours(defaultLessonDuration / 60)} hours)
            </span>
          </div>
          <FloorError message={floorProblems.defaultLessonDuration} />
          <div className="mt-3 flex space-x-2">
            <button
              type="button"
              onClick={() => setDefaultLessonDuration(60)}
              className={`px-3 py-1 text-xs rounded ${defaultLessonDuration === 60 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              1 hr
            </button>
            <button
              type="button"
              onClick={() => setDefaultLessonDuration(90)}
              className={`px-3 py-1 text-xs rounded ${defaultLessonDuration === 90 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              1.5 hrs
            </button>
            <button
              type="button"
              onClick={() => setDefaultLessonDuration(120)}
              className={`px-3 py-1 text-xs rounded ${defaultLessonDuration === 120 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              2 hrs ⭐
            </button>
            <button
              type="button"
              onClick={() => setDefaultLessonDuration(180)}
              className={`px-3 py-1 text-xs rounded ${defaultLessonDuration === 180 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              3 hrs
            </button>
          </div>
        </div>

        {/* Buffer Time */}
        <div className="border border-edge rounded-lg p-6">
          <label htmlFor="buffer-time" className="block text-base font-medium text-tx-primary mb-2">
            Buffer Time Between Lessons
          </label>
          <p className="text-sm text-tx-muted mb-4">
            Break time between consecutive lessons for instructor preparation and travel.
          </p>
          <div className="flex items-center space-x-4">
            <NumberInput
              id="buffer-time"
              aria-invalid={!!floorProblems.bufferTimeBetweenLessons}
              value={bufferTimeBetweenLessons}
              onValueChange={setBufferTimeBetweenLessons}
              parse={text => parseInt(text) || 0}
              min="0"
              max="60"
              step="15"
              autoComplete="nope"
              className="w-32 px-4 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-tx-secondary">minutes</span>
          </div>
          <FloorError message={floorProblems.bufferTimeBetweenLessons} />
          <div className="mt-3 flex space-x-2">
            <button
              type="button"
              onClick={() => setBufferTimeBetweenLessons(0)}
              className={`px-3 py-1 text-xs rounded ${bufferTimeBetweenLessons === 0 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              None
            </button>
            <button
              type="button"
              onClick={() => setBufferTimeBetweenLessons(15)}
              className={`px-3 py-1 text-xs rounded ${bufferTimeBetweenLessons === 15 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              15 min ⭐
            </button>
            <button
              type="button"
              onClick={() => setBufferTimeBetweenLessons(30)}
              className={`px-3 py-1 text-xs rounded ${bufferTimeBetweenLessons === 30 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              30 min
            </button>
            <button
              type="button"
              onClick={() => setBufferTimeBetweenLessons(45)}
              className={`px-3 py-1 text-xs rounded ${bufferTimeBetweenLessons === 45 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              45 min
            </button>
          </div>
        </div>

        {/* Max Students Per Day */}
        <div className="border border-edge rounded-lg p-6">
          <label htmlFor="max-students" className="block text-base font-medium text-tx-primary mb-2">
            Default Max Students Per Instructor Per Day
          </label>
          <p className="text-sm text-tx-muted mb-4">
            Maximum number of lessons an instructor can teach in one day. Instructors can override this for themselves.
          </p>
          <div className="flex items-center space-x-4">
            <NumberInput
              id="max-students"
              aria-invalid={!!floorProblems.defaultMaxStudentsPerDay}
              value={defaultMaxStudentsPerDay}
              onValueChange={setDefaultMaxStudentsPerDay}
              parse={text => parseInt(text) || 0}
              min="1"
              max="10"
              autoComplete="nope"
              className="w-32 px-4 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-transparent"
            />
            <span className="text-tx-secondary">students</span>
          </div>
          <FloorError message={floorProblems.defaultMaxStudentsPerDay} />
          <div className="mt-3 flex space-x-2">
            <button
              type="button"
              onClick={() => setDefaultMaxStudentsPerDay(2)}
              className={`px-3 py-1 text-xs rounded ${defaultMaxStudentsPerDay === 2 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              2
            </button>
            <button
              type="button"
              onClick={() => setDefaultMaxStudentsPerDay(3)}
              className={`px-3 py-1 text-xs rounded ${defaultMaxStudentsPerDay === 3 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              3 ⭐
            </button>
            <button
              type="button"
              onClick={() => setDefaultMaxStudentsPerDay(4)}
              className={`px-3 py-1 text-xs rounded ${defaultMaxStudentsPerDay === 4 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              4
            </button>
            <button
              type="button"
              onClick={() => setDefaultMaxStudentsPerDay(5)}
              className={`px-3 py-1 text-xs rounded ${defaultMaxStudentsPerDay === 5 ? 'bg-accent-soft text-primary' : 'bg-surface2 text-tx-secondary hover:bg-surface3'}`}
            >
              5
            </button>
          </div>
        </div>

        {/* Example Preview */}
        <div className="bg-status-info-bg border-l-4 border-primary p-6 rounded">
          <div className="flex items-start">
            <Calendar className="h-6 w-6 text-primary mt-0.5" />
            <div className="ml-3 flex-1">
              <h3 className="text-sm font-medium text-status-info-text">Example Schedule</h3>
              <p className="mt-2 text-sm text-status-info-text">
                With these settings, if an instructor starts at <strong>9:00 AM</strong>, their day will look like:
              </p>
              {previewLessonCount === 0 && (
                <p className="mt-3 text-sm text-status-info-text">Enter at least 1 student to see an example day.</p>
              )}
              <ul className="mt-3 space-y-2 text-sm text-status-info-text" data-testid="example-schedule">
                {[...Array(previewLessonCount)].map((_, i) => {
                  const startMin = (9 * 60) + (i * (defaultLessonDuration + bufferTimeBetweenLessons));
                  const endMin = startMin + defaultLessonDuration;
                  const startHr = Math.floor(startMin / 60);
                  const startMinute = startMin % 60;
                  const endHr = Math.floor(endMin / 60);
                  const endMinute = endMin % 60;
                  const formatHr = (hr: number) => hr > 12 ? hr - 12 : hr;
                  const formatAmPm = (hr: number) => hr >= 12 ? 'PM' : 'AM';

                  return (
                    <li key={i} className="flex items-center">
                      <span className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-accent-soft text-primary text-xs font-medium mr-3">
                        {i + 1}
                      </span>
                      <span className="font-medium">
                        {formatHr(startHr)}:{startMinute.toString().padStart(2, '0')} {formatAmPm(startHr)} - {formatHr(endHr)}:{endMinute.toString().padStart(2, '0')} {formatAmPm(endHr)}
                      </span>
                      <span className="ml-2 text-xs text-primary">
                        ({defaultLessonDuration} min lesson)
                      </span>
                    </li>
                  );
                })}
              </ul>
              {previewLessonCount > 0 && (
                <p className="mt-4 text-sm font-medium text-status-info-text">
                  Day ends at: <strong>{calculateDayEndTime()}</strong>
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Save Button */}
        <div className="flex flex-col items-end gap-2">
          <FloorSummary problems={floorProblems} />
          <Button
            type="button"
            onClick={handleSave}
            disabled={saveMutation.isPending}
          >
            {saveMutation.isPending ? 'Saving...' : 'Save Scheduling Settings'}
          </Button>
        </div>
      </div>
    </div>
  );
};

/**
 * The BSV part of Features, with its switch. Only while BSV is on at the
 * server (docs/ARCHITECTURE.md §23).
 */
const PowerModeSetting: React.FC = () => {
  const { settings, refreshSettings } = useTenant();
  const [message, setMessage] = useState<SaveMessage>(null);

  // Get current power mode status (using snake_case from backend)
  const powerModeEnabled = (settings as any)?.enable_blockchain_payments === true;

  const toggleMutation = useMutation({
    mutationFn: () => tenantsApi.updateSettings({ enableBlockchainPayments: !powerModeEnabled }),
    onSuccess: async () => {
      await refreshSettings();
      setMessage({
        type: 'success',
        text: `Power mode ${!powerModeEnabled ? 'enabled' : 'disabled'} successfully!`,
      });
      setTimeout(() => setMessage(null), 3000);
    },
    onError: (error) => {
      setMessage({ type: 'error', text: mutationErrorText(error, 'Failed to update setting. Please try again.') });
    },
  });

  const handleTogglePowerMode = () => {
    setMessage(null);
    toggleMutation.mutate();
  };

  return (
    <>
      {/* Success/Error Message */}
      {message && (
        <div
          className={`rounded-md p-4 ${message.type === 'success' ? 'bg-status-success-bg text-status-success-text' : 'bg-status-danger-bg text-status-danger-text'
            }`}
        >
          {message.text}
        </div>
      )}

      {/* Power Mode Toggle */}
      <div className="border border-edge rounded-lg p-6">
        <div className="flex items-start justify-between">
          <div className="flex-1">
            <div className="flex items-center">
              <h3 className="text-base font-medium text-tx-primary">Power User Mode</h3>
              <span className="ml-2 inline-flex items-center rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-medium text-purple-800">
                BSV Blockchain
              </span>
            </div>
            <p className="mt-2 text-sm text-tx-muted">
              Show advanced BSV blockchain features throughout the application. When enabled, you'll see:
            </p>
            <ul className="mt-3 text-sm text-tx-muted list-disc list-inside space-y-1">
              <li>Satoshi amounts for all transactions (5 sats per booking)</li>
              <li>Blockchain verification links (WhatsOnChain explorer)</li>
              <li>Transaction IDs and on-chain status</li>
              <li>Craig Wright philosophy alignment sections</li>
              <li>Immutable proof of all treasury transactions</li>
            </ul>

            <div className="mt-4 bg-status-info-bg border-l-4 border-primary p-4">
              <div className="flex">
                <div className="flex-shrink-0">
                  <SettingsIcon className="h-5 w-5 text-primary" />
                </div>
                <div className="ml-3">
                  <p className="text-sm text-status-info-text">
                    <strong>Note:</strong> BSV blockchain integration runs automatically in the background
                    regardless of this setting. This toggle only controls the <strong>visibility</strong> of blockchain
                    details in the UI. Your transactions are always recorded on-chain for immutability.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="ml-6 flex-shrink-0">
            <button
              onClick={handleTogglePowerMode}
              title="Toggle Power Mode"
              aria-label="Toggle Power Mode"
              disabled={toggleMutation.isPending}
              className={`
                relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent
                transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2
                ${powerModeEnabled ? 'bg-primary' : 'bg-edge-strong'}
                ${toggleMutation.isPending ? 'opacity-50 cursor-not-allowed' : ''}
              `}
            >
              <span
                className={`
                  pointer-events-none inline-block h-5 w-5 transform rounded-full bg-surface shadow ring-0
                  transition duration-200 ease-in-out
                  ${powerModeEnabled ? 'translate-x-5' : 'translate-x-0'}
                `}
              />
            </button>
            <span className="ml-3 text-sm font-medium text-tx-primary">
              {powerModeEnabled ? 'ON' : 'OFF'}
            </span>
          </div>
        </div>

        {/* Show current status */}
        <div className="mt-4 pt-4 border-t border-edge">
          <p className="text-xs text-tx-muted">
            Status: {powerModeEnabled ? (
              <span className="text-status-success-text font-medium">Power mode active - BSV features visible</span>
            ) : (
              <span className="text-tx-secondary font-medium">Standard mode - Clean UI without blockchain details</span>
            )}
          </p>
        </div>
      </div>
    </>
  );
};

/**
 * Features Settings Tab
 */
const FeaturesSettings: React.FC = () => {
  const { settings } = useTenant();

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-tx-primary">Feature Toggles</h2>
        <p className="mt-1 text-sm text-tx-muted">
          Enable or disable optional features for your school
        </p>
      </div>

      {isBsvOn(settings) && <PowerModeSetting />}

      <StaffIssueCertificatesSetting />

      {/* Calendar Sync - Now Available! */}
      <div className="border border-status-success-border rounded-lg p-6 bg-status-success-bg">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-medium text-tx-primary flex items-center gap-2">
              📅 Calendar Sync
              <span className="text-xs bg-status-success-bg text-status-success-text px-2 py-0.5 rounded-full">Available</span>
            </h3>
            <p className="mt-1 text-sm text-tx-secondary">
              Instructors can subscribe to their lesson calendar using any calendar app (Google Calendar, Apple Calendar, Outlook).
            </p>
            <p className="mt-2 text-sm text-tx-muted">
              <strong>How to set up:</strong> Go to Instructors → Edit an instructor → Expand "Calendar Sync" section → Enable and share the feed URL with the instructor.
            </p>
          </div>
          <a
            href="/instructors"
            className="text-sm text-primary hover:brightness-75 font-medium whitespace-nowrap"
          >
            Go to Instructors →
          </a>
        </div>
      </div>

      <div className="border border-edge rounded-lg p-6 opacity-50">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-medium text-tx-primary">Digital Certificates</h3>
            <p className="mt-1 text-sm text-tx-muted">
              Generate completion certificates for students
            </p>
          </div>
          <span className="text-sm text-tx-muted">Coming Soon</span>
        </div>
      </div>

    </div>
  );
};

/**
 * "Staff can issue certificates" (docs/ARCHITECTURE.md §73). OFF by default:
 * staff PREPARE a certificate and an owner or admin approves and issues it.
 * ON: staff may issue, and approve prepared certificates, themselves; each
 * is still logged. Only the owner sees this (the Features tab is owner-only)
 * and only the owner may change it (the server refuses anyone else). Every
 * change is written to the audit log.
 */
const StaffIssueCertificatesSetting: React.FC = () => {
  const { settings, refreshSettings } = useTenant();
  const enabled = settings?.staffCanIssueCertificates === true;
  const mutation = useMutation({
    mutationFn: (next: boolean) => tenantsApi.updateSettings({ staffCanIssueCertificates: next }),
    onSuccess: () => refreshSettings(),
  });

  return (
    <div className="border border-edge rounded-lg p-6 space-y-3">
      <div className="flex items-start gap-3">
        <input
          id="staff-can-issue-certificates"
          type="checkbox"
          className="mt-1 h-4 w-4 rounded border-edge-strong"
          checked={enabled}
          disabled={mutation.isPending || !settings}
          onChange={(e) => mutation.mutate(e.target.checked)}
        />
        <div>
          <label htmlFor="staff-can-issue-certificates" className="text-base font-medium text-tx-primary">
            Staff can issue certificates
          </label>
          <p className="mt-1 text-sm text-tx-muted">
            Off: staff prepare a certificate and an owner or admin approves and issues it. On: staff can issue
            certificates themselves and approve ones that were prepared. Either way, who did it is recorded.
          </p>
        </div>
      </div>
      {mutation.isError && (
        <p role="alert" className="text-sm text-status-danger-text">
          {mutationErrorText(mutation.error, 'Could not change this setting. Nothing was changed.')}
        </p>
      )}
    </div>
  );
};

/**
 * Branding Settings Tab
 * Logo URL, primary/secondary/accent color pickers with live preview
 */
const BrandingSettings: React.FC = () => {
  const { settings, refreshSettings } = useTenant();
  const [message, setMessage] = useState<SaveMessage>(null);

  // A bad value stored before the server checked it ("#3") shows as the
  // default blue everywhere, so it does here too.
  const savedColor = isHexColor(settings?.primaryColor) ? settings.primaryColor : DEFAULT_SCHOOL_COLOR;

  const { form, setForm, follow, sent } = useSavedForm({
    logoUrl:      settings?.logoUrl || '',
    primaryColor: savedColor,
  });
  const colorComplete = isHexColor(form.primaryColor);
  const shownColor = colorComplete ? form.primaryColor : savedColor;

  React.useEffect(() => {
    if (!settings) return;
    follow({
      logoUrl:      settings.logoUrl      || '',
      primaryColor: savedColor,
    });
  }, [settings, savedColor, follow]);

  const set = (field: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(f => ({ ...f, [field]: e.target.value }));

  const saveMutation = useMutation({
    mutationFn: (toSave: typeof form) => tenantsApi.updateSettings(toSave),
    onSuccess: async (_saved, toSave) => {
      sent(toSave);
      await refreshSettings();
      const ownColor = getMyLook().look.color !== null;
      setMessage({
        type: 'success',
        text: ownColor
          ? 'Branding saved! Your own screen keeps the color you picked in My look.'
          : 'Branding saved! Colors updated live.',
      });
      setTimeout(() => setMessage(null), ownColor ? 8000 : 3000);
    },
    onError: (error) => {
      setMessage({ type: 'error', text: mutationErrorText(error, 'Failed to save. Please try again.') });
    },
  });

  const handleSave = () => {
    setMessage(null);
    saveMutation.mutate(form);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-tx-primary">Branding</h2>
        <p className="mt-1 text-sm text-tx-muted">Customize your school's visual identity.</p>
      </div>

      {message && (
        <div className={`rounded-md p-4 text-sm font-medium ${
          message.type === 'success' ? 'bg-status-success-bg text-status-success-text border border-status-success-border' : 'bg-status-danger-bg text-status-danger-text border border-status-danger-border'
        }`}>
          {message.type === 'success' ? '✓ ' : '✗ '}{message.text}
        </div>
      )}

      {/* Logo */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">Logo</h3>
        <div>
          <label htmlFor="branding-logo-url" className="block text-sm font-medium text-tx-secondary mb-1">Logo URL</label>
          <p className="text-xs text-tx-muted mb-3">Paste a URL to your logo image (PNG or SVG recommended, transparent background).</p>
          <input
            id="branding-logo-url"
            type="url"
            value={form.logoUrl}
            onChange={set('logoUrl')}
            placeholder="https://yoursite.com/logo.png"
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:ring-2 focus:ring-primary focus:border-transparent"
          />
        </div>
        {form.logoUrl && (
          <div className="mt-3 p-4 bg-surface2 rounded-lg border border-edge flex items-center gap-4">
            <span className="text-xs text-tx-muted">Preview:</span>
            <img
              src={form.logoUrl}
              alt="Logo preview"
              className="h-12 object-contain"
              onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
            />
          </div>
        )}
      </div>

      {/* Brand Color */}
      <div className="border border-edge rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-tx-secondary uppercase tracking-wide">Brand Color</h3>

        {/* Presets */}
        <div>
          <p className="text-sm text-tx-muted mb-3">
            The starting color for everyone at your school. Each person can pick their own in My look.
          </p>
          <p className="text-xs text-tx-muted mb-3">Choose a preset or pick a custom color below.</p>
          <div className="flex flex-wrap gap-2">
            {COLOR_PRESETS.map(p => (
              <button
                key={p.name}
                type="button"
                onClick={() => setForm(f => ({ ...f, primaryColor: p.color }))}
                className={`flex items-center gap-2 px-3 py-2 border rounded-lg text-xs font-medium transition-colors ${
                  form.primaryColor === p.color
                    ? 'border-primary bg-accent-soft text-primary'
                    : 'border-edge bg-surface text-tx-secondary hover:border-edge-strong'
                }`}
              >
                <span className="w-3 h-3 rounded-full" style={{ background: p.color }} />
                {p.name}
              </button>
            ))}
          </div>
        </div>

        {/* Custom picker */}
        <div className="space-y-2 pt-2">
          <label htmlFor="brand-color-picker" className="block text-sm font-medium text-tx-secondary">Custom</label>
          <div className="flex items-center gap-3">
            <input
              id="brand-color-picker"
              type="color"
              title="Pick a brand color"
              value={shownColor}
              onChange={set('primaryColor')}
              className="w-10 h-10 rounded-lg border border-edge-strong cursor-pointer p-0.5"
            />
            <input
              type="text"
              title="Brand color hex value"
              placeholder="#3B82F6"
              value={form.primaryColor}
              onChange={e => {
                const v = e.target.value;
                if (/^#[0-9A-Fa-f]{0,6}$/.test(v)) setForm(f => ({ ...f, primaryColor: v }));
              }}
              maxLength={7}
              aria-invalid={!colorComplete}
              aria-describedby={colorComplete ? undefined : 'brand-color-hex-error'}
              className="w-32 px-3 py-2 border border-edge-strong rounded-lg text-sm font-mono focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
          {!colorComplete && (
            <p id="brand-color-hex-error" className="text-sm text-status-danger-text">
              Finish the color code: # and 6 characters, like #3B82F6.
            </p>
          )}
          <div className="h-2 rounded-full mt-1" style={{ background: shownColor }} />
        </div>

        {/* Live preview, in the current theme - the same classes the app uses,
            with this color's shades instead of the saved one's. */}
        <div
          data-testid="brand-color-preview"
          className="accent-scope mt-2 flex flex-wrap items-center gap-4 rounded-lg border border-edge bg-surface px-4 py-3 text-sm font-medium"
          style={accentVars(shownColor) as React.CSSProperties}
        >
          <span className="rounded-full bg-action px-4 py-2 text-on-action">Main button</span>
          <span className="rounded-full bg-accent-soft px-3 py-1.5 text-primary">Selected</span>
          <span className="text-primary underline">Link</span>
        </div>
      </div>

      <div className="flex justify-end pt-2">
        <Button
          type="button"
          onClick={handleSave}
          disabled={saveMutation.isPending || !colorComplete}
        >
          {saveMutation.isPending ? 'Saving…' : 'Save Branding'}
        </Button>
      </div>
    </div>
  );
};

/**
 * Notifications Settings Tab
 */
const NotificationsSettings: React.FC = () => {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-tx-primary">Notification Settings</h2>
        <p className="mt-1 text-sm text-tx-muted">
          Configure email and SMS notifications
        </p>
      </div>

      <div className="text-center text-tx-muted py-12">
        Coming soon: Email templates, SMS settings, notification preferences, etc.
      </div>
    </div>
  );
};

export default SettingsPage;
