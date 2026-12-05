"use client";

import { usePathname, useRouter } from "next/navigation";
import SiteHeader from "@/components/site/SiteHeader";
import { PromptInput } from "@/components/ui/forms";
import { useAccount } from "@/lib/account";
import { useState } from "react";

/** Dead link (and any other 404): says so calmly and offers a sentence box to make a chart instead. */
export default function NotFound() {
  const account = useAccount();
  const path = usePathname();
  const router = useRouter();
  const [q, setQ] = useState("");
  const chart = /^\/(c|e)\//.test(path);
  return (
    <div style={{ minHeight: "100vh", background: "var(--bg-tint)", display: "flex", flexDirection: "column" }}>
      <SiteHeader account={account} />
      <main style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 28, padding: "0 24px 80px", textAlign: "center" }}>
        <span className="ui-mono" style={{ color: "var(--text-tertiary)", wordBreak: "break-all" }}>{path}</span>
        <h1 style={{ margin: "-12px 0 0", font: "400 48px/54px var(--font-sans)", letterSpacing: -1 }}>{chart ? "This chart doesn’t exist" : "This page doesn’t exist"}</h1>
        <div style={{ width: 480, maxWidth: "100%" }}>
          <PromptInput value={q} onChange={setQ} placeholder="Make one in a sentence." onSubmit={(v) => router.push(`/?q=${encodeURIComponent(v)}`)} />
        </div>
      </main>
    </div>
  );
}
