"use client";

import Image from "next/image";
import SiteBackground from "../../components/PageBackground";
import { SiteHeader } from "../../components/Header";
import { AuthCard } from "../../components/AuthCard";
import { safeNext, type AuthPageProps } from "../../lib/auth/policy";

export default async function LoginPage({ searchParams }: AuthPageProps) {
  const next = safeNext((await searchParams).next);
  return (
    <main className="relative isolate min-h-[100dvh] overflow-x-clip bg-black text-white">
      <SiteBackground />

      <SiteHeader authNext={next} />

      {/* Login form — AuthCard for the login flow */}
      <section className="relative z-30 flex min-h-[calc(100dvh-80px)] items-center justify-center px-5 pb-16 pt-10 sm:px-8 min-[901px]:px-12 min-[1280px]:px-16 min-[1600px]:px-[5vw] min-[1920px]:px-[6vw]">
        <Image src="/brand/bookiewookie.webp" alt="" width={300} height={300} className="mr-8 hidden h-auto w-52 shrink-0 lg:block xl:w-72" />
        <AuthCard next={next}
          badge="Back to library"
          headline="Sign in to"
          italicWord="your library."
          subtext="Pick up where you left off. Your drafts, edits, and books are waiting."
          primaryLabel="Sign in"
          altPrompt="New to BookieWookie?"
          altLabel="Create an account"
          altHref="/signup"
        />
      </section>
    </main>
  );
}