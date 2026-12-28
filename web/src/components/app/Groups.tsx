"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent, type ReactNode } from "react";

import { joinGroupAction, leaveGroupAction } from "@/app/app/messages/groupActions";
import { ChatPreferenceItems } from "@/components/app/ChatPreferenceItems";
import { Avatar } from "@/components/ui/Avatar";
import { MAX_GROUP_NAME, MAX_GROUP_PEOPLE, MAX_GROUP_PICTURE } from "@/lib/e2e/group";
import { acceptMemberKeys, changeGroup, createGroup, groupViews, memberKeys, setGroupLook, subscribeGroups } from "@/lib/e2e/groupClient";
import type { Conversation } from "@/lib/messaging/flows";
import { personName, type Group, type GroupPerson } from "@/lib/messaging/groups";
import { chatName } from "@/lib/messaging/look";
import { useMessaging } from "@/lib/messaging/useMessaging";

/** A group's picture, or two of its people until it has one. */
export function ChatAvatar({ chat, me, alt, size }: { chat: Conversation; me?: string; alt: string; size: "md" | "lg" | "2xl" }) {
  const others = chat.group?.people.filter((p) => p.id !== me) ?? [];
  if (chat.peer.avatarUrl || others.length < 2) return <Avatar src={chat.peer.avatarUrl} alt={alt} size={size} />;
  return (
    <span className={`faces faces--${size}`} role="img" aria-label={alt}>
      {others.slice(0, 2).map((p) => (
        <Avatar key={p.id} src={p.avatarUrl} alt={personName(p)} />
      ))}
    </span>
  );
}

type Result = { ok: true } | { ok: false; message: string };

/** Runs one change at a time and keeps what went wrong to show. */
function useChange() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (what: () => Promise<Result>, done?: () => void) => {
    setBusy(true);
    setError(null);
    const res = await what().catch(() => ({ ok: false as const, message: "That didn’t go through. Try again." }));
    setBusy(false);
    if (res.ok) done?.();
    else setError(res.message);
  };
  return { busy, error, setError, run };
}

/** A small square JPEG, sealed together with the name, so it has to stay small. */
async function toPicture(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const side = Math.min(image.width, image.height);
  canvas
    .getContext("2d")!
    .drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 128, 128);
  image.close();
  for (const quality of [0.8, 0.6, 0.4, 0.25]) {
    const data = canvas.toDataURL("image/jpeg", quality).split(",")[1]!;
    if (data.length <= MAX_GROUP_PICTURE) return data;
  }
  throw new Error("too large");
}

const pictureUrl = (picture: string) => (picture ? `data:image/jpeg;base64,${picture}` : null);

function PicturePicker({ value, name, onPick, onError }: { value: string; name: string; onPick: (p: string) => void; onError: (m: string) => void }) {
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) toPicture(file).then(onPick).catch(() => onError("That picture couldn’t be used."));
  };
  return (
    <label className="group-picture">
      <Avatar src={pictureUrl(value)} alt={name || "Group"} size="xl" />
      <span className="link-button">{value ? "Change picture" : "Add picture"}</span>
      <input type="file" accept="image/*" className="sr-only" onChange={pick} />
    </label>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className="chat-details" aria-label={title} onClose={onClose}>
      <div className="chat-details__body">
        <header>
          <h2>{title}</h2>
          <button type="button" className="btn btn--ghost" onClick={() => ref.current?.close()}>
            Done
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/** The people I have a chat with: the ones I can put in a group. */
function contacts(conversations: Conversation[], not: Set<string>) {
  return conversations.filter((c) => !c.group && c.status !== "declined" && !not.has(c.peer.id));
}

function PeoplePicker({ choices, picked, max, onToggle }: { choices: Conversation[]; picked: string[]; max: number; onToggle: (id: string) => void }) {
  if (choices.length === 0) return <p className="muted">Nobody to add yet. Start a chat with someone first.</p>;
  return (
    <ul className="group-people">
      {choices.map((c) => (
        <li key={c.peer.id}>
          <label>
            <Avatar src={c.peer.avatarUrl} alt={chatName(c)} size="md" />
            <span className="group-people__name">{chatName(c)}</span>
            <input
              type="checkbox"
              checked={picked.includes(c.peer.id)}
              disabled={!picked.includes(c.peer.id) && picked.length >= max}
              onChange={() => onToggle(c.peer.id)}
            />
          </label>
        </li>
      ))}
    </ul>
  );
}

const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export function NewGroupDialog({ onClose }: { onClose: () => void }) {
  const { conversations, currentUserId, refreshConversations } = useMessaging();
  const router = useRouter();
  const [name, setName] = useState("");
  const [picture, setPicture] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, error, setError, run } = useChange();

  const create = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || picked.length === 0) {
      setError(!name.trim() ? "Give the group a name." : "Choose at least one person.");
      return;
    }
    let id = "";
    void run(
      async () => {
        const res = await createGroup(picked, name.trim(), picture);
        if (res.ok) id = res.id;
        return res;
      },
      () => {
        onClose();
        void refreshConversations();
        router.push(`/app/c/${id}`);
      },
    );
  };

  return (
    <Sheet title="New group" onClose={onClose}>
        <form className="group-form" onSubmit={create}>
          <PicturePicker value={picture} name={name} onPick={setPicture} onError={setError} />
          <label className="group-form__field">
            Group name
            <input value={name} maxLength={MAX_GROUP_NAME} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </label>
          <h3>
            Add people <span className="muted">({picked.length} of {MAX_GROUP_PEOPLE - 1})</span>
          </h3>
          <PeoplePicker
            choices={contacts(conversations, new Set([currentUserId ?? ""]))}
            picked={picked}
            max={MAX_GROUP_PEOPLE - 1}
            onToggle={(id) => setPicked((p) => toggled(p, id))}
          />
          <p className="muted">The name, picture and messages are end-to-end encrypted.</p>
          {error && (
            <p className="chat-look__error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? "Creating…" : "Create group"}
          </button>
        </form>
    </Sheet>
  );
}

/** The safety number with one member, to compare and accept. */
function KeyCheck({ group, person }: { group: Group; person: GroupPerson }) {
  const stuck = useSyncExternalStore(subscribeGroups, groupViews, groupViews).get(group.id)?.check === person.id;
  const [keys, setKeys] = useState<Awaited<ReturnType<typeof memberKeys>> | null>(null);
  const { busy, error, run } = useChange();
  const open = () =>
    void run(async () => {
      setKeys(await memberKeys(group.id, person.id));
      return { ok: true };
    });
  if (!keys) {
    return (
      <>
        <button type="button" disabled={busy} onClick={open}>
          Security code
        </button>
        {error && <p className="chat-look__error">{error}</p>}
      </>
    );
  }
  return (
    <div className="group-code">
      {keys.changed && <p role="alert">Their devices changed. Compare the code before you accept it.</p>}
      <p className="e2e__number" aria-label="Security code">
        {keys.safetyNumber}
      </p>
      {(keys.changed || stuck) && (
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() =>
            void run(
              async () => {
                await acceptMemberKeys(group, person.id, keys.theirKeys);
                return { ok: true };
              },
              () => setKeys({ ...keys, changed: false }),
            )
          }
        >
          I&apos;ve checked
        </button>
      )}
    </div>
  );
}

export function GroupDetails({
  conversation: c,
  onViewProfile,
  onReport,
  onClose,
}: {
  conversation: Conversation & { group: Group };
  onViewProfile: (username: string) => void;
  onReport: (person: GroupPerson) => void;
  onClose: () => void;
}) {
  const { conversations, currentUserId, refreshConversations } = useMessaging();
  const router = useRouter();
  const group = c.group;
  const admin = group.role === "admin";
  // Empty until the real name is open: the stand-in must not be saved over it.
  const [name, setName] = useState(() => groupViews().get(group.id)?.name ?? "");
  const listed = useSyncExternalStore(subscribeGroups, groupViews, groupViews).get(group.id)?.listed;
  const savedPicture = c.peer.avatarUrl?.startsWith("data:") ? c.peer.avatarUrl.split(",")[1]! : "";
  const [picture, setPicture] = useState(savedPicture);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string[] | null>(null);
  const [leaving, setLeaving] = useState(false);
  const { busy, error, setError, run } = useChange();
  const inGroup = new Set(group.people.map((p) => p.id));
  const changed = () => void refreshConversations();

  const saveLook = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) void run(() => setGroupLook(group.id, name.trim(), picture), changed);
    else setError("Give the group a name.");
  };
  const setRole = (id: string, role: "admin" | "member") =>
    void run(() => changeGroup(group.id, (m) => m.map((x) => (x[0] === id ? [id, role] : x))), changed);
  const remove = (id: string) => void run(() => changeGroup(group.id, (m) => m.filter((x) => x[0] !== id)), changed);
  const add = () =>
    void run(
      () => changeGroup(group.id, (m) => [...m.filter((x) => !adding!.includes(x[0])), ...adding!.map((id): [string, "member"] => [id, "member"])]),
      () => {
        setAdding(null);
        changed();
      },
    );
  const leave = () =>
    void run(
      () => leaveGroupAction(group.id),
      () => {
        changed();
        router.push("/app");
      },
    );

  return (
    <Sheet title="Group details" onClose={onClose}>
          {admin ? (
            <form className="group-form" onSubmit={saveLook}>
              <PicturePicker value={picture} name={name} onPick={setPicture} onError={setError} />
              <label className="group-form__field">
                Group name
                <input value={name} maxLength={MAX_GROUP_NAME} autoComplete="off" onChange={(e) => setName(e.target.value)} />
              </label>
              <button type="submit" className="btn btn--primary" disabled={busy || !name.trim()}>
                Save
              </button>
            </form>
          ) : (
            <div className="group-picture">
              <Avatar src={c.peer.avatarUrl} alt={chatName(c)} size="xl" />
              <strong>{chatName(c)}</strong>
            </div>
          )}
          {error && (
            <p className="chat-look__error" role="alert">
              {error}
            </p>
          )}

          <h3>
            People <span className="muted">({group.people.length} of {MAX_GROUP_PEOPLE})</span>
          </h3>
          <ul className="group-people">
            {group.people.map((p) => {
              const me = p.id === currentUserId;
              return (
                <li key={p.id}>
                  <button type="button" className="group-people__row" aria-expanded={open === p.id} disabled={me} onClick={() => setOpen(open === p.id ? null : p.id)}>
                    <Avatar src={p.avatarUrl} alt={personName(p)} size="md" />
                    <span className="group-people__name">{me ? "You" : personName(p)}</span>
                    <span className="muted">
                      {listed && !listed.includes(p.id) ? "Not on the signed list" : p.state === "invited" ? "Invited" : p.role === "admin" ? "Admin" : ""}
                    </span>
                  </button>
                  {open === p.id && (
                    <div className="chat-details__actions">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onViewProfile(p.username);
                        }}
                      >
                        View profile
                      </button>
                      {p.state === "active" && <KeyCheck group={group} person={p} />}
                      {admin && p.state === "active" && (
                        <button type="button" disabled={busy} onClick={() => setRole(p.id, p.role === "admin" ? "member" : "admin")}>
                          {p.role === "admin" ? "Remove as admin" : "Make admin"}
                        </button>
                      )}
                      {admin && (
                        <button type="button" className="chat-details__danger" disabled={busy} onClick={() => remove(p.id)}>
                          Remove from group
                        </button>
                      )}
                      <button
                        type="button"
                        className="chat-details__danger"
                        onClick={() => {
                          onClose();
                          onReport(p);
                        }}
                      >
                        Report
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {admin &&
            group.people.length < MAX_GROUP_PEOPLE &&
            (adding === null ? (
              <button type="button" className="btn btn--ghost" onClick={() => setAdding([])}>
                Add people
              </button>
            ) : (
              <div className="group-form">
                <PeoplePicker
                  choices={contacts(conversations, inGroup)}
                  picked={adding}
                  max={MAX_GROUP_PEOPLE - group.people.length}
                  onToggle={(id) => setAdding(toggled(adding, id))}
                />
                <button type="button" className="btn btn--primary" disabled={busy || adding.length === 0} onClick={add}>
                  Add
                </button>
                <p className="muted">New people don’t see earlier messages.</p>
              </div>
            ))}

          <div className="chat-details__actions">
            <ChatPreferenceItems conversation={c} onDone={onClose} />
            {!leaving ? (
              <button type="button" className="chat-details__danger" onClick={() => setLeaving(true)}>
                Leave group
              </button>
            ) : (
              <div className="chat-details__confirm" role="group" aria-label="Confirm leaving">
                <p>Leave this group? You’ll need to be invited to come back.</p>
                <button type="button" className="btn btn--ghost" autoFocus disabled={busy} onClick={() => setLeaving(false)}>
                  Cancel
                </button>
                <button type="button" className="btn btn--danger" disabled={busy} onClick={leave}>
                  Leave
                </button>
              </div>
            )}
          </div>
    </Sheet>
  );
}

/** In place of the composer until an invitation is answered. */
export function InviteBar({ group }: { group: Group }) {
  const { refreshConversations } = useMessaging();
  const router = useRouter();
  const { busy, error, run } = useChange();
  const answer = (join: boolean) =>
    void run(
      () => (join ? joinGroupAction(group.id) : leaveGroupAction(group.id)),
      () => {
        void refreshConversations();
        if (join) router.refresh();
        else router.push("/app");
      },
    );
  return (
    <div className="request-bar" role="region" aria-label="Group invitation" aria-busy={busy}>
      <div className="request-bar__text">
        <p className="request-bar__title">You’re invited to this group</p>
        <p className="request-bar__hint">Join to see its name and new messages.</p>
      </div>
      <div className="request-bar__actions">
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => answer(false)}>
          Decline
        </button>
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => answer(true)}>
          Join
        </button>
      </div>
      {error && (
        <p className="request-bar__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
