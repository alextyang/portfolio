---
change_id: print-toggle
spec_impact: new_delta
grilled: true
grilled_at: 2026-12-18T19:20:00-08:00
approved_by: alex
---

# Proposal: print-toggle

## Why
Alex: "a default no-filter site, then a swiss-modernist-outline risograph printer svg illustration in a new universal
site footer, then can toggle on the shader mode. We can use a simple direct shader mode, with prebaking only where its
maximal impact."

Today every visitor gets the risograph print, and making it run without a graphics card took a large pre-render
system: about 14,000 pre-printed image files on the asset server, pre-printed case videos, CSS halftone tiles that
imitate the shader, and a run-time checker that falls back when a file is missing. It keeps causing problems that the
live shader never had: blotchy dark areas, Safari blend splotches, tile seams, stripe patterns, and corner wedges on
videos. Every text, layout or shader change also needs a re-bake that takes about an hour.

Making the plain site the default and the print an opt-in removes the need to print for every device. The print can
then go back to the live shader (the pre-optimization look Alex compares against), kept simple and fast, with pre-baked
files only where they clearly help.

## What visitors get
1. **Plain site by default.** Every page loads as the clean, unfiltered site: black type on white, colour posters and
   screenshots, the colour home video behind the translucent panel. This is what `?print=off` shows today.
2. **A new footer on every page** (home, Resume, Contact, every case study) with a Swiss-modernist outline drawing of
   a risograph printer. The drawing is the switch: click or tap it, or press Enter or Space on it, and the printer
   runs (the drum turns and a sheet feeds through), then the whole site switches to print mode. Click it again to turn
   print mode off. A short visible label says "Print mode: off" or "Print mode: on".
3. **Print mode is the live shader**, matching the pre-optimization shader view: blue halftone type, printed posters
   and screenshots, the printed home video with the frosted panel, paper grain. It prints each element once and lets
   the browser scroll it, so scrolling never shows unprinted strips; only playing videos are printed every frame.
4. **Pre-baked only where it clearly pays off**, decided by measurement (see design.md section 5), not by default.

## Scope & Non-Goals
- **In Scope:** plain default on every page; the footer and its printer illustration and toggle; the simple live
  shader print mode; measured, minimal pre-baking; retiring the zero-WebGL pre-render system's code once the new
  mode is live.
- **Non-Goals:** changing the plain site's design beyond fixing gaps found while making it the default; a new look
  for print mode (the target stays the pre-optimization shader view); printing on devices without hardware graphics
  (depends on decision 1); removing the prebaked pre-render system or its asset-server files (Alex: "Keep the
  prebaked mode though, don't remove it yet").

## Phases (each ships on its own)
0. **Now:** finish the fix in progress (original screen size, no stripe pattern; 1.25x experiment reverted).
1. **Plain default:** every visitor gets the plain site; `?print=…` still opens today's print for comparison.
2. **Footer and toggle:** the printer drawing and switch on every page. Until phase 3 lands, the switch turns on
   today's print (decision 4).
3. **Simple live shader:** the new print mode behind the switch, checked side by side against the pre-optimization
   build.
4. **Measure, then pre-bake only what misses the budget.**
5. **Keep the prebaked mode.** Today's pre-rendered print stays available as its own mode (`?print=baked`), re-baked
   for the new footer; nothing is removed for now (Alex, 2026-12-18).

## Open decisions

| # | Question | Recommended | Alternatives |
|---|---|---|---|
| 1 | Devices without hardware graphics (some older or locked-down computers) | The switch stays visible but is disabled, with a short note that print mode needs hardware graphics | Run the shader in software anyway (slow, can freeze scrolling); keep today's zero-WebGL print as their fallback (keeps the whole pre-render system) |
| 2 | Remember print mode between visits? | Yes, on that device; a link with `?print=on` or `?print=off` overrides it | Reset to plain on every visit |
| 3 | What else goes in the footer? | Only the printer switch, its label, and "© 2026 Alexander Yang" | Also email, GitHub and LinkedIn links |
| 4 | Until the new shader is ready, what does the switch turn on? | Today's print, so the switch works as soon as it ships | Hold the switch back until phase 3 |

## Grill Decisions

| # | Ambiguity / Branch | Decision | Rejected Alternative & Why |
|---|---|---|---|
| 1 | Devices without hardware graphics | Disable the switch with a short note; those visitors see the plain site (Alex, question card 20261218-191600-94234f) | Software shader: slow, can stall scrolling; keep today's pre-render for them: keeps the whole pre-render system |
| 2 | Remember print mode between visits | Remember it on that device; a `?print=on` or `?print=off` link overrides (Alex, 20261218-191546-beda7e) | Reset to plain every visit: visitors who like print must switch it on each time |
| 3 | Footer contents | Only the switch and its label, centred, with space around it; no divider and no copyright line (Alex, 20261218-191603-de837d, revised in chat 2026-12-18) | Copyright line and divider (first answer): Alex removed them; email, GitHub, LinkedIn: busier and repeats the Contact page |
| 4 | What the switch turns on before the new shader | Today's pre-rendered print, so each phase ships on its own (Alex, 20261218-191552-88017e) | Hold the switch until phase 3: footer waits longer |
