import { useCallback, useEffect, useState } from 'react';
import { Database, Layers, Radio, RefreshCw, RotateCcw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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

export interface QueueExplorerResponse {
  bullmq: Array<{
    name: string;
    status: 'available' | 'unavailable';
    isPaused: boolean;
    counts: {
      waiting: number;
      active: number;
      delayed: number;
      completed: number;
      failed: number;
    };
    recentJobs: Array<{
      id: string;
      name: string;
      attemptsMade: number;
      delay: number;
      timestamp: number;
      failedReason: string | null;
    }>;
  }>;
  rabbitmq: {
    status: 'available' | 'unavailable';
    queues: Array<{
      name: string;
      isDlq: boolean;
      messagesReady: number;
      messagesUnacknowledged: number;
      messagesTotal: number;
      consumers: number;
      state: string;
    }>;
  };
  kafka: {
    status: 'available' | 'unavailable';
    consumerGroup: string;
    topics: Array<{
      name: string;
      partitions: number;
      totalMessages: number;
      committedMessages: number;
      consumerLag: number;
    }>;
  };
  outbox: {
    counts: {
      pending: number;
      published: number;
      failed: number;
    };
    recentEvents: Array<{
      id: string;
      eventType: string;
      aggregateType: string;
      status: string;
      destinationStates: { rabbitmq?: string; kafka?: string };
      retryCount: number;
      lastError: string | null;
      occurredAt: string;
      publishedAt: string | null;
    }>;
    projections: Array<{
      id: string;
      aggregateType: string;
      eventType: string;
      eventCount: number;
      lastOccurredAt: string | null;
      tenant: { name: string; slug: string };
    }>;
  };
}

export function PlatformQueuesPage() {
  const [data, setData] = useState<QueueExplorerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [replayConfirmOpen, setReplayConfirmOpen] = useState(false);
  const [replaying, setReplaying] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<QueueExplorerResponse>('/platform/queues')
      .then((res) => {
        if (active) {
          setData(res.data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiClientError ? err.message : 'Failed to load queue explorer.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  const handleKafkaReplay = async () => {
    setReplaying(true);
    try {
      const res = await apiFetch<{ replayedEvents: number; projectionRows: number }>(
        '/platform/queues/kafka/replay',
        { method: 'POST' },
      );
      toast.success(
        `Replayed ${res.data.replayedEvents} Kafka event(s) into ${res.data.projectionRows} projection row(s).`,
      );
      setReplayConfirmOpen(false);
      reload();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Kafka replay failed.');
    } finally {
      setReplaying(false);
    }
  };

  if (loading) return <LoadingState label="Inspecting BullMQ, RabbitMQ, Kafka, and Outbox state..." />;
  if (error || !data) {
    return <ErrorState message={error ?? 'No queue metrics available.'} onRetry={reload} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Queue &amp; Stream Explorer</h1>
          <p className="text-xs text-slate-500">
            Live inspection of Transactional Outbox, BullMQ queues, RabbitMQ exchanges/DLQs, and Kafka consumer lag.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={reload}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh all
        </Button>
      </div>

      {/* Transactional Outbox */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Send className="h-4 w-4 text-indigo-600" />
                PostgreSQL Transactional Outbox
              </CardTitle>
              <CardDescription>
                Per-destination relay tracking to RabbitMQ &amp; Kafka
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="warning">Pending: {data.outbox.counts.pending}</Badge>
              <Badge variant="success">Published: {data.outbox.counts.published}</Badge>
              <Badge variant={data.outbox.counts.failed > 0 ? 'danger' : 'default'}>
                Failed: {data.outbox.counts.failed}
              </Badge>
            </div>
          </div>
        </CardHeader>
        {data.outbox.recentEvents.length > 0 && (
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Event Type</TableHead>
                  <TableHead>Overall Status</TableHead>
                  <TableHead>RabbitMQ</TableHead>
                  <TableHead>Kafka</TableHead>
                  <TableHead>Retries</TableHead>
                  <TableHead>Occurred</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.outbox.recentEvents.slice(0, 8).map((ev) => (
                  <TableRow key={ev.id}>
                    <TableCell className="text-xs font-semibold">{ev.eventType}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          ev.status === 'PUBLISHED'
                            ? 'success'
                            : ev.status === 'FAILED'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {ev.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={ev.destinationStates?.rabbitmq === 'published' ? 'success' : 'default'}>
                        {ev.destinationStates?.rabbitmq ?? 'pending'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={ev.destinationStates?.kafka === 'published' ? 'success' : 'default'}>
                        {ev.destinationStates?.kafka ?? 'pending'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs tabular-nums">{ev.retryCount}</TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {formatDateTime(ev.occurredAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        )}
      </Card>

      {/* BullMQ */}
      <div className="grid gap-6 lg:grid-cols-2">
        {data.bullmq.map((q) => (
          <Card key={q.name}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-indigo-600" />
                  BullMQ: {q.name}
                </CardTitle>
                <Badge variant={q.status === 'available' ? 'success' : 'danger'}>
                  {q.status === 'available' ? (q.isPaused ? 'PAUSED' : 'ACTIVE') : 'UNAVAILABLE'}
                </Badge>
              </div>
              <CardDescription>Redis-backed delayed &amp; retriable job queue</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-5 gap-2 text-center">
              {Object.entries(q.counts).map(([state, count]) => (
                <div key={state} className="rounded-md border border-slate-200 p-2">
                  <p className="text-[10px] font-semibold uppercase text-slate-500">{state}</p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900">
                    {count}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* RabbitMQ */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>RabbitMQ Operational Queues &amp; Dead-Letter Queues</CardTitle>
              <CardDescription>
                Exchanges: opspulse.domain.events (topic), opspulse.commands (direct), opspulse.dlx
              </CardDescription>
            </div>
            <Badge variant={data.rabbitmq.status === 'available' ? 'success' : 'warning'}>
              {data.rabbitmq.status === 'available' ? 'CONNECTED' : 'BROKER UNREACHABLE'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {data.rabbitmq.status === 'available' ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Queue</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Ready</TableHead>
                  <TableHead className="text-right">Unacked</TableHead>
                  <TableHead className="text-right">Consumers</TableHead>
                  <TableHead>State</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rabbitmq.queues.map((q) => (
                  <TableRow key={q.name}>
                    <TableCell className="text-xs font-semibold text-slate-900">{q.name}</TableCell>
                    <TableCell>
                      <Badge variant={q.isDlq ? 'danger' : 'primary'}>
                        {q.isDlq ? 'DLQ' : 'Operational'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{q.messagesReady}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {q.messagesUnacknowledged}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{q.consumers}</TableCell>
                    <TableCell className="text-xs text-slate-500">{q.state}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="px-5 pb-5 text-xs text-slate-500">
              RabbitMQ broker is not active. Start the messaging profile with{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5">docker compose --profile messaging up -d</code>.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Kafka & Disposable Projection */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-indigo-600" />
                Apache Kafka Topics &amp; Consumer Group Lag
              </CardTitle>
              <CardDescription>
                Consumer Group: <code className="text-xs">{data.kafka.consumerGroup}</code>
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={data.kafka.status === 'available' ? 'success' : 'warning'}>
                {data.kafka.status === 'available' ? 'CONNECTED' : 'BROKER UNREACHABLE'}
              </Badge>
              {data.kafka.status === 'available' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReplayConfirmOpen(true)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Replay Disposable Projection
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {data.kafka.status === 'available' ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Topic</TableHead>
                  <TableHead className="text-right">Partitions</TableHead>
                  <TableHead className="text-right">Retained Messages</TableHead>
                  <TableHead className="text-right">Committed</TableHead>
                  <TableHead className="text-right">Consumer Lag</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.kafka.topics.map((t) => (
                  <TableRow key={t.name}>
                    <TableCell className="text-xs font-semibold text-slate-900">{t.name}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{t.partitions}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{t.totalMessages}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      {t.committedMessages}
                    </TableCell>
                    <TableCell className="text-right text-xs font-semibold tabular-nums">
                      {t.consumerLag}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-xs text-slate-500">
              Kafka KRaft broker is not active. Start the messaging profile to inspect topics and consumer lag.
            </p>
          )}

          <div className="border-t border-slate-100 pt-4">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Database className="h-3.5 w-3.5 text-indigo-600" />
              Kafka Disposable Read Model (analytics_event_projections)
            </p>
            {data.outbox.projections.length === 0 ? (
              <p className="text-xs text-slate-400">
                No domain events projected yet. Create or update a ticket while the Outbox Relay and Kafka Consumer are running.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tenant</TableHead>
                    <TableHead>Event Type</TableHead>
                    <TableHead className="text-right">Projected Count</TableHead>
                    <TableHead>Last Event</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.outbox.projections.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="text-xs">{p.tenant.name}</TableCell>
                      <TableCell>
                        <Badge>{p.eventType}</Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs font-bold tabular-nums">
                        {p.eventCount}
                      </TableCell>
                      <TableCell className="text-xs text-slate-500">
                        {formatDateTime(p.lastOccurredAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={replayConfirmOpen}
        onOpenChange={setReplayConfirmOpen}
        title="Replay Kafka retained events into disposable read model?"
        description="This clears analytics_event_projections and replays retained Kafka events from offset 0. Canonical tickets and customers tables remain completely untouched, and this action is recorded in audit_logs."
        confirmLabel="Run Kafka Replay"
        isSubmitting={replaying}
        onConfirm={handleKafkaReplay}
      />
    </div>
  );
}
