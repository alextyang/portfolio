import { Suspense } from "react";
import { SitePrintOverlay } from "@/components/print/PagePrintOverlay";
import type { Metadata, Viewport } from "next";

import { createTheme, mantineHtmlProps, MantineProvider } from "@mantine/core";
import '@mantine/core/styles.css';

import "./globals.css";
import "@/components/print/print.css";


const theme = createTheme({ defaultRadius: 0 });

// The printed paper's mean colour, for Safari's tab bar and toolbar tint. Always
// light: the page is paper in dark mode too. Keep in step with --print-paper in
// components/print/print.css.
export const viewport: Viewport = {
  themeColor: "#ecedf2",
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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Print is always on, so render the flag with the page. React owns this
    // element: if hydration fails and it re-renders the root, it strips any
    // attribute a script added. Only the engine's startup fallback removes it.
    <html lang="en" data-print="1" {...mantineHtmlProps}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" />
        <link href="https://fonts.googleapis.com/css2?family=Baskervville:ital,wght@0,400..700;1,400..700&family=Atkinson+Hyperlegible+Next:ital,wght@0,200..800;1,200..800&display=swap" rel="stylesheet" />
      </head>
      <body
        className={`antialiased`}
      >
        <Suspense fallback={null}><SitePrintOverlay /></Suspense>
        <MantineProvider theme={theme}>
          {children}
        </MantineProvider>
      </body>
    </html>
  );
}
