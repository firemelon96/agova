# ADR-0018: Images stored on Cloudflare R2, trip photos first

- Status: Accepted
- Date: 2026-12-13
- Decision owner: Product owner (decisions of 2026-12-13)

## Context

Trips and websites have no images (ADR-0017 decision 5 left "storage service, file checks and
limits" for later). The accepted desktop trip page has a photo collage that waits on them. The
SAD named Cloudinary as the initial media choice "if service images are needed" (§8). Before the
first upload, the owner asked for a cheaper option, such as building the upload ourselves on a
storage bucket.

## Decision drivers

- Cost during the pilot and after it; reading a popular trip page should not cost more.
- Hosting is not confirmed (PD-007): storage must not tie the photos to one server.
- Safe handling of untrusted files: type checks by content, size limits, no location data kept.
- Tenant isolation: a business only uses and manages its own images.
- Few new services and dependencies (CLAUDE.md rule 13).

## Options considered

Prices checked 2026-12-13.

### Option A: Cloudinary

Benefits: resizing, formats and delivery from its network with the least code; a free plan of 25
credits a month that may be used in production.
Trade-offs: past the free plan, the self-service Plus plan is $89 a month; a third-party service
holding every image.

### Option B: Cloudflare R2, with our own upload

Benefits: 10 GB stored free, then $0.015 per GB a month, and no charge for downloads; S3
compatible; works with any host; Cloudflare is already the recommended edge (SAD §8).
Trade-offs: we build the upload, the checks and one resize; Next.js resizes for each screen.

### Option C: Backblaze B2, with our own upload

Benefits: 10 GB free, then $6.95 per TB a month.
Trade-offs: downloads are free only up to three times what is stored; otherwise as option B.

### Option D: the server's own disk

Benefits: no cost and no account.
Trade-offs: backups to build, no CDN, and the photos tied to one server before hosting is chosen.

## Decision

**Option B** (owner decision, 2026-12-13), in this design:

1. **Storage.** One private-by-default R2 bucket whose objects are served from a public Kumpas
   media address (for example `media.<domain>`). Each object has a random key; nothing in the key
   names the business or the file.
2. **Upload through the API.** Owners and admins upload one file per request to the API, which
   checks it and stores it; the browser never writes to the bucket. A browser-signed direct
   upload cannot limit the size as reliably and would trust what the browser sends.
3. **Limits** (owner decision): at most 10 MB a file; JPEG, PNG or WebP, decided by the file's
   content, not its name or the browser's type; at most 10 photos a trip.
4. **One clean copy.** The API decodes the image and stores a new copy, WebP, at most 2,000 px on
   the long side. The copy keeps no metadata (no GPS location) and nothing hidden in the
   original file. The original is not kept. Next.js resizes the copy for each screen.
5. **Records.** An `Image` row per stored object, belonging to one organization: its key, width,
   height, size and who uploaded it. A trip's photos are an ordered list of the business's own
   images. The API checks the organization on every call and on every image it is given.
6. **Removal.** Removing a photo deletes the object. Images uploaded and never attached are
   deleted after a day by a sweep in the API, as unpaid holds are expired (ADR-0005); no worker.
   Removed means gone (owner decision, 2026-12-13): deleting an object also clears its address
   from Cloudflare's cache, through Cloudflare's API with a token that may only purge the media
   domain's zone, required in production. Photos are sent with a one-day cache header, so the
   copies nothing can clear (browsers, and the web app's resized copies, which Next.js keeps as
   long as that header allows) are gone within a day. A failed clear keeps the image for the
   sweep, which deletes and clears again.
7. **Storage interface.** The API talks to storage through a small interface with an R2 version
   and an in-memory version, so tests and local development need no Cloudflare account. This is
   the "real replacement need" the SAD asks for (§8.1).
8. **Trip photos first.** The first slice is a trip's photos and the trip page collage. The
   website's logo, cover and about photo are a later slice under this decision.
   *Amended 2026-12-15 (owner decision, ADR-0017 decision 6):* trip photos come with the Website
   plan. Off it, uploads and reordering are refused and no public page shows them; saved photos
   are kept and can be removed. A photo's address, once shared, keeps working: objects are
   public by key.
   *Amended 2026-12-19 (owner request):* the published website's logo is also the browser tab's
   icon on the business's public pages and in the signed-in app while that business is viewed,
   and stands in for its initials in the sidebar. It follows what guests see: only while the
   website is live (the website response's `liveLogo`); otherwise Kumpas's icon and the initials.
9. **Highlight videos** (added 2026-12-31, owner decision). A trip may have one short portrait
   video, on the Website plan, stored in the same bucket.
   - *Limits:* at most 30 seconds and 10 MB as stored, 720 by 1280, H.264 in MP4, no sound. The
     owner may pick any portrait MP4 or MOV; sideways, square and longer clips are refused with
     the reason.
   - *Converted in the owner's browser*, with Mediabunny (MPL-2.0, used unmodified) on the
     browser's own video tools; it loads only when a video is chosen. The server never decodes
     video: that would need FFmpeg and far more processor time than the one VPS has to spare.
     Cloudflare Stream, paid per minute stored and watched, stays the fallback if phones' clips
     turn out not to convert reliably.
   - *Checked by the API without decoding:* the file must be exactly what the browser makes. A
     list names every part an MP4 may hold; anything else is refused, so location, device notes, a
     sound track or data hidden between the pictures cannot be stored. Length is counted from
     the frames. At most four videos are sent or read at once, to bound the API's memory.
   - *Still picture:* a frame of the video, one second in, stored as a clean image like any photo.
     The owner may choose another; the dashboard reads the video through the API for that, since a
     browser does not let a page copy pictures from another origin's video.
   - *For guests:* a "Watch" tile beside the trip's photos opens the video at full height, with
     "See dates". In the website's featured spot it takes the photo's place: on computers it plays
     by itself while in view, with a pause button; on phones, and for guests who ask for less
     movement or less data, it is a still to tap, and none of the video loads before that. The
     widget never shows it.
   - *Records and removal:* `Video` and `ServiceVideo` rows, as images and trip photos. Replacing
     or removing deletes the old files, and the sweep covers videos too. Off the Website plan a
     saved video is kept, not shown, and can only be removed.

## Consequences

### Positive

- Likely free through the pilot (about 0.5 GB for 50 businesses with 30 photos each), and
  reading photos never costs more.
- Stored photos are small, uniform and free of location data.
- No new third-party processor of every image; the only new service is the bucket.

### Negative / trade-offs

- We own the upload code, its checks and its tests, and its security review.
- The API decodes images, which takes memory; one file per request keeps it bounded.

### Risks

- iPhone HEIC photos: `sharp` as installed does not decode HEIC. Safari usually converts a picked
  photo to JPEG for an upload that accepts only image types; otherwise the owner or admin sees a
  clear message to save it as JPEG.
- A draft trip's photos can be opened by anyone with their exact address. Keys cannot be
  guessed, but the photos are not private.
- A highlight video's frames are not decoded, so a file made by hand to pass the checks could show
  another size or not play. Only a business's own owners and admins can upload, and only to their
  own trips.
- R2 credentials are secrets: environment only, never in source or logs.
- Link previews (ADR-0006 decision 6) are JPEG copies the API makes on request and keeps in
  memory; their addresses change with the photo. Facebook, Messenger and X keep their own copy of
  a preview picture, often for longer than a day, until the page is shared or checked again
  (Facebook's Sharing Debugger): a removed photo can linger there, out of Kumpas's reach.

## Follow-up actions

- [x] SAD §8 and ADR-0017 decision 5 point to this ADR.
- [x] Data model and contract: `Image`, ordered trip photos (migration adds tables only).
- [x] Storage interface: R2 and in-memory versions.
- [x] Upload, list, reorder and remove routes; the unused-image sweep; security review.
- [x] The service page's photo manager; the trip page collage; CSP and Next.js image settings.
- [x] Website logo, cover and about photo (2026-12-13): `site_image` rows for the draft and the
      published copy; uploads and removals change the draft, publishing copies it.
- [x] Highlight videos: upload, checks, still picture, removal and sweep (2026-12-31).
- [x] Highlight videos: shown to guests on the trip page and in the featured spot (2026-12-31).
- [ ] Highlight videos: tried with real iPhone and Android clips (HEVC, HDR).
- [x] New dependencies, each explained when added: an S3 signing client (`aws4fetch`), a
      multipart parser (`busboy`), `sharp` as a direct API dependency.

## References

- SAD §8 (technology choices) and §8.1
- ADR-0005 (holds expired by the API), ADR-0017 decision 5 (images later)
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/),
  [Cloudinary billing and plans](https://cloudinary.com/documentation/billing_and_plans),
  [Backblaze B2 pricing](https://www.backblaze.com/cloud-storage/pricing)
