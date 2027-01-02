import "@/app/landing.css";

import { Footer } from "./landing/Footer";
import { Moments } from "./landing/Moments";
import { Navbar } from "./landing/Navbar";
import { Story } from "./landing/Story";
import { Today } from "./landing/Today";
import { Avatar } from "./ui/Avatar";
import { ButtonLink } from "./ui/ButtonLink";

/**
 * The public landing page: show the app, don't describe it. The hero phone is
 * a working demo, the journey under it follows a message sent there, and the
 * rest are short scenes of things that already work. The
 * people pictured are stock portraits with invented names (public/people).
 */

const CHATS: ReadonlyArray<{ name: string; photo: string; text: string; time: string; unread?: number }> = [
  { name: "Aanya", photo: "aanya", text: "Saved you the last slice", time: "21:40", unread: 2 },
  { name: "Rohan", photo: "rohan", text: "That trail was unreal", time: "20:12" },
  { name: "Tara", photo: "tara", text: "Call me when you land?", time: "19:58", unread: 1 },
  { name: "Kabir", photo: "kabir", text: "Sent the photos to Mum", time: "18:03" },
  { name: "Devika", photo: "devika", text: "Okay but which one", time: "17:30" },
  { name: "Arjun", photo: "arjun", text: "Chai at 6?", time: "16:45", unread: 3 },
  { name: "Zayn", photo: "zayn", text: "Good luck tomorrow", time: "15:20" },
  { name: "Meera", photo: "meera", text: "Bring the playlist", time: "14:02" },
];

function ChatRow({ chat }: { chat: (typeof CHATS)[number] }) {
  return (
    <li className="strip__row">
      <Avatar src={`/people/${chat.photo}.webp`} alt={chat.name} size="md" />
      <span className="strip__text">
        <span className="strip__name">{chat.name}</span>
        <span className="strip__msg">{chat.text}</span>
      </span>
      <span className="strip__meta">
        <span>{chat.time}</span>
        {chat.unread ? <span className="strip__unread">{chat.unread}</span> : null}
      </span>
    </li>
  );
}

export function HoloraaApp() {
  return (
    <div className="lp lp--dark">
      <Navbar />

      <main id="main">
        <Story />

        <section className="strip" aria-labelledby="strip-title">
          <h2 id="strip-title" className="sr-only">
            Example chat list
          </h2>
          <div className="strip__track">
            <ul className="strip__list">
              {CHATS.map((chat) => (
                <ChatRow key={chat.name} chat={chat} />
              ))}
            </ul>
            <ul className="strip__list" aria-hidden="true">
              {CHATS.map((chat) => (
                <ChatRow key={chat.name} chat={chat} />
              ))}
            </ul>
          </div>
          <p className="strip__note">Example chats. Stock photos, invented names.</p>
        </section>

        <Moments />

        <Today />

        <section className="lp-closing" aria-labelledby="closing-title">
          <ul className="lp-closing__faces" aria-hidden="true">
            {CHATS.slice(0, 6).map((chat) => (
              <li key={chat.name}>
                <Avatar src={`/people/${chat.photo}.webp`} alt="" size="lg" />
              </li>
            ))}
          </ul>
          <h2 id="closing-title" className="lp-closing__title">
            Bring your people.
          </h2>
          <ButtonLink href="/sign-in">Get started</ButtonLink>
        </section>
      </main>

      <Footer />
    </div>
  );
}
