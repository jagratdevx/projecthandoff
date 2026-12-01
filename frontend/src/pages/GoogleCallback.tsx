import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import type { User } from "../api/types";
import { useAuth } from "../state/AuthContext";
import { AuthShell } from "../components/AuthShell";
import { Card, ErrorNote, Spinner } from "../components/ui";
import { consumeGoogleNonce } from "../lib/google";

/**
 * Landing point for the Google implicit flow. The id_token arrives in the URL
 * fragment, so this route lives outside AuthGate: it is what signs a new user in.
 */
export function GoogleCallback() {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    void (async () => {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const query = new URLSearchParams(window.location.search);
      const idToken = hash.get("id_token") ?? query.get("id_token");
      const oauthError = hash.get("error") ?? query.get("error");
      const oauthDescription = hash.get("error_description") ?? query.get("error_description");

      // Drop the fragment so a refresh cannot replay the one-time token.
      if (window.location.hash) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }

      if (oauthError) {
        setError(oauthDescription || "Google sign-in was cancelled before it finished.");
        return;
      }
      if (!idToken) {
        setError("Google did not return a sign-in token. Please try again.");
        return;
      }

      const nonce = consumeGoogleNonce();
      if (!nonce) {
        setError("This sign-in link has expired. Start again from the sign-in page.");
        return;
      }

      try {
        const data = await api<{ token: string; user: User }>("/api/auth/google", {
          method: "POST",
          body: { id_token: idToken, nonce },
          skipAuth: true,
        });
        await setSession(data.token, data.user);
        navigate("/dashboard", { replace: true });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not complete Google sign-in.");
      }
    })();
  }, [navigate, setSession]);

  return (
    <AuthShell title="Finishing sign-in" subtitle="Connecting your Google account to ProjectHandoff.">
      <Card className="p-6 shadow-card-hover sm:p-7">
        <div aria-live="polite">
          {error ? (
            <div className="space-y-4">
              <ErrorNote message={error} />
              <Link to="/login" className="link-accent inline-flex min-h-11 items-center">
                Back to sign in
              </Link>
            </div>
          ) : (
            <div className="flex items-center gap-3 text-sm text-stone-600 dark:text-stone-300" role="status">
              <Spinner className="h-5 w-5" />
              Signing you in with Google…
            </div>
          )}
        </div>
      </Card>
    </AuthShell>
  );
}
