import Link from "next/link";

import { Avatar } from "../ui/Avatar";

/** `seats` is the real limit of each feature; the dashed seats are the ones still open. */
const FEATURES: ReadonlyArray<{ title: string; text: string; seats: number; people: readonly string[]; live?: boolean }> = [
  {
    title: "Groups",
    text: "Room for up to 12, encrypted like every chat. The name and picture are sealed too, and someone who joins later can’t read back.",
    seats: 12,
    people: ["aanya", "rohan", "tara", "kabir", "devika", "arjun", "zayn", "meera"],
  },
  {
    title: "Hangouts",
    text: "A room inside each group for up to 4. It never rings. Drop in with your voice or your camera, and leave when you like.",
    seats: 4,
    people: ["tara", "rohan", "devika"],
    live: true,
  },
  {
    title: "Calls",
    text: "Voice or video for two, with screen sharing. Encrypted between your devices, and your IP address stays hidden from the other person.",
    seats: 2,
    people: ["aanya", "arjun"],
    live: true,
  },
];

const WAVE = [5, 9, 14, 8, 18, 24, 15, 10, 20, 28, 17, 9, 13, 22, 12, 7, 16, 10, 6, 11, 19, 13, 7, 4];

export function Today() {
  return (
    <section className="lp-section td" id="features" aria-labelledby="features-title">
      <div className="td-head">
        <h2 id="features-title" className="lp-section__title">
          All of this works today
        </h2>
        <p className="lp-section__lede">
          Direct and group messages are end-to-end encrypted. Our encryption hasn’t had an outside security review yet.{" "}
          <Link href="/privacy">How we handle your data</Link>.
        </p>
      </div>
      <ul className="td-list">
        {FEATURES.map(({ title, text, seats, people, live }) => (
          <li key={title} className="td-row">
            <h3>{title}</h3>
            <p>{text}</p>
            <div className={live ? "td-seats td-seats--live" : "td-seats"} aria-hidden="true">
              {people.map((name) => (
                <Avatar key={name} src={`/people/${name}.webp`} alt="" size="md" />
              ))}
              {Array.from({ length: seats - people.length }, (_, i) => (
                <span key={i} className="td-seat" />
              ))}
            </div>
          </li>
        ))}
        <li className="td-row">
          <h3>Photos and voice notes</h3>
          <p>
            Locked in your browser before they upload, with the place and camera details left out of photos. Deleted after
            30 days unless one of you keeps the message.
          </p>
          <svg className="td-wave" viewBox="0 0 190 32" aria-hidden="true">
            {WAVE.map((h, i) => (
              <rect key={i} x={i * 8} y={16 - h / 2} width="3.5" height={h} rx="1.75" />
            ))}
          </svg>
        </li>
      </ul>
    </section>
  );
}
