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
2. **Google Drive access (read-only).**
   - Google Cloud console → create a project → enable **Google Drive API**.
   - IAM → Service accounts → create one → Keys → add JSON key.
   - Put the JSON (or its base64) in `GOOGLE_SERVICE_ACCOUNT_JSON`.
   - In Drive, share the **Take Pictures LIC** folder, and the folder holding the batch docs, with the service account's email as **Viewer**.
3. **Environment.** Copy `.env.example` to `.env.local` and fill it in.
4. **Run.** `npm run dev` (local) or `npm run build && npm start`. Sign in with your name + the team password.

### Hosting notes
- **Vercel:** works, but uploads are capped at ~4.5 MB there, so use the **Drive link** import (batch docs are ~30 MB because of the embedded photos). Photo zips download 10+ masters of 16–22 MB each; that needs Vercel Pro (`maxDuration = 300` is set). On Hobby, use a Node host.
- **Any Node host (Railway, Render, a VPS):** both import methods work (upload limit is set to 100 MB in `next.config.ts`).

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
