# Adamax Studios — Viral Audit funnel

A single landing page, styled to the Adamax Studios Brand Kit v1.0:

- **`index.html`**: the page. Hero ("We make you the most known doctor in your city.") with the GoHighLevel booking calendar → The Known Doctor System (hook line, three moves: Plan / Produce / Compound, payoff line) → Doctor results (follower-growth carousel) → client video case studies → FAQ → every result, sorted → end card.
- **`assets/`**: everything the page loads, self-hosted (no GHL CDN or Google Fonts):
  - logo files resized for the web from the brand kit originals (table below),
  - `fonts/`: Krona One and Manrope (latin subset, woff2, SIL Open Font License), preloaded,
  - `results/`: the 7 results-carousel images,
  - `proof/`: the 50 proof-grid images.

Other pages on the same site live in their own folders, each with a README: `client-results/` (`/client-results`), `pre-call-info/` (`/pre-call-info`, the page people see after booking a call) and `follow-up-booking-call-page/` (`/follow-up-booking-call-page`, the GoHighLevel calendar for booking a follow-up call).

Legal pages linked from the footer: `privacy/` (`/privacy`), `terms/` (`/terms`) and `results-disclaimer/` (`/results-disclaimer`). They share the landing page's fonts and logo via absolute `/assets/…` paths. **They are drafts written from what the site actually does (the ROAS form, the Meta Pixel it loads, Wistia, Vercel hosting, edited screenshots) and need legal review.** They don't yet name a legal entity, address, contact email or governing law.

| File | Brand kit source | Used for |
|---|---|---|
| `adamax-lockup-on-dark.webp` | lockup on dark (default) | nav, footer, end card on narrow screens |
| `adamax-metallic-lockup-on-dark.webp` | metallic lockup on dark | end card only, rendered ≥ 420px |
| `favicon.png`, `apple-touch-icon.png` | mark on dark | browser tab / home screen |
| `og-image.png` | lockup on dark, on a 1200×630 black canvas | social share preview |

### Images

All carousel and proof images are WebP at quality 80, in several widths so phones don't download desktop-sized files:

- `results/<id>-{300,480,720,900,1080}.webp`: shown 240px tall on desktop and 300px on mobile (`sizes="(min-width: 760px) 240px, 300px"`).
- `proof/<id>-{360,540,720,<original>}.webp`: masonry grid, 3 columns from 760px and 2 below; `sizes` mirrors that layout.

Every `<img>` is in the HTML with `width`/`height` (so space is reserved before it loads), descriptive `alt` text, `loading="lazy"` and `decoding="async"`. The exception is the header logo, which is above the fold (`fetchpriority="high"`, not lazy). The carousel is a single set of images looped by script, with no duplicate copies.

### Old "Spreed" branding covered up

- **18 proof screenshots:** every "Spreed" / "Spreed AI" mention, truncated names ("Talha Ashraf Sp…") and the Spreed chat avatar are covered with flat `#737373` bars, the same grey as the screenshots' existing redactions.


All of these were re-checked with OCR and no "Spreed" text remains.

## Deploy

CSS and JS are inline; images load from `assets/` (relative paths).

- **Static host (Vercel etc.):** upload the folder as-is.
- **GoHighLevel custom code:** upload everything under `assets/` to GHL media first, then replace each `assets/…` path in the HTML with its GHL media URL.
- **Live:** https://viral.adamaxstudios.com (Vercel project `adamax-viral-audit`). The canonical URL and `og:image` point at this domain, so update them if it changes.

## Preview locally

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

The booking calendar is a GoHighLevel embed, so it needs a network connection to render locally.

## Brand rules applied

- Built on pure black (`#000`). Surfaces `#030D1A`, hairlines `#172F52`. No drop shadows, glows or pills.
- Azure `#006BE5` is the only button colour. Sky `#009BFC` is for eyebrows, rules and accents. Glow `#03CCFF` only as a thin lit edge.
- Krona One for uppercase headlines; Manrope for everything else. Left-aligned, except the end card.
- Corners 4 / 8 / 16px; spacing 4 / 8 / 16 / 24 / 40 / 64. Angled accents use the mark's 60° cuts.
- Logo PNGs have black built in, so they only sit on `#000`. Each PNG has ~10% black clear space per side, so the drawn logo is 80% of the file width. Sizes are set so the artwork stays above the brand minimums: 140px for the lockup, 320px for the metallic lockup.

## Editing content

- **Carousel images:** the `<img class="carousel-item">` tags inside `#carouselTrack`. Each needs its `results/` WebP widths, `width`/`height` and `alt`.
- **More results:** three groups (`#tier-winners`, `#tier-average`, `#tier-below`), the same grouping and captions as `/client-results`. Each `.tier-item` has a caption (`.tier-cap`) and its `proof/` image; items after the first 8 in a group start `hidden` and a "Show all" button reveals them.
- **Client stories:** the three `.story` cards (text beside a video). Each has an outcome headline, a two-sentence `.story-sub` and three stat chips (wrap the number in `<strong>` to colour it). **Each card holds two versions:** `data-verified` (the live copy, backed by the clients' own videos) and `data-placeholder hidden` (the patients / revenue rewrite, with unconfirmed figures). A script shows the placeholder version and hides the verified one only on localhost, `-git-` branch previews or with `?placeholders=1`; live domains, and browsers without JS, always get the verified copy. Once the figures are confirmed, delete the verified blocks, remove `data-placeholder hidden` and the "Unconfirmed figures" notes. The videos are vertical Wistia embeds (Julie `megoi5w99b`, Rohit `8wc3lrrvha`, Mahreen `hvuuhgtrkx`) pinned in a 9:16 box; `player.js` is loaded once above the cards.
- **Booking calendar:** the GoHighLevel calendar (`XDfbRsdGvqIMZ6dmHaIG`) in the hero, inside `#qualify` (every "See if my practice qualifies" button scrolls there). `form_embed.js` sizes the iframe; `.calendar-panel` reserves its settled height (790px from 1080px wide, 1,800px below) so loading causes no layout shift.
- **FAQ:** the `<details>` items in the FAQ section. Only the first is open by default (`<details open>`). Answers are short plain paragraphs (two sentences).
- Every CTA uses `data-scroll-to="qualify"`. One delegated click handler smooth-scrolls to the form without adding a `#hash` to the URL.

## Mobile rules (phones, under 760px)

- Single column; body copy 16px at 1.6 line height. Where a sentence is put on its own line with `<br>`, keep a space before the `<br>` so copied / screen-read text doesn't run sentences together.
- The Known Doctor System moves stack with hairline dividers (three columns on desktop, no card boxes).
- Section spacing is 90px (64px + 40%).
- Follower-growth carousel becomes a static 2-column grid of 4 with "Show all 7" (the marquee still runs on desktop).
- Client videos are a swipe row, one card at a time. Wistia's scripts load only when the row is within 600px of the viewport.
- "Every result, sorted" shows 6 screenshots per group (8 on desktop) with "Show all"; screenshots are capped at half the screen height. "Below-average results" is inside a collapsed `<details>` ("See results that underperformed too"); its jump link opens it.
- A sticky "See if my practice qualifies" bar slides up once the hero (calendar) is scrolled past and slides away near the end card and footer (no transition with reduced motion).
- Close: the end card has the only bottom CTA; the footer is logo, a row of legal links and the disclaimer. Buttons are solid (no light sweep).
- Case-study Wistia players stay hidden over their thumbnail (`.story-media` background) until `api-ready`, so loading causes no layout shift.
