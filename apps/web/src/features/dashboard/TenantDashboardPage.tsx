import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Ticket as TicketIcon,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  TicketPriorityBadge,
  TicketStatusBadge,
} from '@/components/ui/state-views';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/utils';

interface DashboardResponse {
  kpis: {
    totalCustomers: number;
    totalTickets: number;
    openTickets: number;
    resolvedTickets: number;
    highPriorityTickets: number;
  };
  ticketsByStatus: Array<{ status: string; count: number }>;
  ticketsByPriority: Array<{ priority: string; count: number }>;
  teamWorkload: Array<{
    teamId: string;
    teamName: string;
    memberCount: number;
    openTickets: number;
    resolvedTickets: number;
    highPriorityOpen: number;
    totalTickets: number;
  }>;
  recentActivity: Array<{
    id: string;
    eventType: string;
    occurredAt: string;
    ticket: {
      id: string;
      ticketNumber: string;
      subject: string;
      status: string;
      priority: string;
    };
    actor: {
      id: string;
      firstName: string;
      lastName: string;
      email: string;
    } | null;
  }>;
}

export function TenantDashboardPage() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadDashboard = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<DashboardResponse>('/analytics/dashboard')
      .then((res) => {
        if (active) {
          setData(res.data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiClientError ? err.message : 'Failed to load dashboard metrics.',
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

  if (loading) {
    return <LoadingState label="Loading tenant operational metrics..." />;
  }

  if (error || !data) {
    return <ErrorState message={error ?? 'No dashboard data available.'} onRetry={() => void loadDashboard()} />;
  }

  const kpiCards = [
    {
      label: 'Total Customers',
      value: data.kpis.totalCustomers,
      icon: Users,
      tone: 'text-indigo-600 bg-indigo-50',
    },
    {
      label: 'Total Tickets',
      value: data.kpis.totalTickets,
      icon: TicketIcon,
      tone: 'text-slate-700 bg-slate-100',
    },
    {
      label: 'Open Backlog',
      value: data.kpis.openTickets,
      icon: Clock,
      tone: 'text-sky-700 bg-sky-50',
    },
    {
      label: 'Resolved & Closed',
      value: data.kpis.resolvedTickets,
      icon: CheckCircle2,
      tone: 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'High / Urgent Open',
      value: data.kpis.highPriorityTickets,
      icon: AlertTriangle,
      tone: 'text-amber-700 bg-amber-50',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Operational Overview
          </h1>
          <p className="text-xs text-slate-500">
            Live tenant metrics queried from PostgreSQL.
          </p>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {kpiCards.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.label}>
              <CardContent className="flex items-center justify-between p-4">
                <div>
                  <p className="text-xs font-medium text-slate-500">{item.label}</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                    {item.value}
                  </p>
                </div>
                <div className={`rounded-lg p-2.5 ${item.tone}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Tickets by Status</CardTitle>
            <CardDescription>Distribution across current lifecycle states</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.ticketsByStatus}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#4f46e5" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Tickets by Priority</CardTitle>
            <CardDescription>Volume segmented by SLA priority tier</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.ticketsByPriority}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="priority" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {/* Team Workload & Recent Activity */}
      <div className="grid gap-6 lg:grid-cols-12">
        {data.teamWorkload.length > 0 && (
          <Card className="lg:col-span-6">
            <CardHeader>
              <CardTitle>Team Workload</CardTitle>
              <CardDescription>Active ticket allocation across tenant support teams</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Team</TableHead>
                    <TableHead className="text-right">Members</TableHead>
                    <TableHead className="text-right">Open</TableHead>
                    <TableHead className="text-right">High/Urgent</TableHead>
                    <TableHead className="text-right">Resolved</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.teamWorkload.map((team) => (
                    <TableRow key={team.teamId}>
                      <TableCell className="font-medium text-slate-900">
                        {team.teamName}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{team.memberCount}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-indigo-700">
                        {team.openTickets}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-amber-700">
                        {team.highPriorityOpen}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700">
                        {team.resolvedTickets}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        <Card className={data.teamWorkload.length > 0 ? 'lg:col-span-6' : 'lg:col-span-12'}>
          <CardHeader>
            <CardTitle>Recent Ticket Activity</CardTitle>
            <CardDescription>Latest state transitions and comments</CardDescription>
          </CardHeader>
          <CardContent>
            {data.recentActivity.length === 0 ? (
              <EmptyState
                title="No recent activity"
                description="Ticket updates and comments will appear here once recorded."
              />
            ) : (
              <div className="divide-y divide-slate-100">
                {data.recentActivity.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/tickets/${item.ticket.id}`}
                          className="text-xs font-semibold text-indigo-600 hover:underline"
                        >
                          {item.ticket.ticketNumber}
                        </Link>
                        <TicketStatusBadge status={item.ticket.status} />
                        <TicketPriorityBadge priority={item.ticket.priority} />
                      </div>
                      <p className="mt-0.5 truncate text-xs font-medium text-slate-800">
                        {item.ticket.subject}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Event: <span className="font-medium">{item.eventType}</span>
                        {item.actor
                          ? ` • ${item.actor.firstName} ${item.actor.lastName}`
                          : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {formatRelativeDate(item.occurredAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
