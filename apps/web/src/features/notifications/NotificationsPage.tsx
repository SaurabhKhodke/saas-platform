import { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Mail } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/state-views';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';

interface NotificationItem {
  id: string;
  channel: string;
  type: string;
  subject: string;
  content: string | null;
  status: string;
  retryCount: number;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  readAt: string | null;
  sentAt: string | null;
  createdAt: string;
  attempts: Array<{
    id: string;
    attemptNumber: number;
    provider: string;
    status: string;
  }>;
}

export function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<NotificationItem[], { unreadCount: number }>('/notifications')
      .then((res) => {
        if (active) {
          setItems(res.data);
          setUnreadCount(res.meta.unreadCount);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load notifications.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  const markAsRead = async (id: string) => {
    try {
      await apiFetch(`/notifications/${id}/read`, { method: 'POST' });
      toast.success('Notification marked as read.');
      reload();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to mark as read.');
    }
  };

  if (loading) return <LoadingState label="Loading notifications..." />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Notifications</h1>
          <p className="text-xs text-slate-500">
            In-app and email sink delivery records processed by BullMQ workers.
          </p>
        </div>
        <Badge variant={unreadCount > 0 ? 'primary' : 'default'}>
          {unreadCount} unread
        </Badge>
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="No notifications yet"
          description="Ticket assignments, replies, resolutions, and SLA alerts will appear here."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-indigo-600" />
              Notification Inbox
            </CardTitle>
            <CardDescription>Showing latest 30 operational notifications for your account</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-slate-100 p-0">
            {items.map((item) => (
              <div
                key={item.id}
                className={`flex flex-wrap items-start justify-between gap-3 px-5 py-4 ${
                  !item.readAt ? 'bg-indigo-50/30' : ''
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{item.subject}</span>
                    <Badge variant={item.status === 'SENT' ? 'success' : item.status === 'FAILED' ? 'danger' : 'warning'}>
                      {item.status}
                    </Badge>
                    <Badge>
                      <Mail className="mr-1 h-3 w-3" />
                      {item.channel}
                    </Badge>
                    {!item.readAt && <Badge variant="primary">Unread</Badge>}
                  </div>
                  {item.content && <p className="text-xs text-slate-600">{item.content}</p>}
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                    <span>Type: {item.type}</span>
                    <span>{formatDateTime(item.createdAt)}</span>
                    {item.relatedEntityType === 'ticket' && item.relatedEntityId && (
                      <Link
                        to={`/tickets/${item.relatedEntityId}`}
                        className="font-medium text-indigo-600 hover:underline"
                      >
                        View ticket
                      </Link>
                    )}
                  </div>
                </div>
                {!item.readAt && (
                  <Button variant="outline" size="sm" onClick={() => void markAsRead(item.id)}>
                    <Check className="h-3.5 w-3.5" />
                    Mark read
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
