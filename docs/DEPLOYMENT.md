# Deployment

Target: `invoice.michaelsharan.com` on Cloudflare Workers.

## Status on 2026-12-31: not deployed

The build and a deployment dry run succeeded. A real deployment was attempted from the development environment and stopped at the static file upload with `401 Unauthorized`. No Worker or domain was created. The likely cause is that environment's proxy, which replaces the short-lived upload token Wrangler uses. The available credential also had no access to D1 or DNS. Workers AI access was added later for the benchmark.

Deploy from your own computer to avoid both limits.

## Option A: public demonstration only

No database, AI or secret is needed.

```sh
npm ci
npx wrangler login
npm run deploy:demo
```

Wrangler creates the domain and certificate. **If it says a DNS record already exists for `invoice`, stop and check what uses it before agreeing to replace it.**

Then check:

1. `https://invoice.michaelsharan.com` opens and **Run the demonstration** lists 14 invoices.
2. `https://invoice.michaelsharan.com/api/invoices` returns `503`, confirming the private API is off.
3. No **Owner sign-in** link appears. This build leaves out the private workspace.

## Option B: demonstration and private workspace

It replaces option A at the same address.

Workers AI needs no key: the `AI` binding in `wrangler.jsonc` uses your account's free allowance. Anthropic is optional; see [Configuration](CONFIGURATION.md).

1. Create the database:

   ```sh
   npx wrangler d1 create invoice-intelligence
   ```

2. Copy the `database_id` it prints into `wrangler.jsonc`, replacing the zeros.
3. Deploy. This also creates the tables:

   ```sh
   npm run deploy
   ```

4. Add the access key:

   ```sh
   npx wrangler secret put OWNER_ACCESS_KEY --env=""
   ```

5. Open `/workspace`, sign in and process one **synthetic** sample from `public/samples/`.
6. Signed out, confirm `/api/invoices` returns `401`.

Until step 4 is complete, the workspace stays closed.

## Deploying with an API token

The token needs Workers Scripts: Edit, D1: Edit, Workers AI: Read and Edit, and for the `michaelsharan.com` zone, Workers Routes: Edit and DNS: Edit.

## Undo

- Previous version: `npx wrangler rollback`
- Lock everyone out: replace `OWNER_ACCESS_KEY`. This ends all sessions.
- Remove completely: delete the `invoice-intelligence` Worker and D1 database in the Cloudflare dashboard. Deleting the database permanently deletes its invoices.
