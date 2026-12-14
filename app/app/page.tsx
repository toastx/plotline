import { Suspense } from "react";
import HomeShell, { type SignInReturn } from "@/components/home/HomeShell";

/** `searchParams` is request data, so it is read under Suspense; the fallback is empty so the first paint is never the wrong screen. */
async function Shell({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  const { signin, auth_error } = await searchParams;
  const signIn: SignInReturn = typeof auth_error === "string" ? { kind: "failed", message: auth_error } : signin === "1" ? { kind: "returned" } : { kind: "none" };
  return <HomeShell signIn={signIn} />;
}

export default function Home({ searchParams }: PageProps<"/">) {
  return <Suspense fallback={null}><Shell searchParams={searchParams} /></Suspense>;
}
