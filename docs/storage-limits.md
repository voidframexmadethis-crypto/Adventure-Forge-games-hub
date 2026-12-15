# Storage and bandwidth limits for Adventure Forge

Checked on 2026-12-15 from the site hosting quota record.

## Short answer

The app has no cap on game count, catalog size, upload count, or file size.
But the current free hosting plan has fixed storage and request ceilings. So the
platform cannot give genuinely unlimited, uncapped storage on this plan.

## Current plan limits (free hosting)

These limits apply to the whole site (preview and production environments each
have their own buckets and their own quota use).

| Resource | Limit |
| --- | --- |
| Object storage (game ZIPs, app files, images, catalog JSON) | 2,000,000,000 bytes (2 GB) total |
| Site requests | 20,000 per day; 200,000 per month |
| Storage write/list operations | 5,000 per day; 50,000 per month |
| Storage read operations | 500,000 per month |
| CPU time | 1,000,000 ms per day; 10,000,000 ms per month (1,000 s per day; 10,000 s per month) |
| Database storage | 200 MB (not used by the live catalog today) |
| Cache storage | 200 MB |
| Infrequent Access storage | Not allowed on free hosting (Standard storage only) |

Bandwidth: there is no separate byte-based download allowance in the quota
record. Downloads are limited by site requests (20,000 per day, 200,000 per
month) and storage read operations (500,000 per month). Each catalog fetch and
each media file fetch counts as one request; each media file fetch also counts
as one storage read operation.

## How the limits apply to uploads

- Each saved listing writes two JSON objects (game list and public catalog), so
  each save uses two storage write operations.
- Files upload in 40 MB chunks through the Worker. Each chunk is one upload
  request and one storage write operation.
- Multipart uploads allow up to 10,000 parts, so the app's chunking could send
  a single file of about 400 GB. The 2 GB storage ceiling stops this long before
  that.
- There is no app-level limit on the number of games or listings. The catalog
  is read from object storage as one JSON object.

## What it would take to go beyond the ceiling

1. The quota record links to https://freebuff.com/plans for upgrades. That page
   lists coding-model plans only, not site storage amounts. This workspace
   cannot confirm that any plan raises the 2 GB storage ceiling. No plan was
   bought, changed, or removed.
2. Move file storage to a pay-as-you-go object store (for example S3, R2,
   Backblaze B2, or Supabase Storage). Those have no fixed total cap, but they
   need an account, keys, and billing details, and they bill per GB and per
   request.

No provider offers unlimited free storage. Every option has either a fixed
quota or metered billing. Removing the built-in storage without a replacement
would keep uploads on one device only, so visitors would not see them.
