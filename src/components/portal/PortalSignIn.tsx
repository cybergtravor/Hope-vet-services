/** @fileoverview Staff sign-in, password reset and email confirmation. */
import { useState, type FormEvent, type ReactNode } from 'react';
import { BUSINESS } from '@/src/config/business.ts';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { Link } from '@/src/lib/router.tsx';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label } from '@/src/components/ui/fields.tsx';
import { BrandLogo } from '@/src/components/public/SiteLayout.tsx';

const linkClass = 'font-medium text-forest-800 underline decoration-forest-200 underline-offset-4 hover:decoration-forest-700';

export function PortalGate({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-sage-100">
      <header className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-4 sm:px-6">
        <Link to="/" aria-label={`${BUSINESS.name}, home`}>
          <BrandLogo />
        </Link>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center">
        <div className="w-full max-w-md animate-page rounded-2xl border border-sage-200 bg-white p-6 sm:p-8">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
}

export function FormMessage({ kind, children }: { kind: 'error' | 'success'; children: ReactNode }) {
  return (
    <p
      role={kind === 'error' ? 'alert' : 'status'}
      className={
        kind === 'error'
          ? 'rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800'
          : 'rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-sm text-forest-900'
      }
    >
      {children}
    </p>
  );
}

export function PortalSignIn() {
  const { error, signIn, signInEmail, sendPasswordReset } = useAuth();
  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    setNotice(null);
    try {
      if (mode === 'reset') {
        await sendPasswordReset(email.trim());
        setNotice(`If ${email.trim()} has an account, a reset link is on its way. Check your inbox and spam folder.`);
      } else {
        await signInEmail(email.trim(), password);
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Sign-in did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalGate title={mode === 'reset' ? 'Reset your password' : 'Staff sign in'}>
      <p className="mt-2 text-base text-ink-600">
        {mode === 'reset'
          ? 'Enter your work email and we will send you a link.'
          : 'For clinic staff. Your role decides which screens you can open.'}
      </p>
      <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
        {(problem || error) && <FormMessage kind="error">{problem || error}</FormMessage>}
        {notice && <FormMessage kind="success">{notice}</FormMessage>}
        <div className="space-y-1.5">
          <Label htmlFor="login-email">Email</Label>
          <Input id="login-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {mode === 'login' && (
          <div className="space-y-1.5">
            <Label htmlFor="login-pass">Password</Label>
            <Input id="login-pass" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'reset' ? 'Send reset link' : 'Sign in'}
        </Button>
        {mode === 'login' && (
          <Button type="button" variant="outline" size="lg" className="w-full" onClick={() => void signIn()}>
            Continue with Google
          </Button>
        )}
      </form>
      <div className="mt-6 flex flex-wrap justify-between gap-3 text-sm">
        <button
          type="button"
          className={linkClass}
          onClick={() => {
            setMode(mode === 'login' ? 'reset' : 'login');
            setProblem(null);
            setNotice(null);
          }}
        >
          {mode === 'login' ? 'Forgot your password?' : 'Back to sign in'}
        </button>
        <Link to="/customer?mode=login" className={linkClass}>
          Client sign in
        </Link>
      </div>
    </PortalGate>
  );
}

/** Staff must confirm their email before the server gives them their role. */
export function ConfirmEmail() {
  const { firebaseUser, sendVerificationEmail, refreshProfile, signOutUser } = useAuth();
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>, success: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'success', text: success });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'That did not work. Please try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalGate title="Confirm your email">
      <p className="mt-2 text-base leading-relaxed text-ink-600">
        Your staff access opens after you confirm <strong className="text-ink-900">{firebaseUser?.email}</strong>. Send
        yourself a link, open it, then come back here.
      </p>
      <div className="mt-6 space-y-3">
        {message && <FormMessage kind={message.kind}>{message.text}</FormMessage>}
        <Button size="lg" className="w-full" disabled={busy} onClick={() => void run(sendVerificationEmail, 'Link sent. Check your inbox and spam folder.')}>
          Send the link
        </Button>
        <Button size="lg" variant="outline" className="w-full" disabled={busy} onClick={() => void run(refreshProfile, 'Not confirmed yet. Open the link in the email first.')}>
          I have confirmed it
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => void signOutUser()}>
          Sign out
        </Button>
      </div>
    </PortalGate>
  );
}
