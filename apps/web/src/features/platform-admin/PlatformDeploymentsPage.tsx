import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  GitBranch,
  Package,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type { DeploymentStatus } from '@opspulse/shared-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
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

interface DeploymentHistoryRow {
  id: string;
  environment: string;
  commitSha: string;
  imageRegistry: string;
  imageTag: string;
  imageDigest: string | null;
  status: DeploymentStatus;
  deployedBy: string;
  rollbackFromId: string | null;
  smokeTestPassed: boolean;
  notes: string | null;
  isSeededBaseline: boolean;
  deployedAt: string;
}

interface DeploymentsResponse {
  current: {
    environment: string;
    commitSha: string;
    ociRegistry: string;
    imageTag: string;
    imageDigest: string | null;
    deployedAt: string | null;
    deployedBy: string;
    uptimeSeconds: number;
    nodeVersion: string;
    safetyPosture: {
      isProduction: boolean;
      simulationAllowed: boolean;
      faultInjectionAllowed: boolean;
      cookieSecure: boolean;
      corsOriginsCount: number;
    };
  };
  branches: {
    integrationBranch: string;
    releaseBranch: string;
  };
  history: DeploymentHistoryRow[];
}

function getDeployStatusVariant(status: DeploymentStatus) {
  switch (status) {
    case 'SUCCEEDED':
      return 'success';
    case 'ROLLED_BACK':
      return 'warning';
    case 'FAILED':
      return 'danger';
    case 'IN_PROGRESS':
      return 'info';
    default:
      return 'default';
  }
}

export function PlatformDeploymentsPage() {
  const [data, setData] = useState<DeploymentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [commitSha, setCommitSha] = useState('');
  const [imageTag, setImageTag] = useState('');
  const [status, setStatus] = useState<DeploymentStatus>('SUCCEEDED');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const triggerReload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<DeploymentsResponse>('/platform/deployments')
      .then((res) => {
        if (!active) return;
        setData(res.data);
        setError(null);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : 'Unable to load deployment metadata.',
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

  const handleRecordRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commitSha.trim() || !imageTag.trim()) {
      toast.error('Commit SHA and immutable image tag are required.');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/platform/deployments', {
        method: 'POST',
        body: JSON.stringify({
          environment: data?.current.environment as 'local' | 'staging' | 'production' | undefined,
          commitSha: commitSha.trim(),
          imageRegistry: data?.current.ociRegistry ?? 'local',
          imageTag: imageTag.trim(),
          status,
          smokeTestPassed: status === 'SUCCEEDED',
          notes: notes.trim() || null,
        }),
      });
      toast.success(`Recorded ${status} release metadata (${imageTag.trim()}).`);
      setCommitSha('');
      setImageTag('');
      setNotes('');
      triggerReload();
    } catch (err) {
      toast.error(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to record deployment metadata.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <LoadingState label="Loading Deployments & Release Metadata..." />;
  }

  if (error || !data) {
    return (
      <ErrorState
        message={error ?? 'No deployment data available.'}
        onRetry={triggerReload}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Rocket className="h-5 w-5 text-indigo-600" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Deployments &amp; Releases
            </h1>
            <Badge
              variant={
                data.current.safetyPosture.isProduction ? 'danger' : 'info'
              }
            >
              Active Env: {data.current.environment.toUpperCase()}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Immutable OCIR release tracking, GitHub Actions CI/CD promotion flow, environment
            isolation posture, and audited rollback history.
          </p>
        </div>

        <Button variant="outline" size="sm" onClick={triggerReload}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {/* Active Build & Safety Posture */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Running Commit SHA</CardDescription>
            <CardTitle className="truncate font-mono text-base">
              {data.current.commitSha}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Deployed by {data.current.deployedBy}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Pinned Image Tag</CardDescription>
            <CardTitle className="truncate font-mono text-base">
              {data.current.imageTag}
            </CardTitle>
          </CardHeader>
          <CardContent className="truncate font-mono text-xs text-slate-500">
            Registry: {data.current.ociRegistry}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Branch Promotion Model</CardDescription>
            <CardTitle className="flex items-center gap-1.5 font-mono text-base">
              <GitBranch className="h-4 w-4 text-indigo-600" />
              {data.branches.integrationBranch} &rarr; {data.branches.releaseBranch}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Staging on development • Production on master
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Environment Safety Posture</CardDescription>
            <CardTitle className="flex items-center gap-1.5 text-base">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              {data.current.safetyPosture.isProduction
                ? 'Production Hardened'
                : 'Non-Production'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Sim: {data.current.safetyPosture.simulationAllowed ? 'Allowed' : 'Locked'} • Faults:{' '}
            {data.current.safetyPosture.faultInjectionAllowed ? 'Allowed' : 'Locked'}
          </CardContent>
        </Card>
      </div>

      {/* CI/CD Pipeline Architecture + Manual Release Log Form */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Package className="h-4 w-4 text-indigo-600" />
              CI/CD &amp; OCI Deployment Flow
            </CardTitle>
            <CardDescription>
              Pinned multi-stage container builds with pre-migration backups &amp; health verification
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-slate-600">
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <p className="font-semibold text-slate-900">1. Staging (`development` branch)</p>
              <p className="mt-1">
                PR checks &rarr; frozen-lockfile lint/typecheck/tests &rarr; build &amp; Trivy scan
                &rarr; push immutable `sha-*` tags to OCIR &rarr; `deploy-stack.sh staging` &rarr;
                `prisma migrate deploy` &rarr; `/health/ready` + `smoke-test.mjs`.
              </p>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <p className="font-semibold text-slate-900">2. Production (`master` release PR)</p>
              <p className="mt-1">
                Protected environment approval gate &rarr; verified release image scan &rarr;
                automated PostgreSQL `pg_dump` backup &rarr; isolated Compose stack (`simulator`
                profile disabled, `SIMULATION_ENABLED=false`, `FAULT_INJECTION_ENABLED=false`) &rarr;
                health/smoke gate with auto-rollback (`rollback-stack.sh`).
              </p>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <p className="font-semibold text-slate-900">3. Network &amp; Storage Hardening</p>
              <p className="mt-1">
                PostgreSQL, Redis, RabbitMQ, and Kafka bind only on private Docker networks; Nginx
                (`nginxinc/nginx-unprivileged`) exposes HTTP/HTTPS gateway routes only and blocks
                public `/metrics`.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-indigo-600" />
              Record Release or Rollback Audit Entry
            </CardTitle>
            <CardDescription>
              Mutable `:latest` tags are rejected by schema validation; use immutable SHA tags.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleRecordRelease} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="deploy-commit-sha"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Commit SHA
                  </label>
                  <Input
                    id="deploy-commit-sha"
                    placeholder="e.g. a1b2c3d4"
                    value={commitSha}
                    onChange={(e) => setCommitSha(e.target.value)}
                  />
                </div>
                <div>
                  <label
                    htmlFor="deploy-image-tag"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Pinned Image Tag
                  </label>
                  <Input
                    id="deploy-image-tag"
                    placeholder="e.g. sha-a1b2c3d4"
                    value={imageTag}
                    onChange={(e) => setImageTag(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="deploy-status"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Release Outcome
                  </label>
                  <Select
                    id="deploy-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as DeploymentStatus)}
                  >
                    <option value="SUCCEEDED">SUCCEEDED</option>
                    <option value="ROLLED_BACK">ROLLED_BACK</option>
                    <option value="FAILED">FAILED</option>
                  </Select>
                </div>
                <div>
                  <label
                    htmlFor="deploy-notes"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Notes (Optional)
                  </label>
                  <Input
                    id="deploy-notes"
                    placeholder="Release or rollback verification summary"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <Button type="submit" disabled={submitting}>
                  Record Deployment Event
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Release History Table */}
      <Card>
        <CardHeader>
          <CardTitle>Release &amp; Rollback History</CardTitle>
          <CardDescription>
            Audited deployment records stored in PostgreSQL (`deployment_records`)
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Environment</TableHead>
                <TableHead>Commit / Image Tag</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Smoke Check</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Deployed At</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.history.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <Badge variant={item.environment === 'production' ? 'danger' : 'default'}>
                        {item.environment}
                      </Badge>
                      {item.isSeededBaseline && <Badge variant="info">Baseline</Badge>}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    <div className="font-semibold text-slate-900">{item.imageTag}</div>
                    <div className="text-[11px] text-slate-500">
                      commit: {item.commitSha.slice(0, 12)}
                      {item.imageDigest ? ` • ${item.imageDigest.slice(0, 18)}...` : ''}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={getDeployStatusVariant(item.status)}>{item.status}</Badge>
                  </TableCell>
                  <TableCell>
                    {item.smokeTestPassed ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Passed
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
                        <XCircle className="h-3.5 w-3.5" /> Failed
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-slate-600">{item.deployedBy}</TableCell>
                  <TableCell className="text-xs text-slate-500">
                    {formatDateTime(item.deployedAt)}
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-xs text-slate-500">
                    {item.notes ?? '—'}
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
