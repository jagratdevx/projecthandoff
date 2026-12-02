"""One-command, cross-platform configuration for ProjectHandoff.

Works on macOS, Linux and Windows with nothing but Python 3 (already required
by the backend). It creates ``.env`` from ``.env.example`` when missing,
prompts for the few values a developer must provide, keeps secrets out of the
terminal, and can verify the Supabase connection.

Usage
-----
    python scripts/setup_env.py                 # interactive
    python scripts/setup_env.py --yes           # accept current/default values
    python scripts/setup_env.py \
        --supabase-url https://xxxx.supabase.co \
        --supabase-service-key sb_secret_... \
        --google-client-id ....apps.googleusercontent.com \
        --google-client-secret GOCSPX-...
    python scripts/setup_env.py --check         # verify the Supabase table

Nothing here is sent anywhere except the optional ``--check`` request to your
own Supabase project. Secrets are never printed back.
"""

from __future__ import annotations

import argparse
import getpass
import json
import re
import secrets
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = ROOT / ".env"
EXAMPLE_PATH = ROOT / ".env.example"

# key -> (prompt, secret?)
FIELDS = {
    "PH_SUPABASE_URL": ("Supabase Project URL (https://xxxx.supabase.co)", False),
    "PH_SUPABASE_SERVICE_KEY": ("Supabase secret key (sb_secret_... or service_role)", True),
    "PH_GOOGLE_CLIENT_ID": ("Google OAuth client ID (used for sign-in AND Drive)", False),
    "PH_GOOGLE_CLIENT_SECRET": ("Google OAuth client secret", True),
    "PH_SMTP_HOST": ("SMTP host (blank = show verification codes instead of emailing)", False),
    "PH_SMTP_PORT": ("SMTP port", False),
    "PH_SMTP_USERNAME": ("SMTP username", False),
    "PH_SMTP_PASSWORD": ("SMTP password / app password", True),
    "PH_SMTP_FROM": ("From address for verification emails", False),
}


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^([A-Z0-9_]+)=(.*)$", line)
        if match:
            values[match.group(1)] = match.group(2).strip().strip('"')
    return values


def write_env(path: Path, updates: dict[str, str]) -> None:
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    seen: set[str] = set()
    out: list[str] = []
    for line in lines:
        match = re.match(r"^([A-Z0-9_]+)=", line)
        if match and match.group(1) in updates:
            key = match.group(1)
            out.append(f"{key}={updates[key]}")
            seen.add(key)
        else:
            out.append(line)
    for key, value in updates.items():
        if key not in seen:
            out.append(f"{key}={value}")
    path.write_text("\n".join(out).rstrip() + "\n", encoding="utf-8")


def mask(value: str) -> str:
    if not value:
        return "(empty)"
    if len(value) <= 10:
        return "***"
    return value[:8] + "…" + value[-4:]


def ask(label: str, current: str, secret: bool, accept_defaults: bool) -> str:
    if accept_defaults:
        return current
    suffix = f" [{mask(current)}]" if current else ""
    prompt = f"{label}{suffix}: "
    try:
        answer = getpass.getpass(prompt) if secret else input(prompt)
    except (EOFError, KeyboardInterrupt):
        print()
        return current
    answer = answer.strip()
    return answer or current


def check_supabase(url: str, key: str) -> bool:
    if not url or not key:
        print("! --check needs PH_SUPABASE_URL and PH_SUPABASE_SERVICE_KEY")
        return False
    endpoint = url.rstrip("/") + "/rest/v1/ph_files?select=path&limit=1"
    request = urllib.request.Request(
        endpoint,
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    # macOS system Python often lacks a CA bundle; prefer certifi when present
    # (the backend venv ships it) and fall back to the platform store.
    context = None
    try:
        import ssl

        try:
            import certifi

            context = ssl.create_default_context(cafile=certifi.where())
        except ImportError:
            context = ssl.create_default_context()
    except ImportError:
        context = None
    try:
        with urllib.request.urlopen(request, timeout=15, context=context) as response:
            body = response.read(200).decode("utf-8", "replace")
        print(f"OK  Supabase responded {response.status}: {body or '[]'}")
        return True
    except urllib.error.HTTPError as exc:
        detail = exc.read(300).decode("utf-8", "replace")
        hint = " (use the secret/service_role key)" if exc.code in (401, 403) else ""
        print(f"!   Supabase returned {exc.code}{hint}: {detail}")
    except urllib.error.URLError as exc:
        reason = str(exc.reason)
        if "CERTIFICATE_VERIFY_FAILED" in reason:
            print("!   TLS certificate check failed. Run this with the backend venv Python:")
            print("      backend/.venv/bin/python scripts/setup_env.py --check")
            print("    (Windows: backend\\.venv\\Scripts\\python.exe scripts\\setup_env.py --check)")
        else:
            print(f"!   Could not reach Supabase: {reason}")
    except OSError as exc:
        print(f"!   Network error: {exc}")
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="Configure ProjectHandoff's .env in one command.")
    parser.add_argument("--yes", action="store_true", help="keep existing/default values without prompting")
    parser.add_argument("--check", action="store_true", help="verify the Supabase connection and exit")
    for key in FIELDS:
        parser.add_argument("--" + key.lower().replace("ph_", "").replace("_", "-"), dest=key, default=None)
    parser.add_argument(
        "--storage-mode",
        default=None,
        choices=["auto", "supabase", "drive", "local"],
        help="force a storage mode (default: supabase when Supabase is configured)",
    )
    parser.add_argument("--frontend-url", default=None, help="public URL of the React app")
    parser.add_argument("--api-url", default=None, help="public URL of this backend (used for Drive OAuth)")
    parser.add_argument("--cors-origins", default=None, help="comma-separated allowed origins")
    parser.add_argument("--log-viewer", default=None, choices=["true", "false"], help="serve /logs")
    args = parser.parse_args()

    current = read_env(ENV_PATH)
    if args.check:
        return 0 if check_supabase(current.get("PH_SUPABASE_URL", ""), current.get("PH_SUPABASE_SERVICE_KEY", "")) else 1

    if not ENV_PATH.exists():
        if not EXAMPLE_PATH.exists():
            print(f"! {EXAMPLE_PATH} is missing; cannot create .env")
            return 1
        ENV_PATH.write_text(EXAMPLE_PATH.read_text(encoding="utf-8"), encoding="utf-8")
        print(f"Created {ENV_PATH.name} from {EXAMPLE_PATH.name}")

    updates: dict[str, str] = {}
    for key, (label, secret) in FIELDS.items():
        explicit = getattr(args, key, None)
        value = explicit if explicit is not None else ask(label, current.get(key, ""), secret, args.yes)
        updates[key] = value.strip()

    # A stable signing secret is required; replace the placeholder or generate.
    secret_key = current.get("PH_SECRET_KEY", "")
    if not secret_key or "change-me" in secret_key or "insecure" in secret_key:
        updates["PH_SECRET_KEY"] = secrets.token_urlsafe(48)
        print("Generated a new PH_SECRET_KEY")

    mode = args.storage_mode
    if not mode:
        mode = "supabase" if updates["PH_SUPABASE_URL"] and updates["PH_SUPABASE_SERVICE_KEY"] else current.get("PH_STORAGE_MODE", "auto")
    updates["PH_STORAGE_MODE"] = mode
    updates["PH_SUPABASE_FILES_TABLE"] = current.get("PH_SUPABASE_FILES_TABLE", "ph_files") or "ph_files"
    if mode == "local":
        updates["PH_ALLOW_LOCAL_STORAGE"] = "true"

    if args.frontend_url:
        updates["PH_FRONTEND_URL"] = args.frontend_url.rstrip("/")
        if not args.cors_origins:
            updates["PH_CORS_ORIGINS"] = updates["PH_FRONTEND_URL"]
    if args.cors_origins:
        updates["PH_CORS_ORIGINS"] = args.cors_origins
    if args.api_url:
        api_url = args.api_url.rstrip("/")
        updates["PH_GOOGLE_OAUTH_REDIRECT_URI"] = f"{api_url}/api/drive/oauth/callback"
    if args.log_viewer:
        updates["PH_LOG_VIEWER"] = args.log_viewer

    write_env(ENV_PATH, updates)
    print(f"\nWrote {ENV_PATH}")
    for key in ("PH_STORAGE_MODE", "PH_SUPABASE_URL", "PH_GOOGLE_CLIENT_ID", "PH_SMTP_HOST"):
        print(f"  {key}={updates.get(key, current.get(key, '')) or '(empty)'}")
    print(f"  PH_SUPABASE_SERVICE_KEY={mask(updates.get('PH_SUPABASE_SERVICE_KEY', ''))}")
    print(f"  PH_GOOGLE_CLIENT_SECRET={mask(updates.get('PH_GOOGLE_CLIENT_SECRET', ''))}")

    if updates["PH_SUPABASE_URL"] and updates["PH_SUPABASE_SERVICE_KEY"]:
        print("\nSupabase is configured. Run the migration once in the SQL editor:")
        print("  backend/supabase/migrations/0001_ph_files.sql")
        print("Then verify with:  python scripts/setup_env.py --check")
    if not updates["PH_GOOGLE_CLIENT_ID"]:
        print("\nGoogle sign-in stays hidden until PH_GOOGLE_CLIENT_ID is set.")
        print("Redirect URIs to register: http://localhost:5173/auth/google,")
        print("  http://localhost:8000/api/drive/oauth/callback,")
        print("  http://localhost:8000/api/teams/drive/oauth/callback")
    if not updates["PH_SMTP_HOST"]:
        print("No SMTP configured: verification codes are shown on screen in development.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
