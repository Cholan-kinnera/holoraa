import { notFound, redirect } from "next/navigation";

import { ReportList } from "@/components/app/ReportList";
import { currentCookieHeader, getSession, readOnlyContext } from "@/lib/auth/server";
import { listReports } from "@/lib/messaging/flows";

export const dynamic = "force-dynamic";

// The title names nothing: for everyone but the owner this page does not exist.
export const metadata = { title: "Holoraa" };

export default async function ReportsPage() {
  const session = await getSession();
  if (session.state !== "signed-in") redirect("/sign-in");
  const context = await readOnlyContext();
  const res = context.ok ? await listReports(context.client, { cookieHeader: await currentCookieHeader() }) : context;
  if (res.ok && res.reports === null) notFound();
  return (
    <section className="page" aria-labelledby="reports-title">
      <h1 id="reports-title" className="page__title">
        Reports
      </h1>
      {res.ok ? (
        <ReportList reports={res.reports!} />
      ) : (
        <p className="alert" role="alert">
          {res.message}
        </p>
      )}
    </section>
  );
}
