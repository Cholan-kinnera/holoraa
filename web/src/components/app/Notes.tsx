"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { getNotesAction, setNoteAction } from "@/app/app/actions";
import type { Note } from "@/lib/auth/flows";

interface Answer {
  conversationId: string;
  userId: string;
  body: string;
}

interface NotesValue {
  /** Note text by user ID. */
  notes: Record<string, string>;
  /** Saves my note, or removes it with null. */
  save: (body: string | null) => Promise<{ ok: boolean; message?: string }>;
  /** Loads the notes again, for example after blocking someone. */
  reload: () => Promise<void>;
  /** A note being answered: it goes with the next message to that person. */
  answering: Answer | null;
  answer: (note: Answer | null) => void;
}

const NotesContext = createContext<NotesValue>({
  notes: {},
  save: async () => ({ ok: false }),
  reload: async () => {},
  answering: null,
  answer: () => {},
});

export const useNotes = () => useContext(NotesContext);

/**
 * Notes are loaded again on each navigation and when the window is focused.
 * ponytail: no live event; add one if waiting until then feels slow.
 */
export function NotesProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [list, setList] = useState<Note[]>([]);
  const notes = useMemo(() => Object.fromEntries(list.map((n) => [n.userId, n.body])), [list]);
  const [answering, answer] = useState<NotesValue["answering"]>(null);

  const load = useCallback(async () => {
    try {
      const res = await getNotesAction();
      if (res.ok) setList(res.notes);
    } catch {
      // Notes are a nicety; the chats work without them.
    }
  }, []);

  useEffect(() => {
    const refresh = () => void load();
    const first = window.setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener("focus", refresh);
    };
  }, [load, pathname]);

  // A tab left open must still drop notes after 24 hours, even if reloads fail.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const oldest = Date.now() - 24 * 60 * 60 * 1000;
      setList((current) => current.filter((n) => Date.parse(n.createdAt) > oldest));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Leaving a chat abandons the answer started there.
  useEffect(
    () => () => answer((a) => (a && pathname.endsWith(`/c/${a.conversationId}`) ? null : a)),
    [pathname],
  );

  const save = useCallback(
    async (body: string | null) => {
      const res = await setNoteAction(body).catch(() => null);
      if (res?.ok) await load();
      return res?.ok ? { ok: true } : { ok: false, message: res?.message ?? "Couldn’t save your note." };
    },
    [load],
  );

  const value = useMemo(
    () => ({ notes, save, reload: load, answering, answer }),
    [notes, save, load, answering],
  );
  return <NotesContext.Provider value={value}>{children}</NotesContext.Provider>;
}
