import Link from "next/link";
import { redirect } from "next/navigation";

import { BrandLogo } from "@/components/ui/Brand";
import { getSession } from "@/lib/auth/server";

import { SignInForm, type SignInMode } from "./SignInForm";

export const metadata = {
  title: "Sign in",
  description: "Sign in to Holoraa, or create an account.",
};

const HEADINGS: Record<SignInMode, string> = {
  password: "Sign in",
  signup: "Create your account",
  reset: "Reset your password",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ expired?: string; code?: string }>;
}) {
  const session = await getSession();
  const { expired, code } = await searchParams;
  const mode: SignInMode = code === "signup" || code === "reset" ? code : "password";
  // A signed-in person may still ask for a code: that is how they reset a password.
  if (session.state === "signed-in" && mode === "password") {
    redirect("/app");
  }

  return (
    <main className="auth">
      <div className="auth__card">
        <Link href="/" className="brand auth__brand" aria-label="Holoraa home">
          <BrandLogo size={40} />
        </Link>
        <h1 className="auth__title">{HEADINGS[mode]}</h1>
        {session.state === "unavailable" ? (
          <p className="notice" role="status">
            Holoraa cannot be reached right now. Try again shortly.
          </p>
        ) : null}
        <SignInForm key={mode} mode={mode} expired={expired === "1"} />
      </div>
    </main>
  );
}
