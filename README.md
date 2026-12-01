# ProjectHandoff

Team coordination for student clubs, built around structured task handovers.
ProjectHandoff pairs a React + TypeScript frontend with a FastAPI backend that
stores structured tables in Supabase Postgres and uploaded files in each team's
own Google Drive folder (an all-in-Drive mode is still supported).

## Repository layout

- `ProjectHandoff/backend` — FastAPI API, auth, workflow and Supabase/Drive storage
- `ProjectHandoff/frontend` — React + Vite UI
- `ProjectHandoff/tests` — pytest suite
- `ProjectHandoff/README.md` — setup, Google Drive configuration and usage guide

## Quick start

See [`ProjectHandoff/README.md`](ProjectHandoff/README.md) for prerequisites,
Google Drive setup, running the backend and frontend, and the full user guide.

## Automatic issue fixes

`.github/workflows/claude-fix-issue.yml` turns a GitHub issue into a reviewed pull request without manual coding:

1. **Trigger** — a maintainer adds the `claude-fix` label to any issue, or someone files a bug using the bug-report template (it applies `bug` + `claude-fix` automatically).
2. **Investigate** — Claude Code reads the issue, reproduces/locates the defect, and makes the smallest safe fix. Issue text is treated as untrusted data and passed to the agent through a file, never interpolated into shell code.
3. **Verify** — the workflow runs `pytest tests -q` and `npm run check`. If either fails, it comments the failure and opens **no** PR.
4. **Propose** — on success it pushes `claude/fix-issue-<n>` and opens a pull request that closes the issue. Nothing is merged automatically; a human reviews every diff.

### One-time setup

1. Add the repository secret **`ANTHROPIC_API_KEY`** (Settings → Secrets and variables → Actions).
2. Create the labels used by the templates (once):
   ```bash
   gh label create bug --color d73a4a
   gh label create claude-fix --color 5319e7 --description "Let Claude investigate and propose a fix"
   gh label create enhancement --color a2eeef
   gh label create needs-human --color fbca04
   ```
3. Make sure Actions are allowed to create pull requests (Settings → Actions → General → Workflow permissions → *Read and write permissions*).

**Using a gateway such as cc-switch:** if your key does not come from `console.anthropic.com`, set the endpoint and auth token instead:
```bash
gh variable set ANTHROPIC_BASE_URL --repo OWNER/REPO   # e.g. https://your-gateway.example.com
gh secret set ANTHROPIC_AUTH_TOKEN --repo OWNER/REPO   # the gateway key
# optional, if the gateway expects a specific model id:
gh variable set CLAUDE_MODEL --repo OWNER/REPO
```
The workflow passes `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` to the CLI; an empty value is ignored. The gateway must speak the **Anthropic Messages API** — an OpenAI-only endpoint will not work.

**Activation note:** GitHub runs `issues` workflows from the repository's **default branch**. These files must be on `main` (this repository) before the bot reacts — a feature branch is not enough. The application itself currently lives on `feature/projecthandoff`, so the workflow checks that branch out and opens PRs against it; set a repository variable **`APP_BRANCH`** when the app moves to another branch. For the public `projecthandoff` remote, whose default branch is `projecthandoff`, copy the same `.github` directory there and set `APP_BRANCH` to `projecthandoff`.

### Guardrails and cost

- Only labelled issues run, so random drive-by issues cannot start a job.
- The agent cannot see repository secrets beyond the Anthropic key; `.env`, `.tokens`, `.cache` and `dist` are gitignored and scrubbed before commit.
- The agent is instructed not to edit workflows, secrets, or unrelated code, and every change lands as a PR for human review.
- A run is capped at 40 turns / 40 minutes. Use the `claude-fix` label deliberately; each run spends Anthropic API tokens.
