import SiteBackground from "../../components/PageBackground";
import { SiteHeader } from "../../components/Header";
import { AuthCard } from "../../components/AuthCard";
import { safeNext, type AuthPageProps } from "../../lib/auth/policy";

export default async function ForgotPasswordPage({ searchParams }: AuthPageProps) {
  const next = safeNext((await searchParams).next);
  return <main className="relative isolate min-h-screen bg-black text-white">
    <SiteBackground /><SiteHeader authNext={next} />
    <section className="relative z-30 flex justify-center px-5 pb-16 pt-12">
      <AuthCard next={next} mode="forgot-password" badge="Account recovery" headline="Back to" italicWord="your stories."
        subtext="Enter your account email and we’ll send you a secure reset link." primaryLabel="Send reset email"
        altPrompt="Remember your password?" altLabel="Sign in" altHref="/login" />
    </section>
  </main>;
}
