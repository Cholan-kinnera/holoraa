import type { FollowPerson } from "@/lib/auth/flows";

export type PeopleTab = "circle" | "followers" | "following";

const IN_TAB: Record<PeopleTab, (p: FollowPerson) => boolean> = {
  circle: (p) => p.youFollow && p.followsYou,
  followers: (p) => p.followsYou,
  following: (p) => p.youFollow,
};

export const personName = (p: FollowPerson) => p.displayName?.trim() || p.username;

export function parseTab(value: string | null): PeopleTab {
  return value === "followers" || value === "following" ? value : "circle";
}

/** The people in one tab whose name or username matches the search, by name. */
export function filterPeople(people: FollowPerson[], tab: PeopleTab, query = ""): FollowPerson[] {
  const q = query.trim().replace(/^@/, "").toLowerCase();
  return people
    .filter((p) => IN_TAB[tab](p) && (personName(p).toLowerCase().includes(q) || p.username.toLowerCase().includes(q)))
    .sort((a, b) => personName(a).localeCompare(personName(b)));
}
