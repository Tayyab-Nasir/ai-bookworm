import { AuthorHeader, AuthorPage } from "../../../components/AuthorShell";
import { AuthCard } from "../../../components/AuthCard";
import { safeNext, type AuthPageProps } from "../../../lib/auth/policy";

export default async function PasswordPage({ searchParams }: AuthPageProps) {
  const next = safeNext((await searchParams).next);
  return <AuthorPage><AuthorHeader />
    <section className="flex justify-center px-5 pb-16 pt-12">
      <AuthCard next={next} mode="reset-password" badge="Secure your account" headline="A new" italicWord="password."
        subtext="Choose a unique password with at least eight characters." primaryLabel="Update password"
        altPrompt="No changes needed?" altLabel="Back to dashboard" altHref="/dashboard" />
    </section>
  </AuthorPage>;
}
