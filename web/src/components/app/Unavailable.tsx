import Link from "next/link";

import { WakeRetry } from "@/components/app/WakeRetry";
import { BrandMark } from "@/components/ui/Brand";

/** Shown when the API cannot confirm a session. No application content is rendered. */
export function Unavailable() {
  return (
    <main className="auth">
      <div className="auth__card auth__card--center" role="status">
        <BrandMark size={36} />
        <p className="eyebrow">Holoraa</p>
        <h1 className="auth__title">Holoraa cannot be reached right now</h1>
        <p className="muted">Your session could not be confirmed yet, so nothing is shown.</p>
        <WakeRetry />
        <p className="faint">
          <Link href="/status">Check system status</Link>
        </p>
      </div>
    </main>
  );
}
