import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Mail, ShieldCheck } from "lucide-react";
import { api } from "../api/client";
import type { InvitationValidation } from "../api/types";
import { useAuth } from "../state/AuthContext";
import { AuthShell } from "../components/AuthShell";
import { Button, Card, ErrorNote, Field, Input } from "../components/ui";

export function JoinTeam() {
  const [params] = useSearchParams();
  // Older links carry ?token=…; the reusable team code arrives as ?code=… .
  const inviteToken = params.get("token") ?? params.get("code") ?? "";
  const { register, user, refresh } = useAuth();
  const navigate = useNavigate();

  const [validation, setValidation] = useState<InvitationValidation | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [validating, setValidating] = useState(!!inviteToken);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  useEffect(() => {
    if (!inviteToken) {
      setValidating(false);
      return;
    }
    let cancelled = false;
    api<InvitationValidation>(`/api/invitations/validate?token=${encodeURIComponent(inviteToken)}`, { skipAuth: true })
      .then((data) => {
        if (cancelled) return;
        setValidation(data);
        // A reusable code has email "*" — the volunteer must supply their own.
        if (data.email && data.email !== "*") setEmail(data.email);
      })
      .catch((err) => {
        if (!cancelled) setValidationError(err instanceof Error ? err.message : "Invalid invitation");
      })
      .finally(() => {
        if (!cancelled) setValidating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inviteToken]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await register(name.trim(), email.trim(), password, inviteToken);
      navigate("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  const acceptExistingAccount = async () => {
    setAcceptError(null);
    setAccepting(true);
    try {
      await api("/api/auth/invitations/accept", {
        method: "POST",
        body: { invite_token: inviteToken },
      });
      await refresh();
      navigate("/dashboard");
    } catch (err) {
      setAcceptError(err instanceof Error ? err.message : "Could not accept the invitation");
    } finally {
      setAccepting(false);
    }
  };

  return (
    <AuthShell
      title="Join your team"
      subtitle={user ? "Accept this invitation with your existing account." : "Finish setting up your account to join the team."}
      footer={
        <Link to={user ? "/dashboard" : "/login"} className="link-accent">
          {user ? "Back to dashboard" : "Back to sign in"}
        </Link>
      }
    >
      <Card className="relative overflow-hidden p-6 shadow-card-hover sm:p-7">
        <span className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-brand-50/80 blur-2xl dark:bg-brand-500/10" aria-hidden />
        {validating ? (
          <p className="relative text-sm text-stone-500 dark:text-stone-400">Validating invitation…</p>
        ) : validationError ? (
          <ErrorNote message={validationError} />
        ) : validation && user ? (
          <div className="relative space-y-4">
            <p className="rounded-xl bg-brand-50 px-3.5 py-3 text-sm leading-relaxed text-brand-900 ring-1 ring-inset ring-brand-600/10 dark:bg-brand-500/10 dark:text-brand-200 dark:ring-brand-400/20">
              You are signed in as <strong className="font-semibold">{user.email}</strong> and have been invited to join{" "}
              <strong className="font-semibold">{validation.team_name}</strong> as{" "}
              <strong className="font-semibold">{validation.role}</strong>
              {validation.reusable && " with a reusable code"}.
            </p>
            {acceptError && <ErrorNote message={acceptError} />}
            <Button onClick={() => void acceptExistingAccount()} loading={accepting} className="w-full">
              <ShieldCheck className="h-4 w-4" aria-hidden /> Accept invitation
            </Button>
          </div>
        ) : validation ? (
          <form onSubmit={submit} className="relative space-y-4">
            <p className="rounded-xl bg-brand-50 px-3.5 py-3 text-sm leading-relaxed text-brand-900 ring-1 ring-inset ring-brand-600/10 dark:bg-brand-500/10 dark:text-brand-200 dark:ring-brand-400/20">
              You have been invited to join <strong className="font-semibold">{validation.team_name}</strong> as{" "}
              <strong className="font-semibold">{validation.role}</strong>
              {validation.department_name && (
                <>
                  , <strong className="font-semibold">{validation.department_role ?? "volunteer"}</strong> in{" "}
                  <strong className="font-semibold">{validation.department_name}</strong>
                </>
              )}
              {validation.reusable && ". This code can be shared with other volunteers"}.
            </p>
            {error && <ErrorNote message={error} />}
            <Field label="Your name">
              <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Alex Rivera" autoComplete="name" />
            </Field>
            <Field label="Your email" hint={validation.email === "*" ? "Use the email you want to sign in with — the code is open to everyone." : undefined}>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" aria-hidden />
                <Input
                  required
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@school.edu"
                  className="pl-9"
                />
              </div>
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
            <Button type="submit" loading={loading} className="mt-1 w-full">
              Join {validation.team_name}
            </Button>
          </form>
        ) : (
          <ErrorNote message="This page needs a valid invitation link or team code (…/join?token=… or …/join?code=…)." />
        )}
      </Card>
    </AuthShell>
  );
}
