import { AlertCircle, Inbox, Loader2 } from 'lucide-react';
import { Badge } from './badge';
import { Button } from './button';

export function LoadingState({ label = 'Loading data...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white py-14 text-slate-500">
      <Loader2 className="mb-2 h-6 w-6 animate-spin text-indigo-600" />
      <p className="text-sm font-medium">{label}</p>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 px-6 py-10 text-center"
    >
      <AlertCircle className="mb-2 h-6 w-6 text-rose-600" />
      <p className="text-sm font-semibold text-rose-900">Unable to load data</p>
      <p className="mt-1 max-w-md text-xs text-rose-700">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <Inbox className="mb-2 h-7 w-7 text-slate-400" />
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      <p className="mt-1 max-w-sm text-xs text-slate-500">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function TicketStatusBadge({ status }: { status: string }) {
  switch (status) {
    case 'OPEN':
      return <Badge variant="info">OPEN</Badge>;
    case 'IN_PROGRESS':
      return <Badge variant="primary">IN PROGRESS</Badge>;
    case 'PENDING':
      return <Badge variant="warning">PENDING</Badge>;
    case 'ESCALATED':
      return <Badge variant="danger">ESCALATED</Badge>;
    case 'RESOLVED':
      return <Badge variant="success">RESOLVED</Badge>;
    case 'CLOSED':
      return <Badge variant="default">CLOSED</Badge>;
    default:
      return <Badge>{status}</Badge>;
  }
}

export function TicketPriorityBadge({ priority }: { priority: string }) {
  switch (priority) {
    case 'URGENT':
      return <Badge variant="danger">URGENT</Badge>;
    case 'HIGH':
      return <Badge variant="warning">HIGH</Badge>;
    case 'MEDIUM':
      return <Badge variant="primary">MEDIUM</Badge>;
    case 'LOW':
      return <Badge variant="default">LOW</Badge>;
    default:
      return <Badge>{priority}</Badge>;
  }
}

export function CustomerStatusBadge({ status }: { status: string }) {
  switch (status) {
    case 'VIP':
      return <Badge variant="primary">VIP</Badge>;
    case 'ENTERPRISE':
      return <Badge variant="info">ENTERPRISE</Badge>;
    case 'ACTIVE':
      return <Badge variant="success">ACTIVE</Badge>;
    case 'NEW':
      return <Badge variant="warning">NEW</Badge>;
    case 'INACTIVE':
    case 'ARCHIVED':
      return <Badge variant="default">{status}</Badge>;
    default:
      return <Badge>{status}</Badge>;
  }
}
