import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, KeyRound } from "lucide-react";
import { api } from "../api/client";
import type { InvitationValidation } from "../api/types";
import { useAuth } from "../state/AuthContext";
import { AuthShell } from "../components/AuthShell";
import { Button, Card, ErrorNote, Field, Input } from "../components/ui";

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checkingCode, setCheckingCode] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
      navigate("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setLoading(false);
    }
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
        <form onSubmit={submit} className="space-y-4">
          {error && <ErrorNote message={error} />}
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
          <Button type="submit" loading={loading} className="mt-1 w-full">
            Sign in <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        </form>
      </Card>

      <div className="relative my-6 flex items-center gap-3">
        <span className="h-px flex-1 bg-stone-200 dark:bg-stone-800" aria-hidden />
        <span className="font-serif text-sm italic text-stone-400 dark:text-stone-500">or join the team</span>
        <span className="h-px flex-1 bg-stone-200 dark:bg-stone-800" aria-hidden />
      </div>

      <Card className="relative overflow-hidden p-6 sm:p-7">
        <span className="absolute right-0 top-0 h-20 w-20 rounded-bl-[3rem] bg-brand-50/80 dark:bg-brand-500/10" aria-hidden />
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
          {codeError && <ErrorNote message={codeError} />}
        </form>
      </Card>
    </AuthShell>
  );
}
