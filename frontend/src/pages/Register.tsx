import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { MailCheck } from "lucide-react";
import { api, ApiError } from "../api/client";
import type { User } from "../api/types";
import { useAuth } from "../state/AuthContext";
import { AuthShell } from "../components/AuthShell";
import { Button, Card, ErrorNote, Field, Input } from "../components/ui";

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

export function Register() {
  const { register, setSession } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  // Preserve the invite/join destination the visitor arrived with.
  const inviteToken = params.get("token") ?? params.get("invite") ?? "";
  const inviteCode = params.get("code") ?? "";
  const nextParam = params.get("next") ?? "";
  const destination = nextParam.startsWith("/")
    ? nextParam
    : inviteCode
      ? `/join?code=${encodeURIComponent(inviteCode.toUpperCase())}`
      : inviteToken
        ? `/join?token=${encodeURIComponent(inviteToken)}`
        : "/dashboard";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Email verification panel, shown instead of navigating away after register.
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
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result = await register(name.trim(), email.trim(), password);
      // Registration never signs in: the API answers every attempt (including
      // one for an address that already has an account) the same way, so the
      // verification step is always shown instead of navigating away.
      setVerifyEmail(email.trim());
      setVerifyCode("");
      setVerifyError(null);
      setVerifyHint(null);
      setDevCode(result.dev_code ?? null);
      setResendNote(null);
      setResendCooldown(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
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
      navigate(destination, { replace: true });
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

  return (
    <AuthShell
      title={verifyEmail ? "Check your email" : "Create your account"}
      subtitle={
        verifyEmail
          ? "One quick step to confirm the address is yours."
          : "You can create a new team afterwards, or use an invite link."
      }
      footer={
        <>
          Already registered?{" "}
          <Link to="/login" className="link-accent">
            Sign in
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
                to finish creating your account.
              </p>
            </div>

            <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
              If this email already has an account, we've sent a reminder to sign in instead.
            </p>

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
                Verify and continue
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
          <form onSubmit={submit} className="space-y-4">
            <div aria-live="polite">{error && <ErrorNote message={error} />}</div>
            <Field label="Full name">
              <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Alex Rivera" />
            </Field>
            <Field label="Email">
              <Input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@school.edu"
              />
            </Field>
            <Field label="Password" hint="At least 8 characters.">
              <Input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </Field>
            <Button type="submit" loading={loading} className="mt-1 w-full min-h-11 sm:min-h-11">
              Create account
            </Button>
          </form>
        )}
      </Card>
    </AuthShell>
  );
}
