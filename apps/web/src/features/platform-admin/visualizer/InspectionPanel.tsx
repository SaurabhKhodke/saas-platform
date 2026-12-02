import { useState } from 'react';
import {
  Activity,
  BookOpen,
  Box,
  Filter,
  GitBranch,
  Info,
  Mail,
} from 'lucide-react';
import type { VisualizerEvent, VisualizerTechnology } from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, formatDateTime } from '@/lib/utils';
import {
  getStatusVisualColor,
  TOPOLOGY_GRAPHS,
  type TopologyEdgeDef,
  type VisualizerTopologySnapshot,
} from './visualizer-topology';
import { explainVisualizerEvent } from './explanation-engine';

interface InspectionPanelProps {
  technology: VisualizerTechnology;
  snapshot: VisualizerTopologySnapshot | null;
  selectedEvent: VisualizerEvent | null;
  selectedNodeId: string | null;
  selectedEdge?: TopologyEdgeDef | null;
  allEvents: VisualizerEvent[];
  nodeTrafficCounts: Record<string, { incoming: number; outgoing: number }>;
  onSelectEvent: (event: VisualizerEvent) => void;
  onFilterByTraceId: (traceId: string | null) => void;
  activeTraceFilter: string | null;
  showTechnicalByDefault?: boolean;
}

export function InspectionPanel({
  technology,
  snapshot,
  selectedEvent,
  selectedNodeId,
  selectedEdge,
  allEvents,
  nodeTrafficCounts,
  onSelectEvent,
  onFilterByTraceId,
  activeTraceFilter,
  showTechnicalByDefault = false,
}: InspectionPanelProps) {
  const [explicitTab, setExplicitTab] = useState<'packet' | 'component' | 'limits' | null>(null);
  const [activeGlossaryTerm, setActiveGlossaryTerm] = useState<string | null>(null);
  const tab = explicitTab ?? ((selectedNodeId || selectedEdge) && !selectedEvent ? 'component' : 'packet');
  const setTab = (next: 'packet' | 'component' | 'limits') => setExplicitTab(next);

  const selectedNode =
    TOPOLOGY_GRAPHS[technology].nodes.find((n) => n.id === selectedNodeId) ??
    TOPOLOGY_GRAPHS[technology].nodes[0];

  const explanation = selectedEvent ? explainVisualizerEvent(selectedEvent) : null;

  const correlatedHops = selectedEvent
    ? allEvents.filter(
        (ev) =>
          (selectedEvent.traceId && ev.traceId === selectedEvent.traceId) ||
          (selectedEvent.operationId && ev.operationId === selectedEvent.operationId),
      )
    : [];

  return (
    <aside
      className="flex w-full flex-col rounded-lg border border-slate-200 bg-white lg:w-88 xl:w-96"
      data-testid="visualizer-inspector"
    >
      <div className="flex items-center border-b border-slate-200 px-2 pt-2">
        <button
          type="button"
          onClick={() => setTab('packet')}
          className={cn(
            'flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors',
            tab === 'packet'
              ? 'border-indigo-600 text-indigo-700'
              : 'border-transparent text-slate-500 hover:text-slate-800',
          )}
        >
          <Mail className="h-3.5 w-3.5" />
          Packet / Event
        </button>
        <button
          type="button"
          onClick={() => setTab('component')}
          className={cn(
            'flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors',
            tab === 'component'
              ? 'border-indigo-600 text-indigo-700'
              : 'border-transparent text-slate-500 hover:text-slate-800',
          )}
        >
          <Box className="h-3.5 w-3.5" />
          Component
        </button>
        <button
          type="button"
          onClick={() => setTab('limits')}
          className={cn(
            'flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors',
            tab === 'limits'
              ? 'border-indigo-600 text-indigo-700'
              : 'border-transparent text-slate-500 hover:text-slate-800',
          )}
        >
          <Info className="h-3.5 w-3.5" />
          Scope
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 text-xs">
        {tab === 'packet' && (
          <div className="space-y-3">
            {!selectedEvent ? (
              <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-slate-500">
                Click any moving packet token on the canvas or any row in the bottom timeline to inspect its headers, correlation chain, and metadata.
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-semibold text-slate-900">
                      {selectedEvent.eventType}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {formatDateTime(selectedEvent.timestamp)}
                    </p>
                  </div>
                  <Badge className={getStatusVisualColor(selectedEvent.status).badgeClass}>
                    {getStatusVisualColor(selectedEvent.status).label}
                  </Badge>
                </div>

                {explanation && (
                  <div
                    className="space-y-2 rounded-md border border-indigo-200 bg-indigo-50/60 p-2.5 text-[11px] text-slate-800"
                    data-testid="visualizer-step-explanation"
                  >
                    <p className="font-semibold text-indigo-950">{explanation.headline}</p>
                    <p className="text-slate-700">{explanation.whatHappened}</p>
                    <div className="space-y-1 border-t border-indigo-100 pt-1.5 text-[10.5px]">
                      <p>
                        <strong className="text-slate-700">Why it happened:</strong>{' '}
                        {explanation.whyItHappened}
                      </p>
                      <p>
                        <strong className="text-slate-700">Why this exists:</strong>{' '}
                        {explanation.whyComponentExists}
                      </p>
                      <p>
                        <strong className="text-slate-700">What happens next:</strong>{' '}
                        {explanation.whatHappensNext}
                      </p>
                      <p className="text-amber-900">
                        <strong>If this failed:</strong> {explanation.ifItFailed}
                      </p>
                    </div>
                    {explanation.glossaryTerms.length > 0 && (
                      <div className="border-t border-indigo-100 pt-1.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <BookOpen className="h-3 w-3 text-indigo-600" />
                          {explanation.glossaryTerms.map((g) => (
                            <button
                              key={g.term}
                              type="button"
                              onClick={() =>
                                setActiveGlossaryTerm((prev) => (prev === g.term ? null : g.term))
                              }
                              className={cn(
                                'rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                                activeGlossaryTerm === g.term
                                  ? 'border-indigo-600 bg-indigo-600 text-white'
                                  : 'border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-100',
                              )}
                            >
                              {g.term}
                            </button>
                          ))}
                        </div>
                        {activeGlossaryTerm &&
                          explanation.glossaryTerms.find((g) => g.term === activeGlossaryTerm) && (
                            <p className="mt-1.5 rounded bg-white p-1.5 text-[10.5px] text-slate-700 shadow-xs">
                              <strong>{activeGlossaryTerm}:</strong>{' '}
                              {
                                explanation.glossaryTerms.find((g) => g.term === activeGlossaryTerm)
                                  ?.plainMeaning
                              }
                            </p>
                          )}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px]">
                  <div>
                    <span className="block text-[10px] uppercase text-slate-400">Source</span>
                    <span className="font-mono font-medium text-slate-800">{selectedEvent.source}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-slate-400">Destination</span>
                    <span className="font-mono font-medium text-slate-800">
                      {selectedEvent.destination}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-slate-400">Technology</span>
                    <span className="font-medium uppercase text-indigo-700">
                      {selectedEvent.technology}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-slate-400">Duration</span>
                    <span className="font-mono text-slate-800">
                      {typeof selectedEvent.durationMs === 'number'
                        ? `${selectedEvent.durationMs} ms`
                        : '—'}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5 rounded-md border border-slate-200 p-2.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Trace ID</span>
                    <div className="flex items-center gap-1">
                      <span className="font-mono text-[10px] text-slate-800">
                        {selectedEvent.traceId.slice(0, 16)}...
                      </span>
                      <Button
                        size="sm"
                        variant={activeTraceFilter === selectedEvent.traceId ? 'default' : 'outline'}
                        className="h-5 px-1.5 text-[10px]"
                        onClick={() =>
                          onFilterByTraceId(
                            activeTraceFilter === selectedEvent.traceId
                              ? null
                              : selectedEvent.traceId,
                          )
                        }
                      >
                        <Filter className="mr-1 h-2.5 w-2.5" />
                        {activeTraceFilter === selectedEvent.traceId ? 'Filtered' : 'Isolate'}
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Correlation ID</span>
                    <span className="truncate font-mono text-[10px] text-slate-800">
                      {selectedEvent.correlationId}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Operation ID</span>
                    <span className="truncate font-mono text-[10px] text-slate-800">
                      {selectedEvent.operationId}
                    </span>
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Correlated Journey ({correlatedHops.length} events)
                  </p>
                  <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                    {correlatedHops.map((hop) => (
                      <button
                        key={hop.eventId}
                        type="button"
                        onClick={() => onSelectEvent(hop)}
                        className={cn(
                          'flex w-full items-center justify-between rounded border px-2 py-1 text-left text-[11px] transition-colors',
                          hop.eventId === selectedEvent.eventId
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                            : 'border-slate-200 bg-white hover:bg-slate-50',
                        )}
                      >
                        <span className="truncate font-mono">
                          {hop.technology}: {hop.eventType}
                        </span>
                        <span className="ml-2 shrink-0 text-[10px] text-slate-500">
                          {hop.source} → {hop.destination}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <details open={showTechnicalByDefault}>
                  <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800">
                    Technical Telemetry &amp; Sanitized Metadata
                  </summary>
                  {explanation && (
                    <p className="mt-1.5 rounded bg-slate-100 px-2 py-1 font-mono text-[10.5px] text-slate-700">
                      {explanation.technicalSummary}
                    </p>
                  )}
                  <pre className="mt-1.5 max-h-44 overflow-auto rounded-md bg-slate-900 p-2.5 font-mono text-[10.5px] text-slate-100">
                    {JSON.stringify(selectedEvent.metadata, null, 2)}
                  </pre>
                </details>
              </>
            )}
          </div>
        )}

        {tab === 'component' && (
          <div className="space-y-3">
            {selectedEdge && (
              <div className="rounded-md border border-sky-200 bg-sky-50/70 p-2.5 text-[11px]">
                <div className="flex items-center gap-1.5 font-semibold text-sky-950">
                  <GitBranch className="h-3.5 w-3.5 text-sky-600" />
                  <span>Connection: {selectedEdge.label ?? `${selectedEdge.from} → ${selectedEdge.to}`}</span>
                </div>
                <p className="mt-1 text-slate-700">
                  {selectedEdge.plainDescription ??
                    `Carries real-time operations from ${selectedEdge.from} to ${selectedEdge.to}.`}
                </p>
              </div>
            )}

            {selectedNode && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">{selectedNode.label}</p>
                  <Badge variant="default" className="uppercase text-[10px]">
                    {selectedNode.kind}
                  </Badge>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">{selectedNode.sublabel}</p>
                {selectedNode.plainRole && (
                  <p className="mt-2 rounded bg-white p-2 text-[11px] leading-snug text-slate-700 border border-slate-100">
                    <strong className="text-slate-900">Role in architecture:</strong>{' '}
                    {selectedNode.plainRole}
                  </p>
                )}
                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded bg-white px-2 py-1 border border-slate-200">
                    Incoming: <strong className="font-mono">{nodeTrafficCounts[selectedNode.id]?.incoming ?? 0}</strong>
                  </div>
                  <div className="rounded bg-white px-2 py-1 border border-slate-200">
                    Outgoing: <strong className="font-mono">{nodeTrafficCounts[selectedNode.id]?.outgoing ?? 0}</strong>
                  </div>
                </div>
              </div>
            )}

            {snapshot?.postgres && (technology === 'postgres' || selectedNode?.id === 'u:postgres' || selectedNode?.id === 'pg:db') && (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Live PostgreSQL Connections &amp; Health
                </p>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <div className="rounded border border-slate-200 px-2 py-1">
                    Active Queries: <strong>{snapshot.postgres.activeConnections}</strong>
                  </div>
                  <div className="rounded border border-slate-200 px-2 py-1">
                    Idle Pool Conns: <strong>{snapshot.postgres.idleConnections}</strong>
                  </div>
                  <div className="rounded border border-slate-200 px-2 py-1">
                    Total / Max: <strong>{snapshot.postgres.totalConnections}/{snapshot.postgres.maxConnections}</strong>
                  </div>
                  <div className="rounded border border-slate-200 px-2 py-1">
                    Ping Latency: <strong>{snapshot.postgres.latencyMs ?? '—'} ms</strong>
                  </div>
                </div>
              </div>
            )}

            {snapshot && (technology === 'redis' || selectedNode?.id === 'u:redis') && (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Live Redis Keyspace & Cache Stats
                </p>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  <div className="rounded border border-slate-200 px-2 py-1">
                    Hits: <strong>{snapshot.redis.cacheStats.hits}</strong>
                  </div>
                  <div className="rounded border border-slate-200 px-2 py-1">
                    Misses: <strong>{snapshot.redis.cacheStats.misses}</strong>
                  </div>
                  <div className="rounded border border-slate-200 px-2 py-1">
                    DB Size: <strong>{snapshot.redis.dbSize} keys</strong>
                  </div>
                  <div className="rounded border border-slate-200 px-2 py-1">
                    Clients: <strong>{snapshot.redis.connectedClients}</strong>
                  </div>
                </div>
                <div className="max-h-40 overflow-auto rounded border border-slate-200">
                  <table className="w-full text-[10.5px]">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-2 py-1 text-left">Key (Redacted UUID)</th>
                        <th className="px-2 py-1 text-right">TTL</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot.redis.sampleKeys.length === 0 ? (
                        <tr>
                          <td colSpan={2} className="px-2 py-2 text-center text-slate-400">
                            No opspulse:cache:* keys currently cached
                          </td>
                        </tr>
                      ) : (
                        snapshot.redis.sampleKeys.map((k) => (
                          <tr key={k.key} className="border-t border-slate-100">
                            <td className="px-2 py-1 font-mono text-slate-700">{k.key}</td>
                            <td className="px-2 py-1 text-right font-mono text-indigo-700">
                              {k.ttlSeconds >= 0 ? `${k.ttlSeconds}s` : 'persist'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {snapshot && (technology === 'rabbitmq' || selectedNode?.id === 'u:rabbitmq') && (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  RabbitMQ Bindings & Live Queues (Prefetch {snapshot.rabbitmq.prefetch})
                </p>
                <div className="space-y-1.5">
                  {snapshot.rabbitmq.exchanges.map((ex) => (
                    <div key={ex.name} className="rounded border border-slate-200 p-2 text-[10.5px]">
                      <div className="font-mono font-semibold text-slate-800">
                        {ex.name} <span className="text-indigo-600">({ex.type})</span>
                      </div>
                      <ul className="mt-1 space-y-0.5 text-slate-600">
                        {ex.bindings.map((b) => (
                          <li key={`${b.pattern}-${b.queue}`} className="font-mono">
                            {b.pattern} → {b.queue}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {snapshot && (technology === 'kafka' || selectedNode?.id === 'u:kafka') && (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Kafka Partition Offsets & Consumer Lag
                </p>
                <p className="font-mono text-[10.5px] text-slate-600">
                  Group: {snapshot.kafka.consumerGroup} ({snapshot.kafka.groupState})
                </p>
                <div className="max-h-52 overflow-auto rounded border border-slate-200">
                  <table className="w-full text-[10.5px]">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-2 py-1 text-left">Topic / P</th>
                        <th className="px-2 py-1 text-right">High</th>
                        <th className="px-2 py-1 text-right">Commit</th>
                        <th className="px-2 py-1 text-right">Lag</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot.kafka.topics.flatMap((t) =>
                        t.partitions.map((p) => (
                          <tr key={`${t.name}:${p.partition}`} className="border-t border-slate-100">
                            <td className="px-2 py-1 font-mono text-slate-800">
                              {t.name.replace('opspulse.', '')} [{p.partition}]
                            </td>
                            <td className="px-2 py-1 text-right font-mono">{p.high}</td>
                            <td className="px-2 py-1 text-right font-mono">{p.committedOffset}</td>
                            <td className="px-2 py-1 text-right font-mono font-semibold text-amber-700">
                              {p.lag}
                            </td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {snapshot && (technology === 'bullmq' || selectedNode?.id === 'u:bullmq') && (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  BullMQ Queues (Concurrency {snapshot.bullmq.workerConcurrency})
                </p>
                {snapshot.bullmq.queues.map((q) => (
                  <div key={q.name} className="rounded border border-slate-200 p-2 text-[11px]">
                    <div className="flex items-center justify-between font-semibold">
                      <span className="font-mono">{q.name}</span>
                      <Badge variant="default">{q.isPaused ? 'PAUSED' : q.status.toUpperCase()}</Badge>
                    </div>
                    <div className="mt-1.5 grid grid-cols-5 gap-1 text-center font-mono text-[10px]">
                      <div className="rounded bg-slate-50 p-1">W:{q.counts.waiting}</div>
                      <div className="rounded bg-indigo-50 p-1">A:{q.counts.active}</div>
                      <div className="rounded bg-amber-50 p-1">D:{q.counts.delayed}</div>
                      <div className="rounded bg-emerald-50 p-1">C:{q.counts.completed}</div>
                      <div className="rounded bg-red-50 p-1">F:{q.counts.failed}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'limits' && (
          <div className="space-y-2.5 text-[11.5px] leading-relaxed text-slate-600">
            <div className="flex items-start gap-2 rounded-md border border-indigo-100 bg-indigo-50/70 p-2.5 text-indigo-950">
              <Activity className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
              <div>
                <p className="font-semibold">Real Instrumentation Boundary</p>
                <p className="mt-0.5 text-[11px]">
                  Events are emitted directly by live application and worker clients over Redis Pub/Sub and SSE. Pausing or clearing this canvas only controls local UI playback and never modifies broker queues or data.
                </p>
              </div>
            </div>
            {snapshot &&
              (Object.entries(snapshot.instrumentationLimitations) as Array<[string, string]>).map(
                ([techKey, text]) => (
                  <div key={techKey} className="rounded-md border border-slate-200 p-2.5">
                    <p className="font-semibold uppercase text-slate-800">{techKey}</p>
                    <p className="mt-1 text-[11px] text-slate-600">{text}</p>
                  </div>
                ),
              )}
          </div>
        )}
      </div>
    </aside>
  );
}
