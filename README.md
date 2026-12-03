# Rug & Kilim listing app (v0.1)

Batch doc → checked SKU records → photos from Drive → copy-ready listings for 1stDibs, Chairish, Etsy, Amazon and Wayfair.

## What it does

1. **Import a batch doc** (Drive link or .docx upload). Every SKU's 23 fields are read straight from the Word structure, plus the reference photo embedded in the doc. Re-importing the same doc updates it.
2. **Scan Drive.** Walks `Take Pictures LIC → shoot folder → Done → SKU folder` and attaches the photos (masters, WebP copies, video) in display order.
3. **Checks before upload**, per SKU and platform:
   - doc problems: dimension mismatch (feet vs inches), notes like "Duplicate SKU!?", missing fields
   - photos: none yet → "Waiting for photos"; photo-filename size ≠ doc size → review
   - **VWJ** → blocked until a price approver (Josh) confirms the price on *Price approvals*
   - **PUP** → allowed on 1stDibs ("Price upon request"), blocked where a price is required
   - **Iran-safe wording**: Persia/Persian/Iran in marketplace text stops the SKU for review
   - already uploaded (from the doc's `1stdibs(S)` line or marked in the app) → "Uploaded"
   - A reviewer can clear a doc/photo issue with a note; everything is logged per SKU.
4. **Listing packs.** Per platform, every field ready to copy, editable (edits are saved per SKU and platform), plus a photo zip resized from the masters. The website-only book footer is never included.
5. **Mark as uploaded.** Records who uploaded what, where, and when.

## Live

- App: https://rk-listing-app.vercel.app (Vercel project `rk-listing-app`, deploys on every push to `main`)
- Database: Supabase project `rk-listing-app` (us-east-1), private schema `rk`, login role `rk_app`
- Health: `/api/health` shows whether the database and settings are reachable (no data)

## Setup

1. **Database.** Create a Supabase project (or use any Postgres 14+). Put the transaction-pooler connection string in `DATABASE_URL`, then run:
   ```
   npm install
   npm run db:migrate
   ```
2. **Google Drive access: the Drive bridge (no Google Cloud project, no JSON key).**
   A small Google Apps Script (`drive-bridge/Code.gs`) runs under the Google account that already sees the photos and answers the app's read-only requests. Set it up from **Settings → Google Drive** in the app:
   - Signed in as that account, open https://script.google.com → **New project**, paste the script (Settings has a **Copy script** button).
   - Press **Generate** in Settings, paste that token into the script in place of `PASTE_TOKEN_HERE`.
   - **Deploy → New deployment → Web app**, Execute as **Me**, Who has access **Anyone** → Authorize → paste the `/exec` URL into Settings → **Test & save**.
   The app tests the URL + token against Google before saving them (stored in `rk.app_state`). `DRIVE_BRIDGE_URL` / `DRIVE_BRIDGE_TOKEN` env vars override the saved values if set.
   The script only answers requests that carry the token, only reads, and only inside the folders in `ROOTS` (the master photo folder by default; add the batch-doc folder to import docs by link). After editing the script: **Deploy → Manage deployments → Edit → New version**, so the URL stays the same.
   *Alternative:* a Google Cloud service account (`GOOGLE_SERVICE_ACCOUNT_JSON`, folders shared to it as Viewer). The bridge wins if both are set.
3. **Environment.** Copy `.env.example` to `.env.local` and fill it in.
4. **Run.** `npm run dev` (local) or `npm run build && npm start`. Sign in with your name + the team password.

### Hosting notes
- **Vercel:** works, but uploads are capped at ~4.5 MB there, so use the **Drive link** import (batch docs are ~30 MB because of the embedded photos). Photo zips download 10+ masters of 16–22 MB each; that needs Vercel Pro (`maxDuration = 300` is set). On Hobby, use a Node host.
- **Any Node host (Railway, Render, a VPS):** both import methods work (upload limit is set to 100 MB in `next.config.ts`).

## Uploading to marketplaces

| Platform | How the Upload button works | What's needed |
|---|---|---|
| Etsy | Creates the listing through Etsy Open API v3: draft → photos (up to 20) → SKU/inventory. Drafts by default; optional "publish live". | Etsy app keystring + shared secret, then **Connect Etsy shop** (OAuth). Pick category, shipping profile and processing profile in Settings. Only vintage (20+ years) rugs: Etsy doesn't allow new items made by someone else. |
| Amazon | SP-API Listings Items: **Check with Amazon** (VALIDATION_PREVIEW, nothing saved) → **Submit** the exact same payload. Required attributes are read live from the product type schema (default `RUG`). Photos are sent as signed, expiring links. | Private SP-API app: LWA client ID/secret + refresh token, seller ID, and an approved GTIN exemption for the brand (or UPC/EANs). |
| Wayfair | Connection + test only. Product creation needs Wayfair's Product Addition API, which Wayfair enables per supplier. | Client ID/secret from Partner Home → Developer, supplier ID. |
| 1stDibs, Chairish | No public listing API. **Open & copy listing** copies the pack, downloads the photos and opens the platform's new-listing page; the VA pastes and presses Mark as uploaded. | Optional: the "new listing" page address in Settings. |

**Where the API keys go:** Settings → Marketplace connections in the app. They're encrypted (AES-256-GCM, key derived from `APP_SECRET`) in `rk.connections` and never shown again after saving. Env vars (`ETSY_KEYSTRING`, `ETSY_SHARED_SECRET`, `AMAZON_LWA_CLIENT_ID`, `AMAZON_LWA_CLIENT_SECRET`, `AMAZON_REFRESH_TOKEN`, `WAYFAIR_CLIENT_ID`, `WAYFAIR_CLIENT_SECRET`) override the saved keys if set. Never put keys in the code, GitHub, Drive or chat. Changing `APP_SECRET` means re-entering the keys. Set `ADMINS` to limit who can change connections (default: whole team).

**Upload all** (SKU page, batch page) queues every ready platform in `upload_jobs`. Etsy and Amazon jobs run from the page that queued them, one per request (Amazon: check, then submit only if the check passes). 1stDibs and Chairish jobs are taken by the **Chrome extension** (`extension/`, downloadable from Settings): it opens the platform's new-listing page in the VA's signed-in Chrome, fills fields by learned selectors or visible labels, attaches photos once, then either publishes (when "Publish automatically" is on and every field was found) or waits for the VA to publish and confirm. "Learn this form" in the extension sends the real form's field list (no values) to the app so exact selectors can be pinned. Jobs stuck running for 15 minutes go back to the queue; filled-but-unconfirmed jobs fail after 6 hours so they can be retried.

**Batch page: Refresh data / Remove batch.** *Refresh data* re-reads the batch doc from Drive (batches imported by Drive link remember it; for an uploaded file, paste the link once) and reports what was edited there, by SKU and field, plus SKUs added to or missing from the doc; edits are pulled in (field edits made in the app are kept). It then re-checks the batch's photos and lists SKUs with new or changed photos. *Remove batch* (admins) deletes the batch and its SKUs from the app, with their photo links, approvals, flag notes, edits and queued uploads; Drive and the marketplaces are untouched, upload history is kept, and it refuses while an upload is running or waiting for review.

**1stDibs Create Listing box.** Before the full form, 1stDibs asks for a category, quantity and "sell as". The extension picks the category from the rug's country (`FIRSTDIBS_CATEGORY_BY_COUNTRY` in `src/config/business.ts`, editable per install in Settings → 1stDibs), choosing a search result that names the region and "rug"/"carpet"; keeps quantity 1 with Unlimited unticked and "An individual item"; then presses Continue, which only opens the form. A country with no rule, or no matching result, leaves the box for the VA: once they press Continue the extension carries on filling by itself.

Safety: every upload goes through the same gate as the rest of the app (price confirmed, no open issues, photos), asks for confirmation, and takes a per-SKU lock so a double click or two VAs can't create two listings.

## Tests
```
npm test                                   # parser, Drive indexer, checks, builders
DATABASE_URL=postgres://... npm test       # + database flow (truncates tables! use a scratch DB)
```
Put a batch doc at `tests/fixtures/batch.docx` to run the real-doc tests (git-ignored).

## Where things live
| Path | What |
|---|---|
| `src/lib/doc/parse.ts` | Word doc → batches/SKUs (reads list levels from the XML) |
| `src/lib/doc/normalize.ts` | prices (VWJ/PUP), dimensions, status-line history, flags |
| `src/lib/drive/indexer.ts` | Drive folder walk + photo ordering |
| `src/lib/platforms/*` | Etsy / Amazon / Wayfair clients, field mapping, required-field checklists |
| `src/lib/upload.ts`, `src/app/api/upload/…` | The Upload button: gate, lock, upload, record |
| `src/lib/connections.ts`, `src/lib/secrets.ts` | Encrypted marketplace keys |
| `drive-bridge/Code.gs`, `src/lib/drive/bridge.ts`, `driver.ts` | Apps Script Drive bridge, its client, and which Drive access is used |
| `src/lib/listing/gate.ts` | the checks that decide Ready / Review / Josh / No photos / Uploaded |
| `src/lib/listing/builders.ts` | the five platform listing packs |
| `src/config/business.ts` | **rules to edit without touching code**: platform limits, Etsy shipping lines, Chairish defaults, fallback tags, Iran-safe replacements |
| `db/schema.sql` | database tables |

## Open items (next iterations)
- Iran-safe replacements: fill `TERMINOLOGY_REPLACEMENTS` once the policy wording is confirmed.
- Etsy processing/delivery times are placeholders (`ETSY_SHIPPING_LINES`).
- Chairish asks for original copy: add an AI rewrite of the description for Chairish.
- Automatic photo match: compare the doc's reference photo with photo #1 from Drive.
- API upload for Etsy, then Amazon and Wayfair once their access is approved.
- Per-person logins (Supabase Auth) to replace the shared password.
