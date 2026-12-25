import "./globals.css";

import type { Metadata } from "next";

import { AppShell } from "@/components/AppShell";

import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "KSADB — KSA Sequencing Database", template: "%s — KSADB" },
  description:
    "Open catalog of Saudi genomic sequencing submissions across NCBI SRA and ENA: " +
    "dashboards, run search, organism and institution analytics, and semantic study discovery.",
  keywords: [
    "Saudi Arabia", "genomics", "sequencing", "SRA", "ENA", "bioinformatics",
    "genome database", "KSADB", "KSA",
  ],
  openGraph: {
    title: "KSADB — KSA Sequencing Database",
    description:
      "Open catalog of Saudi genomic sequencing submissions across NCBI SRA and ENA.",
    url: "https://ksadb.malarawi.sa",
    siteName: "KSADB",
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "KSADB — KSA Sequencing Database",
    description:
      "Open catalog of Saudi genomic sequencing submissions across NCBI SRA and ENA.",
  },
  alternates: { canonical: "https://ksadb.malarawi.sa" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plexSans.variable} ${plexMono.variable}`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('ksadb-theme');" +
              "if(t==='light'||t==='dark')" +
              "document.documentElement.dataset.theme=t;}catch(e){}",
          }}
        />
      </head>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
