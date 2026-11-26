# Prop Tech Cambodia

A trilingual property marketplace for Cambodia. The Cloudflare Worker serves the installable web app and its API from the same origin. Listings and accounts are stored in D1.

## Run locally

1. Install Node.js and run `npm install`.
2. Create an ignored `.dev.vars` file with a randomly generated `JWT_SECRET` of at least 32 characters.
3. Initialize the local database with `npx wrangler d1 execute DB --local --file=worker/schema.sql`.
4. Run `npm run dev` and open the URL Wrangler prints.

## Deploy

The production account and D1 and KV bindings are defined in `wrangler.toml`. For a fresh database, initialize it with `npx wrangler d1 execute DB --remote --file=worker/schema.sql`. Store the production signing key through Wrangler as a Worker secret. Run `npm run deploy` to publish the API and static assets.

Photo uploads require R2 to be enabled on the Cloudflare account. Create the `prop-tech-images` bucket, uncomment the `BUCKET` binding in `wrangler.toml`, and deploy again. Listings can be published without photos.

Account signup supports owner and agent roles. Email and phone verification require a separate delivery integration. The production database starts empty.
