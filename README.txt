MOVEUP CLOUDFLARE PREVIEW FIX

Root cause verified from Cloudflare build 5da2dc24-0810-4f85-9f0c-d081701d64db:
`npm run build` succeeded. `npx wrangler preview` then failed because wrangler.jsonc had no `previews` block.

Files:
- wrangler.jsonc: complete replacement config with the safe Preview settings added.
- wrangler-preview-fix.patch: minimal unified patch to apply to the existing file.

The Preview is intentionally isolated:
- SUPABASE_URL is set to https://preview.invalid, not the live Supabase project.
- The Preview booking rate limiter uses namespace 2026121401 instead of the production namespace 1001.
- Production settings are otherwise unchanged.

Apply using GitHub:
1. Open the repository, select branch `pre-sale-hardening-2026-12-08`.
2. Open `wrangler.jsonc` and click the pencil (Edit) icon.
3. Replace the whole file with the contents of `wrangler.jsonc` in this folder.
4. Commit directly to `pre-sale-hardening-2026-12-08` with message: `Add isolated Cloudflare preview configuration`.

This should trigger the branch's Cloudflare Preview build. It does not merge the PR or deploy production.

Important: the Preview's `/api/bookings` endpoint is intentionally not connected to the live Supabase database. Its UI can be inspected, but booking submissions should fail closed until a dedicated test Supabase project is configured for Preview.
