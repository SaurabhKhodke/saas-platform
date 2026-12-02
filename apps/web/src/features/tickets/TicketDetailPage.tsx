import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Lock, MessageSquarePlus, RotateCcw } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PERMISSIONS } from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Select } from '@/components/ui/select';
import {
  ErrorState,
  LoadingState,
  TicketPriorityBadge,
  TicketStatusBadge,
} from '@/components/ui/state-views';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/features/auth/AuthContext';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';
import type { TicketRecord } from './TicketsPage';

interface TicketDetailResponse extends TicketRecord {
  slaPolicy: {
    id: string;
    name: string;
    firstResponseTargetMinutes: number;
    resolutionTargetMinutes: number;
    businessHoursOnly: boolean;
  } | null;
  comments: Array<{
    id: string;
    isInternal: boolean;
    body: string;
    createdAt: string;
    authorUser: {
      id: string;
      firstName: string;
      lastName: string;
      email: string;
    };
  }>;
  events: Array<{
    id: string;
    eventType: string;
    occurredAt: string;
    actorUser: {
      id: string;
      firstName: string;
      lastName: string;
    } | null;
  }>;
}

interface TenantTeam {
  id: string;
  name: string;
}

interface TenantUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  roles: string[];
}

export function TicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = useAuth();
  const canAssign = hasPermission(PERMISSIONS.TICKETS_ASSIGN);
  const canUpdate = hasPermission(PERMISSIONS.TICKETS_UPDATE);
  const canResolve = hasPermission(PERMISSIONS.TICKETS_RESOLVE);
  const canInternalNote = hasPermission(PERMISSIONS.TICKETS_COMMENT_INTERNAL);

  const [ticket, setTicket] = useState<TicketDetailResponse | null>(null);
  const [teams, setTeams] = useState<TenantTeam[]>([]);
  const [agents, setAgents] = useState<TenantUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [selectedAssigneeId, setSelectedAssigneeId] = useState('');
  const [commentBody, setCommentBody] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [resolutionNote, setResolutionNote] = useState('');
  const [busy, setBusy] = useState(false);

  const loadTicket = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!id) return;
    let active = true;
    apiFetch<TicketDetailResponse>(`/tickets/${id}`)
      .then((res) => {
        if (!active) return;
        setTicket(res.data);
        setSelectedTeamId(res.data.teamId ?? '');
        setSelectedAssigneeId(res.data.assigneeUserId ?? '');
        setError(null);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load ticket.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, reloadNonce]);

  useEffect(() => {
    if (!canAssign) return;
    Promise.all([
      apiFetch<TenantTeam[]>('/teams'),
      apiFetch<TenantUser[]>('/users'),
    ])
      .then(([teamsRes, usersRes]) => {
        setTeams(teamsRes.data);
        setAgents(
          usersRes.data.filter((u) => !u.roles.includes('CUSTOMER') || u.roles.length > 1),
        );
      })
      .catch(() => {
        // Ignore non-critical dropdown loading failures
      });
  }, [canAssign]);

  const handleAssign = async () => {
    if (!id) return;
    setBusy(true);
    try {
      await apiFetch(`/tickets/${id}/assign`, {
        method: 'POST',
        body: JSON.stringify({
          teamId: selectedTeamId || null,
          assigneeUserId: selectedAssigneeId || null,
        }),
      });
      toast.success('Ticket assignment updated.');
      await loadTicket();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Assignment failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (status: string) => {
    if (!id) return;
    setBusy(true);
    try {
      await apiFetch(`/tickets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      toast.success(`Ticket marked ${status}.`);
      await loadTicket();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Status update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResolve = async () => {
    if (!id) return;
    setBusy(true);
    try {
      await apiFetch(`/tickets/${id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          ...(resolutionNote.trim() ? { resolutionNote: resolutionNote.trim() } : {}),
        }),
      });
      toast.success('Ticket resolved.');
      setResolveOpen(false);
      setResolutionNote('');
      await loadTicket();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to resolve ticket.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !commentBody.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/tickets/${id}/comments`, {
        method: 'POST',
        body: JSON.stringify({
          body: commentBody.trim(),
          isInternal: canInternalNote ? isInternal : false,
        }),
      });
      toast.success(isInternal ? 'Internal note added.' : 'Reply posted.');
      setCommentBody('');
      setIsInternal(false);
      await loadTicket();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to post comment.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingState label="Loading ticket conversation..." />;
  if (error || !ticket) {
    return <ErrorState message={error ?? 'Ticket not found.'} onRetry={() => void loadTicket()} />;
  }

  const isResolved = ticket.status === 'RESOLVED' || ticket.status === 'CLOSED';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/tickets">
                <ArrowLeft className="h-3.5 w-3.5" />
                Tickets
              </Link>
            </Button>
            <span className="text-sm font-bold text-indigo-600">{ticket.ticketNumber}</span>
            <TicketPriorityBadge priority={ticket.priority} />
            <TicketStatusBadge status={ticket.status} />
          </div>
          <h1 className="text-xl font-bold text-slate-900">{ticket.subject}</h1>
          <p className="text-xs text-slate-500">
            Category: {ticket.category} • Created {formatDateTime(ticket.createdAt)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUpdate && ticket.status === 'OPEN' && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleStatusChange('IN_PROGRESS')}
            >
              Start Work
            </Button>
          )}
          {canResolve && !isResolved && (
            <Button size="sm" disabled={busy} onClick={() => setResolveOpen(true)}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Resolve Ticket
            </Button>
          )}
          {canResolve && isResolved && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleStatusChange('OPEN')}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reopen
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          <Card>
            <CardHeader>
              <CardTitle>Issue Description</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
                {ticket.description}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Conversation &amp; Notes ({ticket.comments.length})</CardTitle>
              <CardDescription>
                Public replies are visible to the customer; internal notes are restricted to support staff.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {ticket.comments.map((comment) => (
                <div
                  key={comment.id}
                  className={
                    comment.isInternal
                      ? 'rounded-md border border-amber-200 bg-amber-50/60 p-3.5'
                      : 'rounded-md border border-slate-200 bg-white p-3.5'
                  }
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {comment.authorUser.firstName} {comment.authorUser.lastName}
                      </span>
                      {comment.isInternal && (
                        <Badge variant="warning">
                          <Lock className="mr-1 h-3 w-3" />
                          Internal Note
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-400">
                      {formatDateTime(comment.createdAt)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-slate-700">{comment.body}</p>
                </div>
              ))}

              <form
                onSubmit={(e) => void handleAddComment(e)}
                className="space-y-3 border-t border-slate-100 pt-4"
              >
                <Textarea
                  placeholder="Write a reply or update..."
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  required
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {canInternalNote ? (
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isInternal}
                        onChange={(e) => setIsInternal(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      Post as internal note (hidden from customer)
                    </label>
                  ) : (
                    <span />
                  )}
                  <Button type="submit" size="sm" disabled={busy || !commentBody.trim()}>
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    {isInternal ? 'Add Internal Note' : 'Post Reply'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-4">
          <Card>
            <CardHeader>
              <CardTitle>Requester &amp; SLA</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div>
                <p className="font-semibold text-slate-500 uppercase">Customer</p>
                <Link
                  to={`/customers/${ticket.customer.id}`}
                  className="mt-0.5 block text-sm font-semibold text-indigo-600 hover:underline"
                >
                  {ticket.customer.firstName} {ticket.customer.lastName}
                </Link>
                <p className="text-slate-500">{ticket.customer.email}</p>
              </div>
              <div className="border-t border-slate-100 pt-3">
                <p className="font-semibold text-slate-500 uppercase">SLA Policy</p>
                <p className="mt-0.5 font-medium text-slate-800">
                  {ticket.slaPolicy?.name ?? 'Standard SLA'}
                </p>
                <p className="text-slate-500">
                  Due: {formatDateTime(ticket.dueAt)} (
                  {ticket.slaPolicy?.businessHoursOnly ? 'Business Hours' : '24/7 Calendar'})
                </p>
              </div>
              {ticket.resolvedAt && (
                <div className="border-t border-slate-100 pt-3">
                  <p className="font-semibold text-slate-500 uppercase">Resolved At</p>
                  <p className="mt-0.5 font-medium text-emerald-700">
                    {formatDateTime(ticket.resolvedAt)}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Assignment</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {canAssign ? (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Team</label>
                    <Select
                      value={selectedTeamId}
                      onChange={(e) => setSelectedTeamId(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Assignee
                    </label>
                    <Select
                      value={selectedAssigneeId}
                      onChange={(e) => setSelectedAssigneeId(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.firstName} {a.lastName} ({a.roles[0]})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    disabled={busy}
                    onClick={() => void handleAssign()}
                  >
                    Update Assignment
                  </Button>
                </>
              ) : (
                <div className="space-y-1 text-xs">
                  <p className="text-slate-500">
                    Team: <span className="font-medium text-slate-800">{ticket.team?.name ?? 'Unassigned'}</span>
                  </p>
                  <p className="text-slate-500">
                    Agent:{' '}
                    <span className="font-medium text-slate-800">
                      {ticket.assignee
                        ? `${ticket.assignee.firstName} ${ticket.assignee.lastName}`
                        : 'Unassigned'}
                    </span>
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Event Timeline</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {ticket.events.map((evt) => (
                <div key={evt.id} className="border-l-2 border-slate-200 pl-3 text-xs">
                  <p className="font-semibold text-slate-800">{evt.eventType}</p>
                  <p className="text-[11px] text-slate-500">
                    {formatDateTime(evt.occurredAt)}
                    {evt.actorUser ? ` • ${evt.actorUser.firstName} ${evt.actorUser.lastName}` : ''}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={resolveOpen}
        onOpenChange={setResolveOpen}
        title="Resolve this ticket?"
        description="This transitions the ticket status to RESOLVED and records a resolution timestamp and audit event."
        confirmLabel="Resolve Ticket"
        isSubmitting={busy}
        onConfirm={handleResolve}
      />
    </div>
  );
}
