import localFont from "next/font/local";
import { Suspense } from "react";
import { PRINT_ATOM_BASE } from "@/components/print/atomBase.mjs";
import manifest from "@/components/print/atoms.json";
import { SitePrintOverlay } from "@/components/print/PagePrintOverlay";
import { inkTables } from "@/components/print/inkTables";
import { Visits } from "@/components/analytics/Visits";
import { SiteFooter } from "@/components/content/siteFooter";
import { DevPanelGate } from "@/components/dev/DevPanelGate";
import type { Metadata, Viewport } from "next";

import { createTheme, mantineHtmlProps, MantineProvider } from "@mantine/core";
import '@mantine/core/styles.css';

import "./globals.css";
import "@/components/print/widths.css";
import "@/components/print/print.css";


const baskervville = localFont({
  variable: "--serif",
  adjustFontFallback: false,
  preload: true,
  src: [
    { path: "./fonts/baskervville-normal.woff2", weight: "400 700", style: "normal" },
    { path: "./fonts/baskervville-italic.woff2", weight: "400 700", style: "italic" },
  ],
});
const atkinson = localFont({
  variable: "--sans",
  adjustFontFallback: false,
  preload: true,
  src: [
    { path: "./fonts/atkinson-hyperlegible-next-normal.woff2", weight: "200 800", style: "normal" },
    { path: "./fonts/atkinson-hyperlegible-next-italic.woff2", weight: "200 800", style: "italic" },
  ],
});
const mono = localFont({
  variable: "--mono",
  adjustFontFallback: false,
  preload: false,
  src: [
    { path: "./fonts/roboto-mono-normal.woff2", weight: "100 700", style: "normal" },
    { path: "./fonts/roboto-mono-italic.woff2", weight: "100 700", style: "italic" },
  ],
});
const lining = localFont({
  variable: "--lining",
  adjustFontFallback: false,
  preload: true,
  src: [
    { path: "./fonts/lining-normal.ttf", weight: "400 700", style: "normal" },
    { path: "./fonts/lining-italic.ttf", weight: "400 700", style: "italic" },
  ],
});

const theme = createTheme({ defaultRadius: 0 });

// The printed paper's mean colour, for Safari's tab bar and toolbar tint. Always
// light: the page is paper in dark mode too. Keep in step with --print-paper in
// components/print/print.css.
export const viewport: Viewport = {
  themeColor: "#edeef2",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://alexya.ng"),
  title: {
    default: "Alexander Yang",
    template: "%s | Alexander Yang",
  },
  description: "Full-stack developer using TypeScript and Next.js to build polished products, better workflows, and the systems behind them.",
  applicationName: "Alexander Yang",
  authors: [{ name: "Alexander Yang", url: "https://alexya.ng" }],
  creator: "Alexander Yang",
  publisher: "Alexander Yang",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Alexander Yang",
    description: "Full-stack developer using TypeScript and Next.js to build polished products, better workflows, and the systems behind them.",
    url: "/",
    siteName: "Alexander Yang",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "Alexander Yang",
    description: "Full-stack developer using TypeScript and Next.js to build polished products, better workflows, and the systems behind them.",
  },
  robots: {
    index: true,
    follow: true,
  },
};

// An unstaged host must not make every browser issue dozens of 404s.
// Probe one tiny real WebP server-side; cache successful checks in Next.
// Stage the complete set before enabling. A single stale file still falls
// back to DOM proof independently via img.decode().
async function inkAvailable() {
  if (!PRINT_ATOM_BASE || process.env.NEXT_PUBLIC_BAKE_PRINT === "1" || process.env.NEXT_PUBLIC_EDIT === "1") return false;
  const url = PRINT_ATOM_BASE + "/" + manifest.atoms.name[0][4];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        next: { revalidate: 300 }, signal: AbortSignal.timeout(3000),
      });
      if (response.ok && response.headers.get("content-type")?.startsWith("image/webp")) return true;
      if (response.status >= 400 && response.status < 500) return false;
    } catch { /* retry once on transient build/cold-TLS timeout */ }
  }
  return false;
}

// Apply ?p= panel state, URL print override, saved choice, then the exact alex.garden
// host default before paint. Keep print precedence in step with printModeKind();
// server HTML stays host-independent and static.
const PRINT_BOOT_SCRIPT = `(function(){try{var q=new URLSearchParams(location.search);var r=document.documentElement;var sp=q.get("p");if((sp==="resume"||sp==="contact")&&location.pathname.indexOf("/case/")!==0)r.dataset.subpagePending=sp;var p=q.get("print");var on=p==="on"||p==="baked"||p==="cpu"||p==="no-gpu"||p==="software"||p==="gpu"||p==="gpu-main"||p==="proof";if(!on&&p!=="off"){var saved=null;try{saved=localStorage.getItem("print-mode")}catch(e){}on=saved==="on"||(saved!=="off"&&(location.hostname==="alex.garden"||location.hostname==="www.alex.garden"))}if(on){r.dataset.print="1";var baked=p==="baked"||p==="cpu"||p==="no-gpu"||p==="software";if(baked||p==="proof"){r.dataset.printGl="software";if(baked&&r.hasAttribute("data-atoms-available"))r.dataset.atoms=""}else{r.dataset.printGl="hardware"}}}catch(e){}})()`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const editing = process.env.NEXT_PUBLIC_EDIT === "1";
  const atomsAvailable = await inkAvailable();
  const atomOrigin = atomsAvailable && URL.canParse(PRINT_ATOM_BASE) ? new URL(PRINT_ATOM_BASE).origin : null;
  const baking = !editing && process.env.NEXT_PUBLIC_BAKE_PRINT === "1";
  const editMod = editing ? await import("@/components/edit/EditLayer") : null;
  const bootMod = editing ? await import("@/components/edit/boot") : null;
  const EditLayer = editMod ? editMod.EditLayer : null;

  return (
    <html lang="en"
      data-print={baking ? "1" : undefined}
      data-atoms-available={atomsAvailable ? "" : undefined}
      className={`${baskervville.variable} ${atkinson.variable} ${mono.variable} ${lining.variable}`}
      {...mantineHtmlProps}>
      <head>
        {editing && bootMod ? (
          <>
            <style dangerouslySetInnerHTML={{ __html: bootMod.EDIT_BOOT_STYLE }} />
            <script dangerouslySetInnerHTML={{ __html: bootMod.EDIT_BOOT_SCRIPT }} />
          </>
        ) : (
          <script dangerouslySetInnerHTML={{ __html: PRINT_BOOT_SCRIPT }} />
        )}
      </head>
      <body className="antialiased">
        {!editing && <DevPanelGate />}
        <svg width="0" height="0" aria-hidden="true" data-print-defs="" style={{ position: "absolute", overflow: "hidden", pointerEvents: "none" }}>
          <defs>
            <filter id="case-print-ink" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feComponentTransfer>
                <feFuncR type="table" tableValues={inkTables[0]} />
                <feFuncG type="table" tableValues={inkTables[1]} />
                <feFuncB type="table" tableValues={inkTables[2]} />
              </feComponentTransfer>
            </filter>
            <filter id="case-print-paper" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feComponentTransfer>
                <feFuncR type="linear" slope={237 / 255} />
                <feFuncG type="linear" slope={238 / 255} />
                <feFuncB type="linear" slope={242 / 255} />
              </feComponentTransfer>
            </filter>
          </defs>
        </svg>
        {!editing && <Suspense fallback={null}><SitePrintOverlay atomOrigin={atomOrigin} /></Suspense>}
        <MantineProvider theme={theme}>
          {children}
          <SiteFooter />
          {!editing && <Suspense fallback={null}><Visits /></Suspense>}
          {EditLayer ? <EditLayer /> : null}
        </MantineProvider>
      </body>
    </html>
  );
}
