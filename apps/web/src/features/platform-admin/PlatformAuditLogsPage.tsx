import { useCallback, useEffect, useState } from 'react';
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

interface AuditRow {
  id: string;
  action: string;
  actorType: string;
  resourceType: string;
  resourceId: string | null;
  summary: string;
  requestId: string | null;
  createdAt: string;
  tenant: { name: string; slug: string } | null;
  actorUser: { email: string; firstName: string; lastName: string } | null;
}

export function PlatformAuditLogsPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 1,
  });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadLogs = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: '20',
    });
    if (search.trim()) params.set('search', search.trim());

    apiFetch<AuditRow[], { pagination: PaginationMeta }>(
      `/platform/audit-logs?${params.toString()}`,
    )
      .then((res) => {
        if (active) {
          setLogs(res.data);
          setPagination(res.meta.pagination);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load audit logs.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, search, reloadNonce]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Audit Logs</h1>
          <p className="text-xs text-slate-500">
            Immutable security and operational audit trail across tenants and platform controls.
          </p>
        </div>
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Filter by action, resource, or summary..."
            className="pl-9"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading audit trail..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadLogs()} />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Action</TableHead>
                  <TableHead>Summary</TableHead>
                  <TableHead>Scope / Tenant</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Timestamp</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <Badge>{row.action}</Badge>
                    </TableCell>
                    <TableCell className="text-xs text-slate-700">{row.summary}</TableCell>
                    <TableCell className="text-xs">
                      {row.tenant ? row.tenant.name : <Badge variant="dark">PLATFORM</Badge>}
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">
                      {row.actorUser?.email ?? row.actorType}
                    </TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {formatDateTime(row.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
              <span>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} entries)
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
  );
}
