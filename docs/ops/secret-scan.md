# Secret scanning

This repository is public. Two controls keep credentials out of it, and both use [gitleaks](https://github.com/gitleaks/gitleaks) v8.30.1 with `.gitleaks.toml` (gitleaks' default rules).

| Control | Where | What it scans | Effect |
|---|---|---|---|
| CI check | `.github/workflows/secret-scan.yml` | The commits a pull request adds, and the commits pushed to `main` | The check fails on any finding |
| Pre-commit hook | `.pre-commit-config.yaml` | The staged changes of each local commit | The commit is blocked on any finding |

The CI job downloads the gitleaks release binary, checks its SHA-256 against the value pinned in the workflow, and runs with read-only repository permissions. When you upgrade gitleaks, change the version and the checksum in the workflow (from the release's `gitleaks_<version>_checksums.txt`) and the `rev` in `.pre-commit-config.yaml` together.

## Install the pre-commit hook (once per clone)
```sh
brew install pre-commit        # or: pipx install pre-commit
pre-commit install             # from the repository root
pre-commit run gitleaks --all-files   # optional: check the working tree now
```
The hook builds gitleaks from the pinned `rev` the first time it runs. To run gitleaks by hand on staged changes:
```sh
gitleaks git --pre-commit --staged --redact --verbose .
```

## If gitleaks finds something
1. **Rotate the credential first.** Revoke or regenerate it at the provider (Supabase, Stripe, EIA, Anthropic, OpenAI, Google, AWS, ...) and update it wherever it is deployed. Once a value is pushed to a public repository, treat it as compromised. Deleting the line or the file does not make it safe: the value stays in git history, forks and caches.
2. **Then remove it from the code.** Read it from an environment variable or the platform's secret store instead.
3. **Do not paste the value** into an issue, pull request, commit message, chat or log. Refer to it by file, commit and gitleaks rule only.
4. **Do not rewrite published history** unless the repository owner decides to. Rotation is the fix; history rewriting is cleanup.
5. **False positive?** If the match is an obviously synthetic test value, add that exact string to `[allowlist]` in `.gitleaks.toml`, with a comment naming the test that uses it. Do not allowlist a path or directory, never allowlist `.env*`, and never allowlist a real credential, even a revoked one. Alternatively, mark the line with a `gitleaks:allow` comment.

## Full-history scan
The full git history was scanned once, by hand, when this check was added (December 2026). The results went to the repository owner directly and are not recorded here. The CI check scans only new commits, so findings that were already in history do not fail pull requests.

## What this does not cover
Gitleaks finds credentials. It does not detect personal data: mineral-owner names, mailing addresses, owner or account numbers, emails or phone numbers. That is controlled by the pull-request checklist (`.github/pull_request_template.md`) and the synthetic-fixture rule: fixtures, snapshots and golden files use obviously fake values only (for example `TEST OWNER A`, `100 EXAMPLE ST, TESTVILLE TX 00000`, `@example.invalid`, phone numbers `555-0100` to `555-0199`).
