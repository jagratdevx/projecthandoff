import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../state/AuthContext";
import { AuthShell } from "../components/AuthShell";
import { Button, Card, ErrorNote, Field, Input } from "../components/ui";

interface ValidateResponse {
  team_name: string;
  team_id: string;
  role: string;
  email: string;
  department_id?: string;
  department_name?: string;
  department_role?: string;
}

export function JoinTeam() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const { register, user, refresh } = useAuth();
  const navigate = useNavigate();

  const [validation, setValidation] = useState<ValidateResponse | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [validating, setValidating] = useState(!!token);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checked, setChecked] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  if (token && !checked) {
    setChecked(true);
    api<ValidateResponse>(`/api/invitations/validate?token=${encodeURIComponent(token)}`, { skipAuth: true })
      .then((data) => {
        setValidation(data);
        setName(data.email);
      })
      .catch((err) => setValidationError(err instanceof Error ? err.message : "Invalid invitation"))
      .finally(() => setValidating(false));
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await register(validation?.email ?? name, validation?.email ?? name, password, token);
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
        body: { invite_token: token },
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
      subtitle={user ? "Accept this invitation with your existing account." : "Finish setting up your account to accept the invitation."}
      footer={
        <Link to={user ? "/dashboard" : "/login"} className="link-accent">
          {user ? "Back to dashboard" : "Back to sign in"}
        </Link>
      }
    >
      <Card className="p-6 shadow-card-hover sm:p-7">
        {validating ? (
          <p className="text-sm text-stone-500 dark:text-stone-400">Validating invitation…</p>
        ) : validationError ? (
          <ErrorNote message={validationError} />
        ) : validation && user ? (
          <div className="space-y-4">
            <p className="rounded-xl bg-brand-50 px-3.5 py-3 text-sm leading-relaxed text-brand-900 ring-1 ring-inset ring-brand-600/10 dark:bg-brand-500/10 dark:text-brand-200 dark:ring-brand-400/20">
              You are signed in as <strong className="font-semibold">{user.email}</strong> and have been invited to join{" "}
              <strong className="font-semibold">{validation.team_name}</strong> as{" "}
              <strong className="font-semibold">{validation.role}</strong>.
            </p>
            {acceptError && <ErrorNote message={acceptError} />}
            <Button onClick={() => void acceptExistingAccount()} loading={accepting} className="w-full">
              Accept invitation
            </Button>
          </div>
        ) : validation ? (
          <form onSubmit={submit} className="space-y-4">
            <p className="rounded-xl bg-brand-50 px-3.5 py-3 text-sm leading-relaxed text-brand-900 ring-1 ring-inset ring-brand-600/10 dark:bg-brand-500/10 dark:text-brand-200 dark:ring-brand-400/20">
              You have been invited to join <strong className="font-semibold">{validation.team_name}</strong> as{" "}
              <strong className="font-semibold">{validation.role}</strong>
              {validation.department_name && (
                <>
                  , <strong className="font-semibold">{validation.department_role ?? "volunteer"}</strong> in{" "}
                  <strong className="font-semibold">{validation.department_name}</strong>
                </>
              )}{" "}
              with the email <strong className="font-semibold">{validation.email}</strong>.
            </p>
            {error && <ErrorNote message={error} />}
            <Field label="Your name">
              <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Alex Rivera" />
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
          <ErrorNote message="This page needs a valid invitation link (…/join?token=…)." />
        )}
      </Card>
    </AuthShell>
  );
}
