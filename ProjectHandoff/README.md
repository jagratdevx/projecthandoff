# Compatibility shim — do not add code here

The application was flattened to the repository root. These symlinks exist only
so older deployment scripts and systemd units that still reference
`ProjectHandoff/backend` or `ProjectHandoff/frontend` keep working:

```
ProjectHandoff/backend  -> ../backend
ProjectHandoff/frontend -> ../frontend
ProjectHandoff/scripts  -> ../scripts
```

New scripts should use `backend/`, `frontend/` and `scripts/` at the
repository root. See the top-level `README.md`.
