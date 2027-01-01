import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { approvalsApi, certificateStockApi, dashboardApi, paymentsApi, studentsApi } from '@/api';
import type { Lesson } from '@/types';
import { isOffice } from '@/components/layout/nav';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import type { SchoolClock } from './useSchoolClock';
import { studentName } from '@/utils/studentCards';
import { isToFollowUp } from '@/utils/studentStatus';
import { addCalendarDays, parseLocalDate, toDateOnlyString } from '@/utils/timeFormat';
import { needsTurning18Alert } from '@/utils/turning18';

export interface NeedsYouRow {
  key: string;
  title: string;
  detail?: string;
  button: 'Open' | 'Review';
  to: string;
  state?: unknown;
  /** Never hidden behind "more". */
  urgent?: boolean;
  /** Only a single no-show follow-up can be dismissed. */
  dismissId?: string;
}

export interface NeedsYou {
  rows: NeedsYouRow[];
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

/** The first `limit` rows in their own order, but every urgent one, however many. */
export function firstRows<T extends { urgent?: boolean }>(rows: T[], limit: number): T[] {
  let room = limit - rows.filter((r) => r.urgent).length;
  return rows.filter((r) => r.urgent || room-- > 0);
}

/** Dismiss a no-show follow-up (`dismissId`). */
export function useDismissNoShow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) => dashboardApi.dismissAlert(notificationId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['dashboard', 'no-show-alerts'] }),
  });
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Ava Mitchell, Marcus Lee and 3 more". `total`: when not everybody was loaded. */
function names(all: string[], total = all.length): string {
  if (total <= 2) return all.slice(0, 2).join(', ');
  return `${all[0]}, ${all[1]} and ${total - 2} more`;
}

/**
 * Everything Home warns about, as one list (docs/ARCHITECTURE.md §104). Each
 * rule is the one its own page uses. A role the server would refuse a read
 * never asks for it (§70, §73, §74).
 */
export function useNeedsYou({ today, time }: SchoolClock, lessonsQuery: UseQueryResult<{ data?: Lesson[] }>): NeedsYou {
  const lessons = lessonsQuery.data?.data;
  const { user } = useAuth();
  const { settings } = useTenant();
  const office = isOffice(user?.role);
  const viewer = user?.role === 'viewer';

  const students = useQuery({ queryKey: ['students'], queryFn: () => studentsApi.getAll(1, 1000) });
  const payments = useQuery({ queryKey: ['payments'], queryFn: () => paymentsApi.getAll(1, 1000), enabled: office });
  const noShows = useQuery({ queryKey: ['dashboard', 'no-show-alerts'], queryFn: () => dashboardApi.getNoShowAlerts() });
  const licenses = useQuery({ queryKey: ['dashboard', 'license-expiry-alerts'], queryFn: () => dashboardApi.getLicenseExpiryAlerts() });
  const approvals = useQuery({
    queryKey: ['approvals', 'summary'],
    queryFn: () => approvalsApi.summary(),
    staleTime: 30_000,
    enabled: office,
  });
  // By the server's rule, and its number: the first two names are enough (§108).
  const ready = useQuery({
    queryKey: ['students', 'to-finish', today],
    queryFn: () => studentsApi.getOverview({ status: 'active', step: 'finish' }, 1, 2),
    enabled: office && today !== null,
  });
  const held = useQuery({
    queryKey: ['certificate-stock', 'held-too-long'],
    queryFn: () => certificateStockApi.heldTooLong(),
    enabled: (office || viewer) && settings?.enableCertificates === true,
  });

  const roster = students.data?.data;
  const noShowAlerts = noShows.data?.data;
  const fromStudents = useMemo(() => {
    if (!roster || !today) return null;
    const now = parseLocalDate(today);
    const inThirtyDays = addCalendarDays(today, 30);
    const lessonsOf = new Map<string, Lesson[]>();
    for (const lesson of lessons ?? []) {
      const own = lessonsOf.get(lesson.studentId);
      if (own) own.push(lesson);
      else lessonsOf.set(lesson.studentId, [lesson]);
    }
    const noShowOpen = new Set(noShowAlerts?.map((a) => a.studentId));
    return {
      followUp: lessons
        ? roster.filter((s) => isToFollowUp(s, lessonsOf.get(s.id) ?? [], now, noShowOpen.has(s.id), time))
        : [],
      permits: roster.filter((s) => {
        if (!s.learnerPermitExpiration) return false;
        const expires = toDateOnlyString(s.learnerPermitExpiration);
        return expires >= today && expires <= inThirtyDays;
      }),
      turning18: roster.filter((s) => needsTurning18Alert(s, today)),
    };
  }, [roster, lessons, today, time, noShowAlerts]);

  const rows: NeedsYouRow[] = [];

  if (held.data && held.data.count > 0) {
    rows.push({
      key: 'held',
      title: `${count(held.data.count, 'certificate form', 'certificate forms')} held over ${held.data.days} days`,
      detail: held.data.instructors.map((i) => `${i.instructorName} (${i.count})`).join(', '),
      button: 'Open',
      to: viewer ? '/certificate-stock' : '/certificates?section=stock',
      urgent: true,
    });
  }

  const licenseAlerts = licenses.data?.data ?? [];
  const expired = licenseAlerts.filter((a) => a.daysUntilExpiry < 0);
  const licenseRow: NeedsYouRow = {
    key: 'licenses',
    title:
      expired.length > 0
        ? count(expired.length, 'instructor license expired', 'instructor licenses expired')
        : count(licenseAlerts.length, 'instructor license expiring', 'instructor licenses expiring'),
    detail:
      licenseAlerts.length === 1
        ? `${licenseAlerts[0].instructorName}${expired.length ? '' : `, ${licenseAlerts[0].daysUntilExpiry === 0 ? 'today' : `in ${count(licenseAlerts[0].daysUntilExpiry, 'day', 'days')}`}`}`
        : `${names((expired.length ? expired : licenseAlerts).map((a) => a.instructorName))}${
            expired.length && expired.length < licenseAlerts.length ? `; ${licenseAlerts.length - expired.length} more expiring` : ''
          }`,
    button: 'Open',
    to: '/instructors',
    urgent: expired.length > 0,
  };
  if (expired.length > 0) rows.push(licenseRow);

  const toFinish = office ? (ready.data?.pagination?.total ?? 0) : 0;
  if (ready.data && toFinish > 0) {
    rows.push({
      key: 'finish',
      title: `${count(toFinish, 'student', 'students')} ready to finish`,
      detail: names(ready.data.data.map(studentName), toFinish),
      button: 'Open',
      ...(toFinish === 1 ? { to: `/students/${ready.data.data[0].id}` } : { to: '/students', state: { filter: 'to_finish' } }),
    });
  }

  const waiting = approvals.data?.waiting ?? 0;
  const mine = approvals.data?.myPending ?? 0;
  if (waiting > 0) {
    rows.push({ key: 'approvals', title: `${count(waiting, 'request', 'requests')} to approve`, button: 'Review', to: '/approvals' });
  }
  if (user?.role === 'staff' && mine > 0) {
    rows.push({
      key: 'my-requests',
      title: `${count(mine, 'of your requests is', 'of your requests are')} waiting`,
      detail: 'An owner or admin decides',
      button: 'Open',
      to: '/approvals',
    });
  }

  const permits = fromStudents?.permits ?? [];
  if (permits.length > 0) {
    rows.push({
      key: 'permits',
      title: permits.length === 1 ? 'Permit expiring' : `${permits.length} permits expiring`,
      detail: names(permits.map((s) => s.fullName)),
      button: 'Open',
      to: permits.length === 1 ? `/students/${permits[0].id}` : '/students',
    });
  }

  if (licenseAlerts.length > 0 && expired.length === 0) rows.push(licenseRow);

  if (noShowAlerts && noShowAlerts.length > 0) {
    rows.push({
      key: 'no-shows',
      title: noShowAlerts.length === 1 ? 'No-show follow-up' : `${noShowAlerts.length} no-shows to follow up`,
      detail: names(noShowAlerts.map((a) => a.studentName)),
      button: 'Open',
      to: '/students',
      state: { filter: 'no_show_followup' },
      dismissId: noShowAlerts.length === 1 && office ? noShowAlerts[0].notificationId : undefined,
    });
  }

  const turning18 = fromStudents?.turning18 ?? [];
  if (turning18.length > 0) {
    rows.push({
      key: 'turning-18',
      title: `${count(turning18.length, 'student', 'students')} turning 18`,
      detail: `Confirm remaining hours: ${names(turning18.map((s) => s.fullName))}`,
      button: 'Open',
      to: '/students',
      state: { filter: 'turning_18' },
    });
  }

  const followUp = fromStudents?.followUp ?? [];
  if (followUp.length > 0) {
    rows.push({
      key: 'follow-up',
      title: `${count(followUp.length, 'student', 'students')} to follow up`,
      detail: names(followUp.map((s) => s.fullName)),
      button: 'Open',
      to: '/students',
      state: { filter: 'needs_attention' },
    });
  }

  const pending = (payments.data?.data ?? []).filter((p) => p.status === 'pending');
  if (pending.length > 0) {
    rows.push({ key: 'payments', title: count(pending.length, 'pending payment', 'pending payments'), button: 'Open', to: '/payments' });
  }

  // Follow-ups come from the lessons, so without them this list isn't whole.
  const all = [lessonsQuery, students, payments, noShows, licenses, approvals, held, ready];
  return {
    rows,
    // isLoading is false for a read this role never makes.
    loading: all.some((q) => q.isLoading),
    failed: all.some((q) => q.isError),
    retry: () => all.filter((q) => q.isError).forEach((q) => void q.refetch()),
  };
}
