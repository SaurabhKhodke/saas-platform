import { Construction } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function PlannedModulePage({
  title,
  phase,
  description,
  plannedCapabilities,
}: {
  title: string;
  phase: string;
  description: string;
  plannedCapabilities: string[];
}) {
  return (
    <div className="mx-auto max-w-3xl space-y-5 py-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">{title}</h1>
          <p className="text-xs text-slate-500">{description}</p>
        </div>
        <Badge variant="warning">Not Implemented Yet — {phase}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Construction className="h-4 w-4 text-amber-600" />
            Scheduled for {phase}
          </CardTitle>
          <CardDescription>
            Per OpsPulse engineering guidelines, this control plane module is intentionally deferred until its underlying infrastructure dependencies are active and verified.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Planned Capabilities
          </p>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
            {plannedCapabilities.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
