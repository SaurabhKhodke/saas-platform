import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { PERMISSIONS } from '@opspulse/shared-types';
import { AppShell } from '@/components/layout/AppShell';
import { AuthProvider, useAuth } from '@/features/auth/AuthContext';
import { LoginPage } from '@/features/auth/LoginPage';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { CustomerDetailPage } from '@/features/customers/CustomerDetailPage';
import { CustomersPage } from '@/features/customers/CustomersPage';
import { TenantDashboardPage } from '@/features/dashboard/TenantDashboardPage';
import { NotificationsPage } from '@/features/notifications/NotificationsPage';
import { PlatformAuditLogsPage } from '@/features/platform-admin/PlatformAuditLogsPage';
import { PlatformDeploymentsPage } from '@/features/platform-admin/PlatformDeploymentsPage';
import { PlatformFaultInjectionPage } from '@/features/platform-admin/PlatformFaultInjectionPage';
import { PlatformInfrastructurePage } from '@/features/platform-admin/PlatformInfrastructurePage';
import { PlatformLiveTrafficPage } from '@/features/platform-admin/PlatformLiveTrafficPage';
import { PlatformOverviewPage } from '@/features/platform-admin/PlatformOverviewPage';
import { PlatformQueuesPage } from '@/features/platform-admin/PlatformQueuesPage';
import { PlatformSimulationsPage } from '@/features/platform-admin/PlatformSimulationsPage';
import { PlatformSystemAnalyticsPage } from '@/features/platform-admin/PlatformSystemAnalyticsPage';
import { PlatformTenantsUsersPage } from '@/features/platform-admin/PlatformTenantsUsersPage';
import { PlatformVisualizerPage } from '@/features/platform-admin/PlatformVisualizerPage';
import { TicketDetailPage } from '@/features/tickets/TicketDetailPage';
import { TicketsPage } from '@/features/tickets/TicketsPage';

function HomeRedirect() {
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <Navigate
      to={user.scope === 'PLATFORM' ? '/platform/overview' : '/dashboard'}
      replace
    />
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<HomeRedirect />} />

      {/* Tenant Workspace Routes */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute requiredScope="TENANT">
            <AppShell>
              <TenantDashboardPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/customers"
        element={
          <ProtectedRoute
            requiredScope="TENANT"
            requiredPermission={PERMISSIONS.CUSTOMERS_READ}
          >
            <AppShell>
              <CustomersPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/customers/:id"
        element={
          <ProtectedRoute
            requiredScope="TENANT"
            requiredPermission={PERMISSIONS.CUSTOMERS_READ}
          >
            <AppShell>
              <CustomerDetailPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/tickets"
        element={
          <ProtectedRoute
            requiredScope="TENANT"
            requiredPermission={PERMISSIONS.TICKETS_READ}
          >
            <AppShell>
              <TicketsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/tickets/:id"
        element={
          <ProtectedRoute
            requiredScope="TENANT"
            requiredPermission={PERMISSIONS.TICKETS_READ}
          >
            <AppShell>
              <TicketDetailPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/notifications"
        element={
          <ProtectedRoute
            requiredScope="TENANT"
            requiredPermission={PERMISSIONS.TENANT_READ}
          >
            <AppShell>
              <NotificationsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Platform Super Admin Routes */}
      <Route
        path="/platform/overview"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_OVERVIEW_READ}
          >
            <AppShell>
              <PlatformOverviewPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/tenants"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_TENANTS_READ}
          >
            <AppShell>
              <PlatformTenantsUsersPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/infrastructure"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_INFRASTRUCTURE_READ}
          >
            <AppShell>
              <PlatformInfrastructurePage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/queues"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_INFRASTRUCTURE_READ}
          >
            <AppShell>
              <PlatformQueuesPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/simulations"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_SIMULATIONS_READ}
          >
            <AppShell>
              <PlatformSimulationsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/audit-logs"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_AUDIT_READ}
          >
            <AppShell>
              <PlatformAuditLogsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />

      <Route
        path="/platform/live-traffic"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_OVERVIEW_READ}
          >
            <AppShell>
              <PlatformLiveTrafficPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/analytics"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_OVERVIEW_READ}
          >
            <AppShell>
              <PlatformSystemAnalyticsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/fault-injection"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_FAULTS_EXECUTE}
          >
            <AppShell>
              <PlatformFaultInjectionPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/deployments"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_OVERVIEW_READ}
          >
            <AppShell>
              <PlatformDeploymentsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/platform/visualizer"
        element={
          <ProtectedRoute
            requiredScope="PLATFORM"
            requiredPermission={PERMISSIONS.PLATFORM_OVERVIEW_READ}
          >
            <AppShell>
              <PlatformVisualizerPage />
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Legacy Phase 5, 6 & 7 Roadmap URL Redirects */}
      <Route path="/platform/roadmap/live-traffic" element={<Navigate to="/platform/live-traffic" replace />} />
      <Route path="/platform/roadmap/analytics" element={<Navigate to="/platform/analytics" replace />} />
      <Route path="/platform/roadmap/fault-injection" element={<Navigate to="/platform/fault-injection" replace />} />
      <Route path="/platform/roadmap/deployments" element={<Navigate to="/platform/deployments" replace />} />

      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
        <Toaster position="top-right" richColors />
      </AuthProvider>
    </BrowserRouter>
  );
}
