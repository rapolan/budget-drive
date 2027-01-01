import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BadgeMomentProvider } from './contexts/BadgeMomentContext';
import { TenantProvider, useTenant } from '@/contexts/TenantContext';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { lastPersonHere, onHandOver } from '@/api/tabSession';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { AppLayout } from '@/components/layout/AppLayout';
import { useFollowHistory } from '@/hooks/useBackCloses';
import { InstructorLayout } from '@/components/layout/InstructorLayout';
import { RequireRole } from '@/components/routing/RequireRole';
import { ErrorBoundary } from '@/components/common';
import { EnvironmentBanner } from '@/components/common/EnvironmentBanner';
import { SharedBrowserGuard } from '@/components/common/SharedBrowserGuard';
import { DashboardPage } from '@/pages/Dashboard';
import { StudentsPage } from '@/pages/Students';
import { StudentPage } from '@/pages/Student';
import { InstructorsPage } from '@/pages/Instructors';
import { VehiclesPage } from '@/pages/Vehicles';
import { LessonsPage } from '@/pages/Lessons';
import { ReviewQueuePage } from '@/pages/ReviewQueue';
import { ApprovalsPage } from '@/pages/Approvals';
import { CertificatesPage } from '@/pages/Certificates';
import { ArchivePage } from '@/pages/Archive';
import { CertificatePrintPage } from '@/pages/CertificatePrint';
import { Dl803PrintPage } from '@/pages/Dl803Print';
import { CertificateStockViewPage } from '@/pages/CertificateStockView';
import { InstructorMyCertificatesPage } from '@/pages/instructor/MyCertificates';
import { ClassroomPage } from '@/pages/Classroom';
import { SchedulingPage } from '@/pages/Scheduling';
import TreasuryPage from '@/pages/Treasury';
import { ByInstructorPage } from '@/pages/ByInstructor';
import { NotificationSettingsPage } from '@/pages/NotificationSettings';
import { PaymentPage } from '@/pages/Payment';
import { PaymentsPage } from '@/pages/Payments';
import { PaymentReceiptPrintPage } from '@/pages/PaymentReceiptPrint';
import NotificationHistory from '@/pages/NotificationHistory';
import { SettingsPage } from '@/pages/Settings';
import { InstructorMyTodayPage } from '@/pages/instructor/MyToday';
import { InstructorMyStudentsPage } from '@/pages/instructor/MyStudents';
import { InstructorMyProfilePage } from '@/pages/instructor/MyProfile';
import { ProfilePage } from '@/pages/Profile';
import { LoginPage } from '@/pages/Login';
import { AcceptInvitePage } from '@/pages/AcceptInvite';
import { SignupPage } from '@/pages/Signup';
import { TermsPage } from '@/pages/Terms';
import { PrivacyPage } from '@/pages/Privacy';
import { OnboardingWizardPage } from '@/pages/onboarding/Onboarding';
import { landingPathForRole } from '@/utils/roleRouting';
import { isBsvOn } from '@/utils/bsv';

// Create a query client
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

// Query keys (['students'], ['payments']...) name no person or school, so nothing may outlive the person
// it was loaded for (docs/ARCHITECTURE.md section 101): loaded data, loads in
// progress, retries, and saves still waiting for a connection.
onHandOver(() => {
  void queryClient.cancelQueries();
  queryClient.clear();
});

// Protected route wrapper
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  // Show loading while checking auth
  if (isLoading) {
    return (
      <div className="min-h-screen bg-appbg flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent"></div>
      </div>
    );
  }

  // Redirect to login if not authenticated
  if (!isAuthenticated) {
    // Whose page it was: the next person doesn't return to it (Login.tsx).
    return <Navigate to="/login" state={{ from: location, fromPerson: lastPersonHere() }} replace />;
  }

  return <>{children}</>;
};

// AuthenticatedApp wraps TenantProvider INSIDE the auth check so it only
// fetches tenant data when the user is actually logged in.
const AuthenticatedApp: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, user } = useAuth();
  if (!isAuthenticated) return <>{children}</>;
  // Keyed by person: going straight from one to another (signing up while
  // signed in) must not keep the last one's school settings.
  return <TenantProvider key={user?.id}><BadgeMomentProvider>{children}</BadgeMomentProvider></TenantProvider>;
};

// Redirects to the dashboard when a feature flag is off - unlike the
// menus, which only hide the nav link, this actually blocks the route
// itself so a disabled feature isn't reachable-but-broken by direct URL.
// Must render inside TenantProvider (i.e. inside ProtectedRoute).
const FeatureFlagRoute: React.FC<{ flag: 'enableDriverEducation'; children: React.ReactNode }> = ({
  flag,
  children,
}) => {
  const { settings } = useTenant();
  if (settings && settings[flag] !== true) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
};

// Pages about BSV don't exist while it is off (§23). Unlike the flag above,
// nothing is shown until the settings are here: an unknown is off.
const BsvRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { settings, loading } = useTenant();
  if (isBsvOn(settings)) return <>{children}</>;
  return loading && !settings ? null : <Navigate to="/" replace />;
};

// Root path ("/") branches by role rather than being gated by RequireRole -
// both an admin and an instructor are allowed to land somewhere from "/",
// they just land on different pages. Keeps instructor-landing logic out of
// DashboardPage itself.
//
// An owner/admin whose tenant hasn't finished onboarding (a brand-new
// self-service signup - onboardingCompletedAt is null) is redirected into
// the wizard instead of the dashboard. Deliberately scoped to the "/" path
// only (never hijacks a direct navigation to some other page mid-session)
// and to the owner only (an un-onboarded tenant's admin/staff/instructor
// users still land on their normal page - only the owner, who alone can
// complete the wizard (§72), gets routed into it).
const RoleLandingRedirect: React.FC = () => {
  const { user } = useAuth();
  const { settings, loading: tenantLoading } = useTenant();
  const landingPath = landingPathForRole(user?.role);
  if (landingPath !== '/') {
    return <Navigate to={landingPath} replace />;
  }
  if (!tenantLoading && user?.role === 'owner' && settings && !settings.onboardingCompletedAt) {
    return <Navigate to="/onboarding" replace />;
  }
  return (
    <AppLayout>
      <DashboardPage />
    </AppLayout>
  );
};

// "My profile" (/profile) is the one page every signed-in role can open - the
// account itself, not a feature - so it has no RequireRole gate. An instructor
// has one profile, /my/profile, which has the account's forms too (§28): this
// address leads there, with what comes after the ? and the #.
const ProfileRoute: React.FC = () => {
  const { user } = useAuth();
  const { search, hash, key } = useLocation();
  const instructor = user?.role === 'instructor';

  // The user menu's "My look" link. The router doesn't scroll to a #, and
  // `key` is new for every click, so a second click works too.
  useEffect(() => {
    const card = hash === '#my-look' ? document.getElementById('my-look') : null;
    card?.scrollIntoView({ block: 'start' });
    card?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [hash, key]);

  if (instructor) return <Navigate to={{ pathname: '/my/profile', search, hash }} replace />;
  return (
    <AppLayout>
      <ProfilePage />
    </AppLayout>
  );
};

// Every route below except "/", "/profile" and the instructor's own "/my/*" tree is
// admin/staff territory - mirrors layout/nav.ts's own per-item `roles`
// arrays, so the route gates and the nav visibility stay in sync by
// construction.
const ADMIN_STAFF_ROLES = ['owner', 'admin', 'staff'] as const;
const ADMIN_ONLY_ROLES = ['owner', 'admin'] as const;

// Exported for App.routes.test.tsx (the real route table under a MemoryRouter).
export function AppRoutes() {
  return (
    <Routes>
      {/* Public route - Login */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/accept-invite" element={<AcceptInvitePage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />

      {/* First-login onboarding wizard - owner only (§72: only the owner
          changes school settings), no AppLayout (a full-screen, focused
          flow, not part of the normal nav chrome) */}
      <Route
        path="/onboarding"
        element={
          <ProtectedRoute>
            <RequireRole allow={['owner']}>
              <OnboardingWizardPage />
            </RequireRole>
          </ProtectedRoute>
        }
      />

      {/* Protected routes */}
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <RoleLandingRedirect />
          </ProtectedRoute>
        }
      />

      <Route
        path="/profile"
        element={
          <ProtectedRoute>
            <ProfileRoute />
          </ProtectedRoute>
        }
      />

      {/* Instructor-role experience - a focused shell, exclusively
          instructor-facing (owner/admin/staff are excluded too, so a saved
          URL never lands an admin in the stripped-down view). */}
      <Route
        path="/my/today"
        element={
          <ProtectedRoute>
            <RequireRole allow={['instructor']}>
              <InstructorLayout>
                <InstructorMyTodayPage />
              </InstructorLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/my/students/:id?"
        element={
          <ProtectedRoute>
            <RequireRole allow={['instructor']}>
              <InstructorLayout>
                <InstructorMyStudentsPage />
              </InstructorLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/my/certificates"
        element={
          <ProtectedRoute>
            <RequireRole allow={['instructor']}>
              <InstructorLayout>
                <InstructorMyCertificatesPage />
              </InstructorLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/my/profile"
        element={
          <ProtectedRoute>
            <RequireRole allow={['instructor']}>
              <InstructorLayout>
                <InstructorMyProfilePage />
              </InstructorLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />

      <Route
        path="/students"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <StudentsPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/students/:id"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <StudentPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/instructors"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <InstructorsPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/vehicles"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <VehiclesPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/lessons"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <LessonsPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/approvals"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <ApprovalsPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/review-queue"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <ReviewQueuePage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/scheduling"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <SchedulingPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      {/* "Revenue from lessons" until §136. */}
      <Route path="/instructor-earnings" element={<Navigate to="/payments/by-instructor" replace />} />
      <Route
        path="/payments"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <PaymentsPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/treasury"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_ONLY_ROLES]}>
              <BsvRoute>
                <AppLayout>
                  <TreasuryPage />
                </AppLayout>
              </BsvRoute>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/certificates"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <CertificatesPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      {/* No AppLayout - a bare page for the Print button to open in a new
          tab, with no menus to hide or fight during print. */}
      <Route
        path="/certificates/:id/print"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <CertificatePrintPage />
            </RequireRole>
          </ProtectedRoute>
        }
      />
      {/* §74: DL 803 data for one stock batch - same bare-page pattern. */}
      <Route
        path="/certificate-stock/batches/:id/dl803"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <Dl803PrintPage />
            </RequireRole>
          </ProtectedRoute>
        }
      />
      {/* §74: the viewer's read-only certificate stock (the office uses the
          Certificates page's Stock tab). */}
      <Route
        path="/certificate-stock"
        element={
          <ProtectedRoute>
            <RequireRole allow={['viewer']}>
              <AppLayout>
                <CertificateStockViewPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/payments/by-instructor"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_ONLY_ROLES]}>
              <AppLayout>
                <ByInstructorPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/payments/:id"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <PaymentPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      {/* Same bare-page pattern as the certificate print route above -
          payments-phase1's printable receipt. */}
      <Route
        path="/payments/:id/receipt"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <PaymentReceiptPrintPage />
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/archive"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <ArchivePage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/classroom"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <FeatureFlagRoute flag="enableDriverEducation">
                <AppLayout>
                  <ClassroomPage />
                </AppLayout>
              </FeatureFlagRoute>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/notifications"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <NotificationSettingsPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/notification-history"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_STAFF_ROLES]}>
              <AppLayout>
                <NotificationHistory />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <RequireRole allow={[...ADMIN_ONLY_ROLES]}>
              <AppLayout>
                <SettingsPage />
              </AppLayout>
            </RequireRole>
          </ProtectedRoute>
        }
      />
      {/* Catch all - redirect to "/", which RoleLandingRedirect then sends
          onward to each role's own landing page - so an unknown URL for an
          instructor still resolves to their own page, never a blank/error
          screen. */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/** Places in the history left over from before a reload never use up a Back, on any page (§116). */
const FollowHistory: React.FC = () => {
  useFollowHistory();
  return null;
};

function App() {
  return (
    <ThemeProvider>
      {/* Staging build only: the TEST banner, on every page (outside the
          routes and the error boundary, so even an error screen shows it). */}
      <EnvironmentBanner />
      <SharedBrowserGuard>
        <ErrorBoundary>
          <QueryClientProvider client={queryClient}>
            <BrowserRouter>
              <FollowHistory />
              <AuthProvider>
                <AuthenticatedApp>
                  <AppRoutes />
                </AuthenticatedApp>
              </AuthProvider>
            </BrowserRouter>
          </QueryClientProvider>
        </ErrorBoundary>
      </SharedBrowserGuard>
    </ThemeProvider>
  );
}

export default App;
