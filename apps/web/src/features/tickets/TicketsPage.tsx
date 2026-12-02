import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import {
  PERMISSIONS,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type PaginationMeta,
} from '@opspulse/shared-types';
import { createTicketSchema } from '@opspulse/validation';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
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
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/AuthContext';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatRelativeDate } from '@/lib/utils';
import type { CustomerRecord } from '../customers/CustomersPage';

export interface TicketRecord {
  id: string;
  ticketNumber: string;
  customerId: string;
  customer: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    company: string | null;
  };
  subject: string;
  description: string;
  status: string;
  priority: string;
  category: string;
  teamId: string | null;
  team: { id: string; name: string } | null;
  assigneeUserId: string | null;
  assignee: { id: string; firstName: string; lastName: string; email: string } | null;
  dueAt: string | null;
  resolvedAt: string | null;
  commentCount: number;
  createdAt: string;
}

export function TicketsPage() {
  const { user, hasPermission } = useAuth();
  const canCreate = hasPermission(PERMISSIONS.TICKETS_CREATE);
  const isStaff = hasPermission(PERMISSIONS.TICKETS_UPDATE);

  const [tickets, setTickets] = useState<TicketRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 1,
  });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formState, setFormState] = useState({
    customerId: user?.activeTenant?.customerProfileId ?? '',
    subject: '',
    description: '',
    priority: 'MEDIUM',
    category: 'General Support',
  });

  const loadTickets = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: '10',
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
    if (search.trim()) params.set('search', search.trim());
    if (statusFilter) params.set('status', statusFilter);
    if (priorityFilter) params.set('priority', priorityFilter);

    apiFetch<TicketRecord[], { pagination: PaginationMeta }>(
      `/tickets?${params.toString()}`,
    )
      .then((res) => {
        if (active) {
          setTickets(res.data);
          setPagination(res.meta.pagination);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load tickets.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, search, statusFilter, priorityFilter, reloadNonce]);

  useEffect(() => {
    if (!createOpen || !isStaff || customers.length > 0) return;
    apiFetch<CustomerRecord[]>('/customers?page=1&pageSize=50')
      .then((res) => {
        setCustomers(res.data);
        if (res.data[0] && !formState.customerId) {
          setFormState((prev) => ({ ...prev, customerId: res.data[0]!.id }));
        }
      })
      .catch(() => {
        // Handled when submitting if customer list unavailable
      });
  }, [createOpen, isStaff, customers.length, formState.customerId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const payload = {
      ...(isStaff ? { customerId: formState.customerId } : {}),
      subject: formState.subject,
      description: formState.description,
      priority: formState.priority,
      category: formState.category,
    };

    const parsed = createTicketSchema.safeParse(payload);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Please check ticket details.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/tickets', {
        method: 'POST',
        headers: {
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(parsed.data),
      });
      toast.success('Ticket created.');
      setCreateOpen(false);
      setFormState((prev) => ({
        ...prev,
        subject: '',
        description: '',
        priority: 'MEDIUM',
        category: 'General Support',
      }));
      setPage(1);
      await loadTickets();
    } catch (err) {
      setFormError(err instanceof ApiClientError ? err.message : 'Failed to create ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Support Tickets</h1>
          <p className="text-xs text-slate-500">
            Track requests, SLA deadlines, assignments, and resolution history.
          </p>
        </div>
        {canCreate && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            New Ticket
          </Button>
        )}
      </div>

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search ticket number, subject, or customer..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Select
            aria-label="Filter by ticket status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {TICKET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by ticket priority"
            value={priorityFilter}
            onChange={(e) => {
              setPriorityFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All priorities</option>
            {TICKET_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </CardContent>
      </Card>

      {loading ? (
        <LoadingState label="Loading support tickets..." />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadTickets()} />
      ) : tickets.length === 0 ? (
        <EmptyState
          title="No tickets found"
          description="No tickets match your current filter selection."
          action={
            canCreate ? (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                Create Ticket
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ticket</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Assignee</TableHead>
                <TableHead>SLA Due</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tickets.map((ticket) => (
                <TableRow key={ticket.id}>
                  <TableCell className="max-w-xs">
                    <Link
                      to={`/tickets/${ticket.id}`}
                      className="font-semibold text-indigo-600 hover:underline"
                    >
                      {ticket.ticketNumber}
                    </Link>
                    <p className="truncate text-xs font-medium text-slate-800">
                      {ticket.subject}
                    </p>
                  </TableCell>
                  <TableCell>
                    <p className="text-xs font-medium text-slate-800">
                      {ticket.customer.firstName} {ticket.customer.lastName}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {ticket.customer.company ?? ticket.customer.email}
                    </p>
                  </TableCell>
                  <TableCell>
                    <TicketPriorityBadge priority={ticket.priority} />
                  </TableCell>
                  <TableCell>
                    <TicketStatusBadge status={ticket.status} />
                  </TableCell>
                  <TableCell className="text-xs">
                    {ticket.assignee ? (
                      <span>
                        {ticket.assignee.firstName} {ticket.assignee.lastName}
                      </span>
                    ) : (
                      <span className="text-slate-400">Unassigned</span>
                    )}
                    {ticket.team && (
                      <p className="text-[11px] text-slate-500">{ticket.team.name}</p>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-slate-600">
                    {formatRelativeDate(ticket.dueAt)}
                  </TableCell>
                  <TableCell className="text-xs text-slate-500">
                    {formatRelativeDate(ticket.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} tickets)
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
        </Card>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Support Ticket</DialogTitle>
            <DialogDescription>
              Submit a new support ticket. An SLA due target and audit trail are created transactionally.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3">
            {formError && (
              <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {formError}
              </div>
            )}

            {isStaff && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Customer</label>
                <Select
                  value={formState.customerId}
                  onChange={(e) => setFormState({ ...formState, customerId: e.target.value })}
                  required
                >
                  <option value="">Select customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.firstName} {c.lastName} ({c.email})
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Subject</label>
              <Input
                value={formState.subject}
                onChange={(e) => setFormState({ ...formState, subject: e.target.value })}
                placeholder="Concise summary of the issue"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Priority</label>
                <Select
                  value={formState.priority}
                  onChange={(e) => setFormState({ ...formState, priority: e.target.value })}
                >
                  {TICKET_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Category</label>
                <Input
                  value={formState.category}
                  onChange={(e) => setFormState({ ...formState, category: e.target.value })}
                  required
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Description</label>
              <Textarea
                value={formState.description}
                onChange={(e) => setFormState({ ...formState, description: e.target.value })}
                placeholder="Provide reproduction steps, impact, and account context..."
                required
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Submitting...' : 'Create Ticket'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
