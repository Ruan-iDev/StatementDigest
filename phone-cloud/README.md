# Flow phone on Cloudflare

This is the phone app the computer links to. It is a Cloudflare Worker plus the screens in `public/`. The computer keeps local SQLite and syncs to Supabase. The phone reads that cloud copy.

The database address stays in Cloudflare KV. The phone only receives a business code.

## Where it is

- Account: ruan@idevconsulting.dev (iDev Consulting), account id `7a38da1af0a8fe0163f585798d31c76a`
- Address: https://flow-phone.ruan-7a3.workers.dev
- Worker name: `flow-phone`
- `wrangler.toml` pins that account id so a later login cannot publish this worker to another account
- KV binding `LINKS`, namespace id `14775c2ab0f745bdb7568e1397c24234`, title `FLOW_LINKS`
- Do not rename the `ruan-7a3` workers.dev subdomain. This account already hosts the worker `infinite-letters`

The computer setting is `phone_site` in `backend/app/config.py`. Setup **v2.1.19** uses this address. Connect a new device again after installing that setup.

The Constructive Image worker and the old Fly site are not this link. The Constructive Image worker was left online.

## What the phone does

- Sign in with the same Flow username and password. Cookie `flow_phone_cloud`.
- Then choose a profile. Cookie `flow_phone_profile`. The first profile opens with the Flow sign-in. Any other profile asks for its workspace username and password.
- Lists of clients, quotes, invoices, and projects are only that profile’s.
- Add a client, and add a note on a project.
- New quote or invoice: a draft with one line. The number comes from that profile. A client invoice prefix applies when that client has the override on.

PDFs, costing, wages, travel, RFQ, and meetings are not on this phone yet.

## Run it here

```powershell
cd phone-cloud
npm install
npm run dev
```

Open the address Wrangler prints. It is not port 3000. A linked computer supplies the database URL, so a local `.dev.vars` file is optional. Do not commit `.dev.vars`.

## Publish

Wrangler must be logged in as ruan@idevconsulting.dev.

```powershell
npx wrangler whoami
npm run deploy
```

Hyperdrive is commented out in `wrangler.toml`. A linked computer sends its own Supabase URL. The phone never receives that URL.
