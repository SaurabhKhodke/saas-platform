import { useCallback, useEffect, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { PaginationMeta } from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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

interface PlatformTenantRow {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  plan: string;
  status: string;
  createdAt: string;
  _count: {
    memberships: number;
    customers: number;
    tickets: number;
    teams: number;
  };
}

interface PlatformUserRow {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  status: string;
  lastLoginAt: string | null;
  platformRole: { code: string; name: string } | null;
  memberships: Array<{
    id: string;
    status: string;
    tenant: { id: string; name: string; slug: string };
    membershipRoles: Array<{ role: { code: string; name: string } }>;
  }>;
}

export function PlatformTenantsUsersPage() {
  const [activeTab, setActiveTab] = useState<'tenants' | 'users'>('tenants');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [tenants, setTenants] = useState<PlatformTenantRow[]>([]);
  const [users, setUsers] = useState<PlatformUserRow[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 15,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadData = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: '15',
    });
    if (search.trim()) params.set('search', search.trim());

    if (activeTab === 'tenants') {
      apiFetch<PlatformTenantRow[], { pagination: PaginationMeta }>(
        `/platform/tenants?${params.toString()}`,
      )
        .then((res) => {
          if (active) {
            setTenants(res.data);
            setPagination(res.meta.pagination);
            setError(null);
          }
        })
        .catch((err) => {
          if (active) {
            setError(err instanceof ApiClientError ? err.message : 'Failed to load directory.');
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      apiFetch<PlatformUserRow[], { pagination: PaginationMeta }>(
        `/platform/users?${params.toString()}`,
      )
        .then((res) => {
          if (active) {
            setUsers(res.data);
            setPagination(res.meta.pagination);
            setError(null);
          }
        })
        .catch((err) => {
          if (active) {
            setError(err instanceof ApiClientError ? err.message : 'Failed to load directory.');
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }

    return () => {
      active = false;
    };
  }, [activeTab, page, search, reloadNonce]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Tenants &amp; Users</h1>
        <p className="text-xs text-slate-500">
          Platform-wide tenant directory and user role assignments.
        </p>
      </div>

      <Tabs.Root
        value={activeTab}
        onValueChange={(val) => {
          setActiveTab(val as 'tenants' | 'users');
          setPage(1);
          setSearch('');
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs.List className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
            <Tabs.Trigger
              value="tenants"
              className="rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 data-[state=active]:bg-slate-900 data-[state=active]:text-white cursor-pointer"
            >
              Tenants
            </Tabs.Trigger>
            <Tabs.Trigger
              value="users"
              className="rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 data-[state=active]:bg-slate-900 data-[state=active]:text-white cursor-pointer"
            >
              Users
            </Tabs.Trigger>
          </Tabs.List>

          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <Input
              placeholder={`Search ${activeTab}...`}
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        <div className="mt-4">
          {loading ? (
            <LoadingState label={`Loading ${activeTab}...`} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => void loadData()} />
          ) : (
            <Card>
              <CardContent className="p-0">
                {activeTab === 'tenants' ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Tenant</TableHead>
                        <TableHead>Domain</TableHead>
                        <TableHead>Plan</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Users</TableHead>
                        <TableHead className="text-right">Customers</TableHead>
                        <TableHead className="text-right">Tickets</TableHead>
                        <TableHead>Created</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {tenants.map((t) => (
                        <TableRow key={t.id}>
                          <TableCell>
                            <p className="font-semibold text-slate-900">{t.name}</p>
                            <p className="text-xs text-slate-500">{t.slug}</p>
                          </TableCell>
                          <TableCell className="text-xs">{t.domain ?? '—'}</TableCell>
                          <TableCell>
                            <Badge variant="primary">{t.plan}</Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant={t.status === 'ACTIVE' ? 'success' : 'warning'}>
                              {t.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {t._count.memberships}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {t._count.customers}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {t._count.tickets}
                          </TableCell>
                          <TableCell className="text-xs text-slate-500">
                            {formatDateTime(t.createdAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>User</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Scope / Roles</TableHead>
                        <TableHead>Tenant Memberships</TableHead>
                        <TableHead>Last Login</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {users.map((u) => (
                        <TableRow key={u.id}>
                          <TableCell>
                            <p className="font-semibold text-slate-900">
                              {u.firstName} {u.lastName}
                            </p>
                            <p className="text-xs text-slate-500">{u.email}</p>
                          </TableCell>
                          <TableCell>
                            <Badge variant={u.status === 'ACTIVE' ? 'success' : 'danger'}>
                              {u.status}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {u.platformRole ? (
                              <Badge variant="dark">{u.platformRole.code}</Badge>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {u.memberships.flatMap((m) =>
                                  m.membershipRoles.map((mr) => (
                                    <Badge key={`${m.id}-${mr.role.code}`}>
                                      {mr.role.code}
                                    </Badge>
                                  )),
                                )}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            {u.platformRole
                              ? 'Platform-wide (No tenant membership)'
                              : u.memberships.map((m) => m.tenant.name).join(', ') || '—'}
                          </TableCell>
                          <TableCell className="text-xs text-slate-500">
                            {formatDateTime(u.lastLoginAt)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}

                <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                  <span>
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} records)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pagination.page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pagination.page >= pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </Tabs.Root>
    </div>
  );
}
