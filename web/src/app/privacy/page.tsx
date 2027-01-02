import type { Metadata } from "next";

import { Footer } from "@/components/landing/Footer";
import { Navbar } from "@/components/landing/Navbar";

import "../landing.css";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Holoraa stores, why, and what it never does with your data.",
};

// Dynamic so the CSP nonce applies, like the landing page.
export const dynamic = "force-dynamic";

// TODO(owner): this summary follows docs/security/PRIVACY_AND_COMPLIANCE.md, which
// has not been reviewed by counsel. Add the contact address once it is decided.
export default function PrivacyPage() {
  return (
    <div className="lp">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Navbar />
      <main id="main" className="legal">
        <h1>Privacy</h1>
        <p>A plain summary of what Holoraa stores and why. It describes the service as it works today.</p>
        <p className="notice" role="note">
          Early access: this summary is a draft and has not had legal review yet.
        </p>

        <h2>What we store</h2>
        <ul>
          <li>Your email address, to send you a code when you create an account or reset your password.</li>
          <li>Your password, only as a salted hash. We can&apos;t read it.</li>
          <li>Your profile: username, display name and anything else you add to it.</li>
          <li>
            Your profile picture, if you add one. It is re-encoded to remove hidden details such as location. Signed-in
            people can see it; it is not end-to-end encrypted.
          </li>
          <li>
            Your messages and conversations, so they can be delivered to the people you talk to. Messages are
            stored encrypted, so we can&apos;t read them.
          </li>
          <li>
            When you were last connected, so the people you chat with can see it. You can turn that off in Settings,
            and then you can&apos;t see theirs either.
          </li>
          <li>
            Reactions are end-to-end encrypted like messages. We can see who reacted to which message and when, not
            what they chose.
          </li>
          <li>
            Each chat&apos;s theme, wallpaper and nicknames, and a line in the chat saying who changed them and when.
            Both of you can see these. They are not end-to-end encrypted. The newest 100 lines are kept.
          </li>
          <li>
            Temp chat messages only until they have been seen and either of you leaves the chat (after 1 minute if the
            app is only hidden or the connection drops) or turns temp chat off. Unseen ones are deleted after 24
            hours. This means the sender can tell that a temp message was seen, even with read receipts off.
            Screenshots and copies can&apos;t be prevented. You turn it on or off from the chat&apos;s ⋯ menu, or on a
            phone by pulling up past the newest message.
          </li>
          <li>
            Unsent drafts stay in this browser only. They are not sent to us, and signing out deletes them. Nothing is
            kept while temp chat is on.
          </li>
          <li>
            Your note, if you write one, for 24 hours. The people you chat with can see it; it is not end-to-end
            encrypted.
          </li>
          <li>
            If you turn on notifications, the address your browser gives us for this device, until you turn them off or
            sign out. Notifications go through the browser maker&apos;s push service (such as Google, Mozilla or Apple)
            and carry no content: no message text and no names.
          </li>
          <li>
            When you keep a message in Our Holorie, only which message was kept, never its text. Either of you can
            remove it. Temp chat messages can&apos;t be kept.
          </li>
          <li>One session cookie that keeps you signed in. It cannot be read by scripts on the page.</li>
        </ul>

        <h2>Groups</h2>
        <ul>
          <li>
            Group messages, the group&apos;s name and its picture are end-to-end encrypted. People added later
            don&apos;t see earlier messages.
          </li>
          <li>
            We can see who is in which group, who is an admin, who has read up to which message, and when messages are
            sent.
          </li>
          <li>
            Someone removed from a group keeps what they already received. Two people with a block between them can be
            in the same group; neither sees the other&apos;s messages there, and neither is told.
          </li>
        </ul>

        <h2>Photos and voice notes</h2>
        <ul>
          <li>
            They are encrypted in your browser with a key that travels only inside the encrypted message. We and
            Cloudflare, which stores the files, hold only scrambled bytes.
          </li>
          <li>
            A photo is redrawn before it is sent, so the place, time and camera details inside it are left out.
          </li>
          <li>
            We can see that a message has a file, when it was sent and its rough size, not whether it is a photo or a
            voice note. Cloudflare sees the IP address of whoever sends or opens one. The other person never does.
          </li>
          <li>
            Files are deleted after 30 days unless one of you keeps the message in Our Holorie. Deleting the message, the
            chat or your account, or a temp chat ending, closes the file at once; the scrambled copy is removed soon
            after, normally within half an hour. A file that was uploaded but never sent goes after about an hour.
          </li>
          <li>The other person can save or copy what you send.</li>
        </ul>

        <h2>Calls</h2>
        <ul>
          <li>
            Who called whom, when, for how long and whether it was answered is kept for 60 days, and shows as a line in
            your chat. We don&apos;t know if a camera or screen was used. After an account or chat is deleted, what is
            left no longer names it.
          </li>
          <li>
            Call audio, video and screen sharing are encrypted between the two devices. It goes through a Cloudflare relay, which cannot listen to
            or watch
            them, so your IP address is hidden from the other person. Your camera and screen are used only after you
            turn them on.
          </li>
          <li>The other person can record a call with other tools.</li>
        </ul>

        <h2>Hangouts</h2>
        <ul>
          <li>
            A group&apos;s hangout connects the people inside directly to each other, encrypted like a call and through
            the same Cloudflare relay. Your phone connects only to people on the group&apos;s signed member list.
          </li>
          <li>
            Group members can see who is inside. We keep no record of who was in a hangout, only how much relay traffic
            each account used in a month.
          </li>
          <li>Anyone inside can record it with other tools.</li>
        </ul>

        <h2>Reports</h2>
        <ul>
          <li>
            If you report someone, we store who reported whom, the reason, your note and up to five of their messages,
            only if you tick them. Those messages leave the encryption: Holoraa&apos;s owner can read them. Nothing else
            in the chat becomes readable.
          </li>
          <li>Only the owner of Holoraa can read reports. The person you report is not told.</li>
          <li>
            The owner can suspend an account. It is signed out and can’t sign in; nothing of it is deleted. To have a
            suspended account deleted, ask the owner.
          </li>
          <li>
            Reports are deleted after 90 days. Until then they stay even if a message or account in them is deleted. A
            deleted reporter is no longer named. The newest report about a suspended account stays while it is suspended.
          </li>
        </ul>

        <h2>What we protect</h2>
        <ul>
          <li>Passwords are stored only as salted hashes.</li>
          <li>Emailed codes are stored only as keyed hashes and expire after ten minutes.</li>
          <li>IP addresses are used only for rate limits and are stored only as keyed hashes.</li>
          <li>Everything travels over encrypted connections (HTTPS).</li>
          <li>
            Direct and group messages are end-to-end encrypted. They are encrypted in your browser and can be read only on your
            devices and those of the people in the chat. We store them, but we can&apos;t read them.
          </li>
          <li>
            Each browser gets its own keys. They never leave it, and signing out deletes them. A new browser or device
            starts empty: it can&apos;t read messages sent before it was set up.
          </li>
          <li>
            Each chat has a security code. Compare it with the other person to make sure nobody is in the middle.
          </li>
          <li>Messages sent before encryption arrived stay readable to us until their sender deletes them.</li>
        </ul>

        <h2 id="not-hidden">What encryption doesn&apos;t hide</h2>
        <ul>
          <li>
            We can see who talks to whom, when, and roughly how long each message is. We can&apos;t see what it says.
          </li>
          <li>
            Holoraa runs in your browser, so you trust the code our server sends. We load no third-party scripts and
            lock pages down with a strict content policy, but a native app would remove that trust entirely.
          </li>
          <li>Our encryption hasn&apos;t had an outside security review yet.</li>
        </ul>

        <h2>Deleting things</h2>
        <ul>
          <li>
            You can delete any message you sent, for both people. It is removed from our database, not hidden.
          </li>
          <li>
            You can delete your account from Settings. That removes your profile, email address, sessions, and every
            conversation you are part of, for both people.
          </li>
          <li>Delivery records that can contain message text are removed within an hour of delivery.</li>
          <li>Database backups kept by our host may hold deleted data until they expire.</li>
        </ul>

        <h2>What we never do</h2>
        <ul>
          <li>No ads, and no selling or sharing your data for advertising.</li>
          <li>No tracking pixels, analytics scripts or third-party content on our pages.</li>
          <li>No ranked feed built to keep you scrolling.</li>
        </ul>

        <h2>Who helps us run Holoraa</h2>
        <ul>
          <li>Render hosts the app and API.</li>
          <li>Neon hosts the database.</li>
          <li>
            Cloudflare relays calls and stores encrypted photos and voice notes, so it sees IP addresses but not what is
            said or shown.
          </li>
          <li>Resend delivers our code emails, so it sees your email address and the code.</li>
        </ul>
      </main>
      <Footer />
    </div>
  );
}
