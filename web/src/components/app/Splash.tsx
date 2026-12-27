import { BrandMark } from "@/components/ui/Brand";

/** The logo while the session and chat list load, so there is never a blank screen. */
export function Splash() {
  return (
    <main className="splash" aria-busy="true" aria-label="Loading Holoraa">
      <BrandMark size={96} className="splash__mark" />
      <p className="splash__name">Holoraa</p>
    </main>
  );
}
