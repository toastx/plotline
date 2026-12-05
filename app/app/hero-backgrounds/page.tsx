import type { Metadata } from "next";
import HeroBackground, { type HeroVariant } from "@/components/home/HeroBackground";
import { Button } from "@/components/ui/core";
import { PromptInput } from "@/components/ui/forms";

// The Claude Design "Home hero backgrounds" board (1a ribbons, 1b fields, 1c fragments). The home page uses 1a.
export const metadata: Metadata = { title: "Hero backgrounds | plotline", robots: { index: false } };

const OPTIONS: { id: string; variant: HeroVariant; name: string }[] = [
  { id: "1a", variant: "ribbons", name: "Flowing price-line ribbons" },
  { id: "1b", variant: "fields", name: "Soft lavender fields, grain, one sweeping line" },
  { id: "1c", variant: "fragments", name: "Floating annotated chart fragments" },
];

export default function HeroBackgrounds() {
  return (
    <main style={{ background: "#E9E9EF", padding: 48, minHeight: "100vh" }}>
      <span className="ui-mono" style={{ color: "var(--text-tertiary)" }}>D1-B</span>
      <h1 style={{ margin: "8px 0 32px", font: "400 48px/56px var(--font-sans)", letterSpacing: -1 }}>Home hero backgrounds</h1>
      <div style={{ display: "flex", flexDirection: "column", gap: 48 }}>
        {OPTIONS.map((o) => (
          <section key={o.id} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span style={{ display: "inline-flex", alignItems: "center", height: 28, padding: "0 10px", borderRadius: 9999, background: "var(--indigo-ink)", color: "#fff", font: "500 13px/16px var(--font-mono)" }}>{o.id}</span>
              <span style={{ font: "500 18px/24px var(--font-sans)" }}>{o.name}</span>
            </div>
            <div style={{ position: "relative", width: "100%", aspectRatio: "1440 / 900", overflow: "hidden", borderRadius: 16, background: "var(--bg-tint)", display: "flex", flexDirection: "column" }}>
              <HeroBackground variant={o.variant} />
              <header style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "24px 56px" }}>
                <span className="ui-wordmark">plotline</span>
                <Button variant="secondary" size="sm">Sign in</Button>
              </header>
              <div style={{ position: "relative", flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 40, paddingBottom: 72 }}>
                <h2 style={{ margin: 0, maxWidth: 900, textAlign: "center", font: "400 clamp(40px, 6.6vw, 96px)/1.04 var(--font-sans)", letterSpacing: "-0.025em" }}>One sentence. Live crypto charts.</h2>
                <div style={{ width: 640, maxWidth: "90%" }}><PromptInput value="" placeholder="BONK vs WIF since Oct 3, mark the Coinbase listing" /></div>
              </div>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
