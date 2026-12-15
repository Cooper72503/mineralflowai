# Phase 0 P0-B: deleting the deployed `trrc-dd-execute` edge function

For Cooper. Claude Code did not delete, call or inspect the deployed function and did not run the Supabase CLI against
any project. P0-B removes the function from the repository only.

## Why

`supabase/functions/trrc-dd-execute` ran service-role work for any caller that sent a non-empty `run_id`, with CORS
open to every origin. Nothing in `frontend/`, `worker/` or `scripts/` calls it: the DigitalOcean worker polls for
pending runs itself, and `/api/trrc/due-diligence/[runId]/execute` only re-confirms a run is pending. Removing the
code from the repo does not remove the copy deployed to Supabase, so it still has to be deleted there.

## When

After the P0-B frontend is deployed and serving traffic (see `docs/ops/phase0-deploy-order.md`). Nothing in the app
depends on the function, so the order relative to the migrations does not matter, but do it in the same release.

## 1. See whether it is deployed

Either:

- Dashboard: the project, then **Edge Functions**. Look for `trrc-dd-execute` in the list.
- CLI, from any directory, logged in with `supabase login`:

  ```bash
  supabase functions list --project-ref <project-ref>
  ```

  `<project-ref>` is the id in the project's dashboard URL (`https://supabase.com/dashboard/project/<project-ref>`).
  If `trrc-dd-execute` is not in the output, it is not deployed and there is nothing to delete.

## 2. Delete it

Either:

- Dashboard: **Edge Functions**, open `trrc-dd-execute`, then **Delete function** (at the bottom of the function's Details tab).
- CLI:

  ```bash
  supabase functions delete trrc-dd-execute --project-ref <project-ref>
  ```

This deletes only that function. It does not touch the database, other functions or secrets.

Optional clean-up once it is gone: the function read `APP_URL` and `TRRC_EWA_PROXY_SECRET` from the project's
Edge Function secrets (dashboard: **Edge Functions**, then **Secrets**, or `supabase secrets list --project-ref
<project-ref>`). Nothing else in the repo reads Edge Function secrets. Remove them there only if no other function
uses them. Keep `TRRC_EWA_PROXY_SECRET` in Vercel: `/api/trrc/ewa-proxy` still checks it (an unset value makes that
route answer 503).

## 3. Check that its URL no longer answers

Use a GET with the project's public anon key (the same `NEXT_PUBLIC_SUPABASE_ANON_KEY` the browser already has),
read from your shell environment so it is not typed into the command line:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  -H "Authorization: Bearer $NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  https://<project-ref>.supabase.co/functions/v1/trrc-dd-execute
```

- `404` (body "Requested function was not found"): deleted. This is the expected result.
- `405`: the function is still deployed (it answers "Method not allowed" to anything but POST). A GET never starts
  any work.
- `401`: the gateway rejected the key before routing, so this proves nothing; check the key and retry.

Then run `supabase functions list --project-ref <project-ref>` once more and confirm `trrc-dd-execute` is absent.

## If it must stay

Do not redeploy it as it was. It would need a shared-secret header compared in constant time, CORS limited to the
app's origin, and a test for both, before it goes back.
