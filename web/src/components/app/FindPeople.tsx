"use client";

import { useOpenSearch } from "./OpenProfile";

/** The one action offered by an empty screen. */
export function FindPeople() {
  const openSearch = useOpenSearch();
  return (
    <button type="button" className="btn btn--primary" onClick={openSearch}>
      Find people
    </button>
  );
}
