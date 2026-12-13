# Contributing

## Workflow

1. Create a branch from `main` (`feat/...`, `fix/...`, `docs/...`).
2. Keep changes focused and add or update tests in `backend/test/`.
3. Run the checks below, then open a pull request using the template.

## Backend checks

```bash
cd backend
npm install
npm run typecheck
npm test
```

## Database migrations

- Add a new numbered file in `backend/migrations/`; never edit a migration that has already been applied.
- Use `IF NOT EXISTS` where practical and keep migrations idempotent.
- `0006_*` has two historical files; leave both untouched.

## Commit messages

Use short imperative subjects, e.g. `Fix approval write for GitHub branches`.

## Security

Read [SECURITY.md](SECURITY.md) before touching authentication, keys or approvals.
