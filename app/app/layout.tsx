import type { Metadata } from "next";
import {
  Archivo, Bangers, Bricolage_Grotesque, Comic_Neue, Geist, Geist_Mono, IBM_Plex_Sans, Newsreader,
  Plus_Jakarta_Sans, Schibsted_Grotesk,
} from "next/font/google";
import "./globals.css";
import "./tokens.css";
import "@/components/ui/ui.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

// Faces for the chart styles in lib/charts/styles.tsx. The loader needs literal options, so none are shared;
// `preload: false` keeps them off every page that doesn't draw one. The PNG cards use the TTFs in assets/fonts.
const newsreader = Newsreader({ variable: "--font-newsreader", subsets: ["latin"], style: ["normal", "italic"], preload: false });
const plex = IBM_Plex_Sans({ variable: "--font-plex", subsets: ["latin"], weight: ["400", "600"], preload: false });
const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], axes: ["wdth"], preload: false });
const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"], preload: false });
const schibsted = Schibsted_Grotesk({ variable: "--font-schibsted", subsets: ["latin"], preload: false });
const bangers = Bangers({ variable: "--font-bangers", subsets: ["latin"], weight: "400", preload: false });
const comic = Comic_Neue({ variable: "--font-comic", subsets: ["latin"], weight: "700", preload: false });
const chartFaces = [newsreader, plex, archivo, bricolage, schibsted, bangers, comic].map(f => f.variable).join(" ");

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL ?? "http://localhost:3000"),
  title: "plotline",
  description: "Type a sentence, get a live annotated chart, share it as a link, image or embed.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${jakarta.variable} ${chartFaces} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
