# Cloudflare deployment setup

MoveUp deploys to the existing Cloudflare Worker `moveup-web-app` from the `main` branch.

## One-time setup

The workflow is already committed at `.github/workflows/deploy-cloudflare.yml`. It builds the Vite application and deploys it with Cloudflare's official Wrangler GitHub Action.

### 1. Create a deployment-only Cloudflare API token

In the Cloudflare Dashboard:

1. Select the account that owns the `moveup-web-app` Worker.
2. Open **Manage Account → Account API tokens**.
3. Choose **Create Token**, then choose the custom **Edit Cloudflare Workers** permission template.
4. Scope the token to this account only. Do not grant unrelated account or zone permissions.
5. Create the token and copy its value once.

Do not put this token in source code, a committed file, an issue, or a chat message.

### 2. Save it as a GitHub repository secret

Open the repository's **Settings → Secrets and variables → Actions** page:

https://github.com/MoveUp-Physio/moveup-physiotherapy/settings/secrets/actions

1. Choose **New repository secret**.
2. Name it exactly `CLOUDFLARE_API_TOKEN`.
3. Paste the Cloudflare token as its value and save.

The Cloudflare account ID is already configured in the workflow, so no second secret is required.

### 3. Database settings

The workflow reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the Cloudflare KV namespace `moveup-build-settings`. To change one, edit it in Cloudflare under **Storage & databases > Workers KV**, then run the workflow again.

Both values are visible in the browser by design. Never put the Supabase secret key there. Without these values, login does not work, so the workflow stops before deploying.

### 4. Run the first deployment

Open the repository's **Actions** tab, select **Deploy MoveUp to Cloudflare Workers**, choose **Run workflow**, select `main`, and run it.

The workflow installs dependencies, runs `npm run build`, deploys the `dist` assets and Worker configuration, then checks that the live site serves the new build.

## Future deployments

Every push or merge to `main` automatically runs the same build and deployment workflow.

If the API token is missing, the workflow stops with an error and nothing is deployed.

The existing Worker secret `SUPABASE_SECRET_KEY` is not stored in GitHub. Wrangler deployments preserve existing Worker secrets unless they are explicitly deleted.

## Checks before every deployment

`.github/workflows/checks.yml` builds the app and runs all database tests on an empty Postgres 17 server with made-up people. It runs on every pull request and again before each deployment. When a check fails, nothing is deployed.

To run the database tests on your own scratch server, set `PGHOST`, `PGUSER` and `PGPASSWORD`, then run `supabase/tests/scratch/run.sh`. Never point it at the live database.

## Backup

The owner downloads one Excel file with every record of the clinic. The app asks for it from the last date of each month until it is downloaded, and it can be made on any day under Reports. To change how often the app asks, change `app_private.last_backup_day` in the database. The file has all stored columns, so records can be put back from it. It does not have photos, uploaded report files, check-in locations or passwords.
