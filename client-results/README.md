# Adamax Studios: client results page

A single self-contained page (`index.html`, with inline CSS and JS) that follows the Adamax Studios brand kit v1.0.

## Files

- `index.html`: the page.
- `assets/`: logo files built from the brand kit sources.
  - `adamax-lockup-on-dark{-420,-640,}.webp`: flat lockup for the nav and small screens (420, 640 and 720 px wide).
  - `adamax-metallic-lockup-on-dark{-640,}.webp`: metallic lockup for the end card only (shown only where it renders 400px wide or more).
  - `fonts/`: self-hosted Krona One and Manrope (variable, 400–700), latin subset, preloaded.
  - `favicon.png`, `apple-touch-icon.png`, `og-image.png`.
  - `proof/`: the 18 chat screenshots with "Spreed" (and its logo) covered in grey: `<id>-360.webp` / `<id>-720.webp` for the grid and `<id>.webp` (1080 px) for the lightbox. These are listed in `COVERED` in the script and never fall back to the GHL originals.

## Performance notes

- The case-study videos are Wistia embeds (Julie `megoi5w99b`, Rohit `8wc3lrrvha`, Mahreen `hvuuhgtrkx`, the same as the funnel). Wistia's scripts load only as the case studies approach the viewport; until then each 9:16 box shows Wistia's swatch frame. To change a video without touching the code, use "Replace media" in Wistia, which keeps the media ID.
- The carousel images load as they approach the viewport. Proof grid images use `loading="lazy"`. Every image has `width`/`height` (CLS is 0).
- Fonts are self-hosted and preloaded, so there is no render-blocking CSS.

The remaining client media (carousel cards and the screenshots that never showed Spreed) loads from the GHL CDN, resized to WebP on the fly by `images.leadconnectorhq.com`.

## Live

https://viral.adamaxstudios.com/client-results

The Vercel project `adamax-viral-audit` deploys this repo's `main` branch to production, with the Viral Audit funnel at `/` and this folder at `/client-results`. Merging to `main` deploys it.

Asset paths are root-absolute (`/client-results/assets/...`) so the page works with or without a trailing slash.

## Deploy elsewhere

- **GoHighLevel Custom Code:** upload the files in `assets/` to GHL Media, replace the `/client-results/assets/...` paths in `index.html` with their URLs, then paste the file. All styles are scoped under `.adx`, so they don't clash with the funnel's own styles.

## Editing

Edit the `CONFIG` block at the top of the script:

- `CTA_URL`: set this to show the "Book a call" buttons in the nav and end card. They stay hidden while it is empty.
- `CAROUSEL`: GHL media IDs for the carousel.
- `PROOF_TIERS`: the proof screenshots in three groups (cherry-picked winners, average results, below-average results), each entry `[id, caption, alt text]`, highest number first. Groups are set by the biggest number a screenshot shows: 10M+ views on one video or in one month, 1M–10M, and under 1M or a follower milestone. To move a result, move its line to another group.
- `PROOF_INITIAL`: how many screenshots each group shows before "Show all" (a group with only one or two more is shown in full).

## Preview

From the repo root:

```sh
python3 -m http.server 8000   # then open http://localhost:8000/client-results
```
