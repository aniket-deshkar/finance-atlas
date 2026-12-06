# API rate limits

The API applies a shared fixed-window limit in Firestore before route handlers run. The current ceilings are 90 requests per minute per direct peer across ordinary API routes, 4 per minute for market quotes, and 10 per minute for desktop pairing exchange. `/health` and `/healthz` are not counted. AI spending limits and the five-per-day analysis quota remain separate controls.

The counter store writes a keyed HMAC digest, count and expiry timestamps only. It never stores the raw peer address, forwarded address headers, authorization token, request body, financial facts or prompts. Fastify proxy trust remains disabled; callers cannot choose the peer key through `X-Forwarded-For`. Firestore TTL cleanup is asynchronous; the request window is enforced in code and does not depend on cleanup timing.

## Configure a project

Set `$atlasProject` to the Firebase/Google Cloud project and `$atlasApiAccount` to its dedicated API runtime identity (`atlas-api@$atlasProject.iam.gserviceaccount.com`). Enable the default Firestore database first. Create a random 256-bit key without printing or committing it:

```powershell
$atlasProject = 'your-google-cloud-project'
$atlasApiAccount = "atlas-api@$atlasProject.iam.gserviceaccount.com"
$rateLimitSecretFile = Join-Path $env:TEMP 'atlas-rate-limit-hmac.txt'
try {
  $rateLimitSecret = (& node.exe -p "require('node:crypto').randomBytes(32).toString('base64url')").Trim()
  [System.IO.File]::WriteAllText($rateLimitSecretFile, $rateLimitSecret)
  gcloud.cmd secrets create atlas-rate-limit-hmac --project $atlasProject --replication-policy automatic
  gcloud.cmd secrets versions add atlas-rate-limit-hmac --project $atlasProject --data-file $rateLimitSecretFile
  gcloud.cmd secrets add-iam-policy-binding atlas-rate-limit-hmac --project $atlasProject --member "serviceAccount:$atlasApiAccount" --role roles/secretmanager.secretAccessor
}
finally {
  Remove-Item -LiteralPath $rateLimitSecretFile -Force -ErrorAction SilentlyContinue
  $rateLimitSecret = $null
}
```

Enable TTL for `expiresAt` on the limiter collection group and confirm it becomes `ACTIVE`:

```powershell
gcloud.cmd firestore fields ttls update expiresAt --collection-group atlasRateLimits --enable-ttl --project $atlasProject
gcloud.cmd firestore fields ttls list --collection-group atlasRateLimits --project $atlasProject
```

Deploy a new API revision with Secret Manager version 1 pinned. This preserves the service's other environment variables and secrets:

```powershell
gcloud.cmd run services update finance-atlas-api --project $atlasProject --region asia-south1 --update-secrets 'ATLAS_RATE_LIMIT_SECRET=atlas-rate-limit-hmac:1'
```

The API service account needs Secret Manager Secret Accessor on this one secret and the Firestore permissions it already uses for encrypted vault and AI usage records. Do not grant the deployer or worker access to the HMAC secret. The API fails startup if the secret is missing or is not canonical base64url for exactly 32 bytes. If the limiter database is unavailable after startup, limited routes fail closed with a generic `503`; the health probes remain available.

## Staging release

Before running `.github/workflows/deploy-staging.yml`, create the same secret and TTL field in the isolated staging project, using its own independent key and `atlas-api@STAGING_PROJECT.iam.gserviceaccount.com`. The release workflow pins secret version 1 and deploys the API with that dedicated service identity. Never reuse the production HMAC key in staging.

## Rotation and rollback

Create a new Secret Manager version with another random 256-bit key, update the Cloud Run secret reference to that numeric version, and wait for the new revision to become ready. Key rotation creates new counter IDs, so perform it after the longest configured request window has elapsed. Old counter documents expire through TTL. To roll back an API revision, restore the prior Cloud Run revision and its pinned secret version together. The earlier revision retains its in-process limiter; it does not read or modify vault data through the counter collection.

Each limited request adds a Firestore transaction and its corresponding read/write charges. Monitor API latency and Firestore usage during rollout. Requests sharing a direct Google proxy address also share a quota; forwarding headers are intentionally ignored to prevent spoofed-address bypass.
