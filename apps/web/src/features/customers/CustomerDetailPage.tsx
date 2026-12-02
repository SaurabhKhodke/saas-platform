import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Archive, Building2, Mail, Pencil, Phone } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { CUSTOMER_STATUSES, PERMISSIONS } from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  CustomerStatusBadge,
  ErrorState,
  LoadingState,
  TicketPriorityBadge,
  TicketStatusBadge,
} from '@/components/ui/state-views';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/AuthContext';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';
import type { CustomerRecord } from './CustomersPage';

interface CustomerDetailResponse extends CustomerRecord {
  activities: Array<{
    id: string;
    activityType: string;
    description: string;
    occurredAt: string;
    actorUser: { firstName: string; lastName: string; email: string } | null;
  }>;
  recentTickets: Array<{
    id: string;
    ticketNumber: string;
    subject: string;
    status: string;
    priority: string;
    createdAt: string;
  }>;
}

export function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canUpdate = hasPermission(PERMISSIONS.CUSTOMERS_UPDATE);
  const canArchive = hasPermission(PERMISSIONS.CUSTOMERS_ARCHIVE);

  const [customer, setCustomer] = useState<CustomerDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editForm, setEditForm] = useState({
    firstName: '',
    lastName: '',
    company: '',
    phone: '',
    status: 'ACTIVE',
    notes: '',
  });

  const loadCustomer = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!id) return;
    let active = true;
    apiFetch<CustomerDetailResponse>(`/customers/${id}`)
      .then((res) => {
        if (!active) return;
        setCustomer(res.data);
        setEditForm({
          firstName: res.data.firstName,
          lastName: res.data.lastName,
          company: res.data.company ?? '',
          phone: res.data.phone ?? '',
          status: res.data.status,
          notes: res.data.notes ?? '',
        });
        setError(null);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load customer.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, reloadNonce]);

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setSubmitting(true);
    try {
      await apiFetch(`/customers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          firstName: editForm.firstName,
          lastName: editForm.lastName,
          company: editForm.company || null,
          phone: editForm.phone || null,
          status: editForm.status,
          notes: editForm.notes || null,
        }),
      });
      toast.success('Customer updated.');
      setEditOpen(false);
      await loadCustomer();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to update customer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchive = async () => {
    if (!id) return;
    setSubmitting(true);
    try {
      await apiFetch(`/customers/${id}`, { method: 'DELETE' });
      toast.success('Customer archived.');
      setArchiveOpen(false);
      navigate('/customers');
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to archive customer.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <LoadingState label="Loading customer profile..." />;
  if (error || !customer) {
    return <ErrorState message={error ?? 'Customer not found.'} onRetry={() => void loadCustomer()} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" asChild>
            <Link to={canUpdate ? '/customers' : '/tickets'}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </Link>
          </Button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">
                {customer.firstName} {customer.lastName}
              </h1>
              <CustomerStatusBadge status={customer.status} />
            </div>
            <p className="text-xs text-slate-500">
              Source: {customer.source} • Created {formatDateTime(customer.createdAt)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {canUpdate && (
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </Button>
          )}
          {canArchive && customer.status !== 'ARCHIVED' && (
            <Button variant="destructive" size="sm" onClick={() => setArchiveOpen(true)}>
              <Archive className="h-3.5 w-3.5" />
              Archive
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Profile Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center gap-2 text-slate-700">
              <Mail className="h-4 w-4 text-slate-400" />
              <span>{customer.email}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-700">
              <Phone className="h-4 w-4 text-slate-400" />
              <span>{customer.phone ?? 'No phone listed'}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-700">
              <Building2 className="h-4 w-4 text-slate-400" />
              <span>{customer.company ?? 'Individual account'}</span>
            </div>

            <div className="border-t border-slate-100 pt-3">
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Tags
              </p>
              <div className="flex flex-wrap gap-1.5">
                {customer.tags.length > 0 ? (
                  customer.tags.map((t) => <Badge key={t.id}>{t.name}</Badge>)
                ) : (
                  <span className="text-xs text-slate-400">No tags</span>
                )}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Notes
              </p>
              <p className="text-xs leading-relaxed text-slate-600">
                {customer.notes || 'No notes recorded.'}
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-7">
          <Card>
            <CardHeader>
              <CardTitle>Recent Tickets</CardTitle>
              <CardDescription>Support requests associated with this customer</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {customer.recentTickets.length === 0 ? (
                <p className="text-xs text-slate-500">No tickets opened yet.</p>
              ) : (
                customer.recentTickets.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2"
                  >
                    <div className="min-w-0 pr-3">
                      <Link
                        to={`/tickets/${t.id}`}
                        className="text-xs font-semibold text-indigo-600 hover:underline"
                      >
                        {t.ticketNumber}
                      </Link>
                      <p className="truncate text-xs text-slate-800">{t.subject}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <TicketPriorityBadge priority={t.priority} />
                      <TicketStatusBadge status={t.status} />
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Activity Timeline</CardTitle>
              <CardDescription>Audited CRM lifecycle events</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {customer.activities.map((act) => (
                  <div key={act.id} className="border-l-2 border-indigo-200 pl-3">
                    <p className="text-xs font-semibold text-slate-900">{act.activityType}</p>
                    <p className="text-xs text-slate-600">{act.description}</p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {formatDateTime(act.occurredAt)}
                      {act.actorUser
                        ? ` • ${act.actorUser.firstName} ${act.actorUser.lastName}`
                        : ''}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Customer Profile</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleEdit(e)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">First name</label>
                <Input
                  value={editForm.firstName}
                  onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Last name</label>
                <Input
                  value={editForm.lastName}
                  onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })}
                  required
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Company</label>
                <Input
                  value={editForm.company}
                  onChange={(e) => setEditForm({ ...editForm, company: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Phone</label>
                <Input
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Status</label>
              <Select
                value={editForm.status}
                onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
              >
                {CUSTOMER_STATUSES.filter((s) => s !== 'ARCHIVED').map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Notes</label>
              <Textarea
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Saving...' : 'Save changes'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title="Archive customer profile?"
        description="The customer record will be marked ARCHIVED and hidden from active CRM lists while preserving historical tickets and audit records."
        confirmLabel="Archive customer"
        variant="destructive"
        isSubmitting={submitting}
        onConfirm={handleArchive}
      />
    </div>
  );
}
