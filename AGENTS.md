# Portfolio

Binding rules and commands only. Current facts are in `STATE.md`, open work in `TODO.md`, and
past notes in `docs/reports/`.

## Stack and commands
Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Mantine, Framer Motion, and Three.js.
Run `npm ci`, `npm run dev`, `npm run build`, and `npm run lint`.

## Boundaries
Pages live in app/, reusable UI in components/, case-study content in content/, and case-study media in public/.
About videos are hosted independently on Oracle at `https://assets.alexya.ng/about/`. Keep MP4s out of public/about/ and out of the repository, and use absolute asset URLs in the homepage playlist. next.config.ts redirects legacy /about/ URLs to the asset host.
The Oracle files live at /srv/portfolio-assets/about and are served by the existing Caddy site /etc/caddy/sites-enabled/portfolio-assets.caddy.

## Rules
Present portfolio work and case studies; preserve existing design/content changes, unrelated and uncommitted changes, and current URL/subpage handling.
Keep `TODO.md` to open items and `STATE.md` to what is true now. Verify real HTTP/video boundaries.
Do not rewrite shared history to remove media, or alter working files during storage maintenance, without explicit authorization.
Make no ad-hoc copies of Git metadata; the GitHub remote is the backup. Push before any destructive history maintenance, then verify refs, index, and working-file contents afterward.

Poster reveal timing lives in GlyphImageHoverNoiseMesh. Its elapsed-time progress covers the full reveal duration and follows the same continuous curve when hover reverses.
