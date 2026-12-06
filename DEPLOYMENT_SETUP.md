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

### 3. Run the first deployment

Open the repository's **Actions** tab, select **Deploy MoveUp to Cloudflare Workers**, choose **Run workflow**, select `main`, and run it.

The workflow installs dependencies, runs `npm run build`, then deploys the `dist` assets and Worker configuration.

## Future deployments

Every push or merge to `main` automatically runs the same build and deployment workflow.

If the API token has not yet been added, the production build still runs but the deployment step is safely skipped. Add the secret and manually run the workflow once.

The existing Worker secret `SUPABASE_SECRET_KEY` is not stored in GitHub. Wrangler deployments preserve existing Worker secrets unless they are explicitly deleted.
