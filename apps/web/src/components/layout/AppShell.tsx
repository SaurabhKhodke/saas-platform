import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  ClipboardList,
  Cpu,
  FlaskConical,
  LayoutDashboard,
  Layers,
  LogOut,
  Menu,
  Network,
  Rocket,
  Server,
  Shield,
  Ticket,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PERMISSIONS } from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuth } from '@/features/auth/AuthContext';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (!user) {
    return <>{children}</>;
  }

  const isPlatform = user.scope === 'PLATFORM';
  const tenantRoles = user.activeTenant?.roles ?? [];
  const isCustomer =
    tenantRoles.includes('CUSTOMER') && !hasPermission(PERMISSIONS.CUSTOMERS_UPDATE);

  const tenantNav: NavItem[] = [
    { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
    ...(isCustomer
      ? user.activeTenant?.customerProfileId
        ? [
            {
              label: 'My Profile',
              to: `/customers/${user.activeTenant.customerProfileId}`,
              icon: Users,
            },
          ]
        : []
      : [{ label: 'Customers', to: '/customers', icon: Users }]),
    { label: 'Tickets', to: '/tickets', icon: Ticket },
    { label: 'Notifications', to: '/notifications', icon: Bell },
  ];

  const platformImplementedNav: NavItem[] = [
    { label: 'Overview', to: '/platform/overview', icon: LayoutDashboard },
    { label: 'Tenants & Users', to: '/platform/tenants', icon: Building2 },
    { label: 'Infrastructure', to: '/platform/infrastructure', icon: Server },
    { label: 'Visualizer', to: '/platform/visualizer', icon: Network, badge: 'NEW' },
    { label: 'Queue Explorer', to: '/platform/queues', icon: Layers },
    { label: 'Live Traffic', to: '/platform/live-traffic', icon: Activity },
    { label: 'Simulation Lab', to: '/platform/simulations', icon: FlaskConical },
    { label: 'Fault Injection', to: '/platform/fault-injection', icon: Zap },
    { label: 'Analytics', to: '/platform/analytics', icon: BarChart3 },
    { label: 'Deployments', to: '/platform/deployments', icon: Rocket },
    { label: 'Audit Logs', to: '/platform/audit-logs', icon: ClipboardList },
  ];

  const handleLogout = async () => {
    await logout();
    toast.success('Signed out cleanly.');
    navigate('/login', { replace: true });
  };

  const renderNavLink = (item: NavItem, darkSidebar: boolean) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        onClick={() => setMobileMenuOpen(false)}
        className={({ isActive }) =>
          cn(
            'flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors',
            darkSidebar
              ? isActive
                ? 'bg-indigo-600 text-white'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              : isActive
                ? 'bg-indigo-50 text-indigo-700'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
          )
        }
      >
        <span className="flex items-center gap-2.5 truncate">
          <Icon className="h-4 w-4 shrink-0" />
          <span className="truncate">{item.label}</span>
        </span>
        {item.badge && (
          <span
            className={cn(
              'ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold',
              darkSidebar
                ? 'bg-slate-800 text-slate-300'
                : 'bg-slate-100 text-slate-600',
            )}
          >
            {item.badge}
          </span>
        )}
      </NavLink>
    );
  };

  const sidebarContent = (
    <div
      className={cn(
        'flex h-full flex-col justify-between',
        isPlatform ? 'bg-slate-900 text-slate-100' : 'border-r border-slate-200 bg-white text-slate-900',
      )}
    >
      <div>
        <div
          className={cn(
            'flex h-14 items-center gap-2.5 px-4 border-b',
            isPlatform ? 'border-slate-800' : 'border-slate-200',
          )}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white">
            {isPlatform ? <Cpu className="h-4 w-4" /> : <Activity className="h-4 w-4" />}
          </div>
          <Link
            to={isPlatform ? '/platform/overview' : '/dashboard'}
            className="flex flex-col leading-tight"
          >
            <span className="text-sm font-bold tracking-tight">OpsPulse</span>
            <span
              className={cn(
                'text-[10px] font-medium',
                isPlatform ? 'text-slate-400' : 'text-slate-500',
              )}
            >
              {isPlatform
                ? 'Platform Control Center'
                : user.activeTenant?.name ?? 'Tenant Workspace'}
            </span>
          </Link>
        </div>

        <nav className="space-y-1 p-3" aria-label="Primary Navigation">
          {isPlatform ? (
            <>
              <p className="px-3 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Control Center
              </p>
              {platformImplementedNav.map((item) => renderNavLink(item, true))}
            </>
          ) : (
            <>
              <p className="px-3 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {isCustomer ? 'Customer Portal' : 'Operations'}
              </p>
              {tenantNav.map((item) => renderNavLink(item, false))}
            </>
          )}
        </nav>
      </div>

      <div
        className={cn(
          'border-t p-3 text-xs',
          isPlatform ? 'border-slate-800 text-slate-400' : 'border-slate-200 text-slate-500',
        )}
      >
        <div className="flex items-center justify-between">
          <span>Environment</span>
          <Badge variant={isPlatform ? 'dark' : 'default'}>LOCAL DEV</Badge>
        </div>
      </div>
    </div>
  );

  const primaryRole = user.platformRole ?? user.activeTenant?.roles[0] ?? 'USER';

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 md:block">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-64">{sidebarContent}</div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle navigation"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>

            {isPlatform ? (
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-indigo-600" />
                <span className="text-sm font-semibold text-slate-900">
                  Platform Super Admin
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  {user.activeTenant?.name}
                </span>
                <Badge variant="primary" className="hidden sm:inline-flex">
                  {user.activeTenant?.slug}
                </Badge>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-semibold text-slate-900">
                {user.firstName} {user.lastName}
              </p>
              <p className="text-[11px] text-slate-500">{user.email}</p>
            </div>
            <Badge variant={isPlatform ? 'dark' : 'default'}>{primaryRole}</Badge>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleLogout()}
              title="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>

        {/* Main Content */}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
