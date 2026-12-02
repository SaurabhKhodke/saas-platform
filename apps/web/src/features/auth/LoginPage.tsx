import React, { useState } from 'react';
import { Activity, Lock, Mail, ShieldCheck } from 'lucide-react';
import { Navigate, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { loginSchema } from '@opspulse/validation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/lib/api-client';
import { useAuth } from './AuthContext';

const DEMO_ACCOUNTS = [
  { role: 'Platform Super Admin', email: 'platform.admin@opspulse.local', scope: 'Platform' },
  { role: 'Tenant Owner (Acme)', email: 'owner@acme.opspulse.local', scope: 'Acme' },
  { role: 'Tenant Admin (Acme)', email: 'admin@acme.opspulse.local', scope: 'Acme' },
  { role: 'Support Manager (Acme)', email: 'manager1@acme.opspulse.local', scope: 'Acme' },
  { role: 'Support Agent (Acme)', email: 'agent1@acme.opspulse.local', scope: 'Acme' },
  { role: 'Customer Portal (Acme)', email: 'customer1@acme.opspulse.local', scope: 'Acme' },
  { role: 'Tenant Admin (Northstar)', email: 'admin@northstar.opspulse.local', scope: 'Northstar' },
  { role: 'Tenant Admin (BrightPath)', email: 'admin@brightpath.opspulse.local', scope: 'BrightPath' },
];

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    return (
      <Navigate
        to={user.scope === 'PLATFORM' ? '/platform/overview' : '/dashboard'}
        replace
      />
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? 'Enter valid credentials.');
      return;
    }

    setSubmitting(true);
    try {
      const authenticated = await login(parsed.data.email, parsed.data.password);
      toast.success(`Signed in as ${authenticated.firstName} ${authenticated.lastName}`);
      navigate(
        authenticated.scope === 'PLATFORM' ? '/platform/overview' : '/dashboard',
        { replace: true },
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Unable to connect to the authentication service.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10">
      <div className="mb-6 flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
          <Activity className="h-5 w-5" />
        </div>
        <div>
          <span className="text-lg font-bold tracking-tight text-slate-900">OpsPulse</span>
          <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-700">
            Local Dev
          </span>
        </div>
      </div>

      <div className="grid w-full max-w-4xl gap-6 md:grid-cols-12">
        <Card className="md:col-span-7">
          <CardHeader>
            <CardTitle className="text-lg">Sign in to your workspace</CardTitle>
            <CardDescription>
              Access your tenant CRM &amp; support workspace or the Platform Super Admin Control Center.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  {errorMessage}
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="email" className="text-xs font-medium text-slate-700">
                  Email address
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="admin@acme.opspulse.local"
                    className="pl-9"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="password" className="text-xs font-medium text-slate-700">
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter configured password"
                    className="pl-9"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Signing in...' : 'Sign in'}
              </Button>
            </form>

            <div className="mt-5 flex items-center gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                Short-lived JWT held in memory; refresh tokens stored strictly in HttpOnly cookies.
              </span>
            </div>
          </CardContent>
        </Card>

        <Card className="md:col-span-5">
          <CardHeader>
            <CardTitle className="text-sm">Seeded Demo Accounts</CardTitle>
            <CardDescription>
              Click any email to populate the login form. Enter the{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">SEED_DEMO_PASSWORD</code>{' '}
              configured in <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">.env</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {DEMO_ACCOUNTS.map((acct) => (
              <button
                key={acct.email}
                type="button"
                onClick={() => setEmail(acct.email)}
                className="flex w-full items-center justify-between rounded-md border border-slate-200 px-3 py-2 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer"
              >
                <div className="min-w-0 pr-2">
                  <p className="truncate text-xs font-semibold text-slate-800">{acct.role}</p>
                  <p className="truncate text-[11px] text-slate-500">{acct.email}</p>
                </div>
                <Badge variant={acct.scope === 'Platform' ? 'dark' : 'default'}>
                  {acct.scope}
                </Badge>
              </button>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
