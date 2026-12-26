"use client";

import { createContext, useContext } from "react";

/** Opens a person's profile popup from anywhere in the signed-in app. */
export const OpenProfileContext = createContext<(username: string) => void>(() => {});

export const useOpenProfile = () => useContext(OpenProfileContext);

/** Opens people search, the way to start a new chat. */
export const OpenSearchContext = createContext<() => void>(() => {});

export const useOpenSearch = () => useContext(OpenSearchContext);
