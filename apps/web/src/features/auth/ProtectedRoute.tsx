import { ShieldAlert } from 'lucide-react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import type { AuthScope, PermissionCode } from '@opspulse/shared-types';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { LoadingState } from '@/components/ui/state-views';
import { useAuth } from './AuthContext';

export function ProtectedRoute({
  children,
  requiredScope,
  requiredPermission,
}: {
  children: React.ReactNode;
  requiredScope?: AuthScope;
  requiredPermission?: PermissionCode;
}) {
  const { user, isLoading, hasPermission } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl p-8">
        <LoadingState label="Verifying workspace session..." />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  const homePath = user.scope === 'PLATFORM' ? '/platform/overview' : '/dashboard';

  if (requiredScope && user.scope !== requiredScope) {
    return (
      <div className="mx-auto max-w-lg py-16">
        <Card>
          <CardContent className="flex flex-col items-center p-8 text-center">
            <ShieldAlert className="mb-3 h-10 w-10 text-rose-600" />
            <h2 className="text-base font-semibold text-slate-900">Access Restricted</h2>
            <p className="mt-1 text-sm text-slate-600">
              Your account operates in {user.scope} scope and is not authorized for this area.
            </p>
            <Button asChild className="mt-5">
              <Link to={homePath}>Return to authorized workspace</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (requiredPermission && !hasPermission(requiredPermission)) {
    return (
      <div className="mx-auto max-w-lg py-16">
        <Card>
          <CardContent className="flex flex-col items-center p-8 text-center">
            <ShieldAlert className="mb-3 h-10 w-10 text-amber-600" />
            <h2 className="text-base font-semibold text-slate-900">Insufficient Permissions</h2>
            <p className="mt-1 text-sm text-slate-600">
              This section requires permission <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{requiredPermission}</code>.
            </p>
            <Button asChild className="mt-5" variant="outline">
              <Link to={homePath}>Go back</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}
