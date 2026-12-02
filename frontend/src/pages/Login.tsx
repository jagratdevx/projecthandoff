import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, KeyRound, MailCheck } from "lucide-react";
import { api, ApiError } from "../api/client";
import type { InvitationValidation, User } from "../api/types";
import { useAuth } from "../state/AuthContext";
import { AuthShell } from "../components/AuthShell";
import { Button, Card, ErrorNote, Field, Input } from "../components/ui";
import { fetchGoogleConfig, signInWithGoogleNow } from "../lib/google";
import type { GoogleConfig } from "../lib/google";

/** The official multi-colour "G", set on a white tile so it reads on brand green. */
function GoogleGlyph() {
  return (
    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-sm" aria-hidden>
      <svg viewBox="0 0 48 48" className="h-3.5 w-3.5" focusable="false">
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
    </span>
  );
}

const TEXT_ACTION =
  "inline-flex min-h-11 items-center rounded-lg px-1 text-sm font-semibold text-brand-700 transition-colors hover:text-brand-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white disabled:cursor-not-allowed disabled:text-stone-400 disabled:no-underline dark:text-brand-300 dark:hover:text-brand-200 dark:focus-visible:ring-offset-stone-900";

/** Seconds the API asked us to wait, when it rejected a request with 429. */
function rateLimitWaitSeconds(err: unknown): number | null {
  if (!(err instanceof ApiError) || err.status !== 429) return null;
  const match = err.message.match(/(\d+)\s*seconds?/i);
  return match ? Number(match[1]) : null;
}

/** A plain-language hint under a rate-limited error (the note shows the API text). */
function rateLimitHint(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.status !== 429) return null;
  const seconds = rateLimitWaitSeconds(err);
  return seconds === null
    ? "Too many attempts. Please wait a moment before trying again."
    : `You can try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
}

export function Login() {
  const { login, setSession } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errorHint, setErrorHint] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checkingCode, setCheckingCode] = useState(false);

  // Google sign-in.
  const [google, setGoogle] = useState<GoogleConfig | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);

  // Email verification panel (shown when the API says the address is unverified).
  const [verifyEmail, setVerifyEmail] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyHint, setVerifyHint] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [resendNote, setResendNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchGoogleConfig().then((config) => {
      if (!cancelled) setGoogle(config);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Simple 1s tick while a resend cooldown is active.
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const startGoogle = async () => {
    setError(null);
    setErrorHint(null);
    setGoogleLoading(true);
    try {
      await signInWithGoogleNow();
      // The browser is navigating to Google; keep the button busy.
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in is unavailable");
      setGoogleLoading(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setErrorHint(null);
    setLoading(true);
    try {
      await login(email, password);
      navigate("/dashboard");
    } catch (err) {
      const unverified = err instanceof ApiError && err.status === 403 && /not verified/i.test(err.message);
      if (unverified) {
        setVerifyEmail(email.trim());
        setVerifyCode("");
        setVerifyError(null);
        setVerifyHint(null);
        setDevCode(null);
        setResendNote(null);
        setResendCooldown(0);
      } else {
        setError(err instanceof Error ? err.message : "Sign in failed");
        // Rate-limited sign-ins show the API text plus a clearer wait hint;
        // nothing is retried automatically.
        setErrorHint(rateLimitHint(err));
      }
    } finally {
      setLoading(false);
    }
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!verifyEmail) return;
    setVerifyError(null);
    setVerifyHint(null);
    setVerifying(true);
    try {
      const data = await api<{ token: string; user: User }>("/api/auth/verify-email", {
        method: "POST",
        body: { email: verifyEmail, code: verifyCode.trim() },
        skipAuth: true,
      });
      await setSession(data.token, data.user);
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "That code did not work");
      setVerifyHint(rateLimitHint(err));
    } finally {
      setVerifying(false);
    }
  };

  const resend = async () => {
    if (!verifyEmail || resending || resendCooldown > 0) return;
    setVerifyError(null);
    setVerifyHint(null);
    setResending(true);
    try {
      const data = await api<{ verification_required: boolean; dev_code?: string }>("/api/auth/resend-verification", {
        method: "POST",
        body: { email: verifyEmail },
        skipAuth: true,
      });
      setDevCode(data.dev_code ?? null);
      setResendCooldown(60);
      setResendNote(`A fresh code is on its way to ${verifyEmail}.`);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Could not resend the code");
      setVerifyHint(rateLimitHint(err));
      // A rate-limited resend must not reopen the button early: never shrink
      // an active cooldown, and honour the wait the API asked for.
      const wait = rateLimitWaitSeconds(err);
      if (wait !== null) setResendCooldown((value) => Math.max(value, wait));
    } finally {
      setResending(false);
    }
  };

  const resetVerification = () => {
    setVerifyEmail(null);
    setVerifyCode("");
    setVerifyError(null);
    setVerifyHint(null);
    setDevCode(null);
    setResendNote(null);
    setResendCooldown(0);
  };

  const joinWithCode = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = code.trim();
    if (!value) return;
    setCodeError(null);
    setCheckingCode(true);
    try {
      await api<InvitationValidation>(`/api/invitations/validate?token=${encodeURIComponent(value)}`, { skipAuth: true });
      navigate(`/join?code=${encodeURIComponent(value.toUpperCase())}`);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : "That code is not valid");
    } finally {
      setCheckingCode(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to pick up where your team left off."
      footer={
        <>
          No account?{" "}
          <Link to="/register" className="link-accent">
            Create one
          </Link>
          {" · "}
          <Link to="/join" className="link-accent">
            Join a team
          </Link>
        </>
      }
    >
      <Card className="p-6 shadow-card-hover sm:p-7">
        {verifyEmail ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-brand-200/70 bg-brand-50/70 px-3.5 py-3 text-sm text-brand-900 dark:border-brand-800 dark:bg-brand-500/10 dark:text-brand-100">
              <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
              <p className="leading-relaxed">
                We emailed a verification code to <strong className="font-semibold">{verifyEmail}</strong>. Enter it below
                to finish signing in.
              </p>
            </div>

            <div aria-live="polite" className="space-y-1.5">
              {verifyError && <ErrorNote message={verifyError} />}
              {verifyHint && (
                <p className="px-1 text-xs leading-relaxed text-stone-500 dark:text-stone-400">{verifyHint}</p>
              )}
            </div>

            <form onSubmit={verify} className="space-y-4">
              <Field label="Verification code" hint="From the email we just sent. It expires shortly.">
                <Input
                  autoFocus
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={verifyCode}
                  onChange={(event) => setVerifyCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="123456"
                  className="text-center font-mono text-lg tracking-[0.35em]"
                  aria-label="Verification code"
                />
              </Field>
              <Button
                type="submit"
                loading={verifying}
                disabled={verifyCode.trim().length < 4}
                className="w-full min-h-11 sm:min-h-11"
              >
                Verify and sign in
              </Button>
            </form>

            {resendNote && (
              <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400" role="status">
                {resendNote}
              </p>
            )}

            {devCode && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                Development code:{" "}
                <span className="font-mono text-sm font-semibold tracking-[0.2em]">{devCode}</span>
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/80 pt-3 dark:border-stone-800">
              <button
                type="button"
                onClick={() => void resend()}
                disabled={resending || resendCooldown > 0}
                className={TEXT_ACTION}
              >
                {resending ? "Sending…" : resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend code"}
              </button>
              <button type="button" onClick={resetVerification} className={TEXT_ACTION}>
                Use a different email
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Always visible: the option is part of the product. Before an
                OAuth client is configured it is disabled with a short hint. */}
            <Button
              type="button"
              onClick={() => void startGoogle()}
              loading={googleLoading}
              disabled={!google?.enabled}
              className="w-full min-h-11 sm:min-h-11"
              title={google && !google.enabled ? "Add PH_GOOGLE_CLIENT_ID to the backend .env to enable Google sign-in" : undefined}
            >
              {!googleLoading && <GoogleGlyph />}
              Continue with Google
            </Button>
            {google && !google.enabled && (
              <p className="mt-2 text-center text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                Google sign-in turns on once <code className="font-mono">PH_GOOGLE_CLIENT_ID</code> is set on the
                backend. Email sign-in below works now.
              </p>
            )}
            <div className="relative my-5 flex items-center gap-3">
              <span className="h-px flex-1 bg-stone-200 dark:bg-stone-800" aria-hidden />
              <span className="font-serif text-sm italic text-stone-400 dark:text-stone-500">or use email</span>
              <span className="h-px flex-1 bg-stone-200 dark:bg-stone-800" aria-hidden />
            </div>

            <form onSubmit={submit} className="space-y-4">
              <div aria-live="polite" className="space-y-1.5">
                {error && <ErrorNote message={error} />}
                {errorHint && (
                  <p className="px-1 text-xs leading-relaxed text-stone-500 dark:text-stone-400">{errorHint}</p>
                )}
              </div>
              <Field label="Email">
                <Input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@school.edu"
                />
              </Field>
              <Field label="Password">
                <Input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </Field>
              <Button type="submit" loading={loading} className="mt-1 w-full min-h-11 sm:min-h-11">
                Sign in <ArrowRight className="h-4 w-4" aria-hidden />
              </Button>
            </form>
          </>
        )}
      </Card>

      {!verifyEmail && (
        <>
          <div className="relative my-6 flex items-center gap-3">
            <span className="h-px flex-1 bg-stone-200 dark:bg-stone-800" aria-hidden />
            <span className="font-serif text-sm italic text-stone-400 dark:text-stone-500">or join the team</span>
            <span className="h-px flex-1 bg-stone-200 dark:bg-stone-800" aria-hidden />
          </div>

          <Card className="relative overflow-hidden p-6 sm:p-7">
            <span
              className="absolute right-0 top-0 h-20 w-20 rounded-bl-[3rem] bg-brand-50/80 dark:bg-brand-500/10"
              aria-hidden
            />
            <form onSubmit={joinWithCode} className="relative space-y-3">
              <Field label="Join with code" hint="Eight characters from your organizer. Works more than once.">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="e.g. K7Q2M4TD"
                    autoCapitalize="characters"
                    spellCheck={false}
                    aria-label="Team invite code"
                    className="font-mono uppercase tracking-[0.2em]"
                  />
                  <Button type="submit" variant="secondary" loading={checkingCode} className="shrink-0">
                    <KeyRound className="h-4 w-4" aria-hidden /> Continue
                  </Button>
                </div>
              </Field>
              <div aria-live="polite">{codeError && <ErrorNote message={codeError} />}</div>
            </form>
          </Card>
        </>
      )}
    </AuthShell>
  );
}
