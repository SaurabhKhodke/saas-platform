import { useCallback, useEffect, useState } from 'react';
import { Building2, CheckCircle2, FlaskConical, Ticket, Users } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/state-views';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';

interface PlatformOverviewResponse {
  kpis: {
    totalTenants: number;
    activeTenants: number;
    totalUsers: number;
    totalCustomers: number;
    totalTickets: number;
    historicalSimulations: number;
  };
  tenantDistribution: Array<{
    id: string;
    name: string;
    slug: string;
    plan: string;
    status: string;
    users: number;
    customers: number;
    tickets: number;
    teams: number;
  }>;
  ticketDistribution: {
    byStatus: Array<{ status: string; count: number }>;
    byPriority: Array<{ priority: string; count: number }>;
  };
  recentActivity: Array<{
    id: string;
    action: string;
    resourceType: string;
    summary: string;
    createdAt: string;
    tenant: { name: string; slug: string } | null;
    actorUser: { email: string; firstName: string; lastName: string } | null;
  }>;
}

export function PlatformOverviewPage() {
  const [data, setData] = useState<PlatformOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadOverview = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<PlatformOverviewResponse>('/platform/overview')
      .then((res) => {
        if (active) {
          setData(res.data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiClientError ? err.message : 'Failed to load platform overview.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  if (loading) return <LoadingState label="Loading platform-wide telemetry from PostgreSQL..." />;
  if (error || !data) {
    return <ErrorState message={error ?? 'No platform overview data.'} onRetry={() => void loadOverview()} />;
  }

  const kpis = [
    { label: 'Total Tenants', value: data.kpis.totalTenants, icon: Building2 },
    { label: 'Active Tenants', value: data.kpis.activeTenants, icon: CheckCircle2 },
    { label: 'Platform Users', value: data.kpis.totalUsers, icon: Users },
    { label: 'Total Customers', value: data.kpis.totalCustomers, icon: Users },
    { label: 'Total Tickets', value: data.kpis.totalTickets, icon: Ticket },
    { label: 'Demo Sim Runs', value: data.kpis.historicalSimulations, icon: FlaskConical },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Platform Overview
          </h1>
          <p className="text-xs text-slate-500">
            Cross-tenant control center metrics backed by PostgreSQL.
          </p>
        </div>
        <Badge variant="dark">PLATFORM_SUPER_ADMIN</Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.label}>
              <CardContent className="p-4">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="text-xs font-medium">{item.label}</span>
                  <Icon className="h-4 w-4 text-indigo-600" />
                </div>
                <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                  {item.value}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Tenant Distribution</CardTitle>
            <CardDescription>Customers and tickets per business tenant</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.tenantDistribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="slug" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="customers" name="Customers" fill="#4f46e5" radius={[4, 4, 0, 0]} />
                <Bar dataKey="tickets" name="Tickets" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Global Ticket Status Distribution</CardTitle>
            <CardDescription>Aggregated ticket lifecycle breakdown across all tenants</CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.ticketDistribution.byStatus}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" name="Tickets" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Platform &amp; Tenant Activities</CardTitle>
          <CardDescription>Latest audited actions recorded in audit_logs</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Action</TableHead>
                <TableHead>Summary</TableHead>
                <TableHead>Tenant</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Timestamp</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.recentActivity.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <Badge>{item.action}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-slate-700">{item.summary}</TableCell>
                  <TableCell className="text-xs">
                    {item.tenant ? item.tenant.name : <Badge variant="dark">PLATFORM</Badge>}
                  </TableCell>
                  <TableCell className="text-xs text-slate-600">
                    {item.actorUser?.email ?? 'system'}
                  </TableCell>
                  <TableCell className="text-xs text-slate-500">
                    {formatDateTime(item.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
