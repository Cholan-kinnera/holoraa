import Link from "next/link";

import { BrandLogo } from "../ui/Brand";

const COLUMNS: ReadonlyArray<{ title: string; links: ReadonlyArray<{ href: string; label: string }> }> = [
  {
    title: "Product",
    links: [
      { href: "/#demo", label: "Demo" },
      { href: "/#journey", label: "Follow a message" },
      { href: "/#features", label: "What works today" },
      { href: "/status", label: "System status" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/sign-in", label: "Get started" },
      { href: "/sign-in", label: "Sign in" },
    ],
  },
  { title: "Legal", links: [{ href: "/privacy", label: "Privacy" }] },
];

export function Footer() {
  return (
    <footer className="foot">
      <div className="foot__inner">
        <div className="foot__brand">
          <BrandLogo size={26} />
          <p>One quiet place for the people who matter.</p>
        </div>
        {COLUMNS.map((column) => (
          <nav key={column.title} aria-label={column.title} className="foot__col">
            <h2>{column.title}</h2>
            <ul>
              {column.links.map((link) => (
                <li key={link.label}>
                  <Link href={link.href}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <p className="foot__legal">© 2026 Holoraa. No ads, no trackers, no data sales.</p>
    </footer>
  );
}
