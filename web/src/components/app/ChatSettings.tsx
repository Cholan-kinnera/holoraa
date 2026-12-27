"use client";

import { useEffect, useState } from "react";

import { getMySettingsAction, updateMySettingsAction } from "@/app/app/messages/actions";
import {
  RINGTONES,
  getRingtone,
  playSound,
  previewRingtone,
  setRingtone,
  setSoundsOn,
  soundsOn,
  unlockSounds,
  type Ringtone,
} from "@/lib/sounds";

import { NotificationSwitch } from "./DeviceSettings";

const OPTIONS = [
  { key: "readReceiptsEnabled", label: "Read receipts", note: "Show when you’ve read a message, and see when others have." },
  { key: "showLastSeen", label: "Online and last seen", note: "If you turn this off, you can’t see other people’s either." },
] as const;

type Settings = Record<(typeof OPTIONS)[number]["key"], boolean>;

export function ChatSettings({ userId, section }: { userId: string; section: "privacy" | "notifications" }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sounds, setSounds] = useState(true);
  const [tone, setTone] = useState<Ringtone>("chime");

  // Stored on this device, so it is read after the page loads.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSounds(soundsOn());
      setTone(getRingtone());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (section !== "privacy") return;
    getMySettingsAction()
      .then((res) => (res.ok ? setSettings(res.settings) : setError(res.message)))
      .catch(() => setError("Couldn’t load your settings."));
  }, [section]);

  async function change(key: keyof Settings, value: boolean) {
    setError(null);
    const res = await updateMySettingsAction({ [key]: value }).catch(() => null);
    if (res?.ok) setSettings(res.settings);
    else setError(res?.message ?? "Couldn’t save that.");
  }

  return (
    <fieldset className="chat-settings">
      <legend>{section === "privacy" ? "Who sees what" : "On this device"}</legend>
      {section === "privacy" && OPTIONS.map((o) => (
        <label key={o.key} className="chat-settings__row">
          <input type="checkbox" checked={settings?.[o.key] ?? false} disabled={!settings} onChange={(e) => void change(o.key, e.target.checked)} />
          <span>
            <span className="person__name">{o.label}</span>
            <span className="person__note">{o.note}</span>
          </span>
        </label>
      ))}
      {section === "notifications" && (
        <>
          <label className="chat-settings__row">
            <input
              type="checkbox"
              checked={sounds}
              onChange={(e) => {
                setSoundsOn(e.target.checked);
                setSounds(e.target.checked);
                unlockSounds();
                playSound("received");
              }}
            />
            <span>
              <span className="person__name">Sounds</span>
              <span className="person__note">For messages and calls, on this device.</span>
            </span>
          </label>
          <div className="ringtone" role="radiogroup" aria-labelledby="ringtone-label">
            <span id="ringtone-label" className="person__name">
              Ringtone
            </span>
            <span className="person__note">{sounds ? "Tap one to hear it." : "Turn sounds on to hear them."}</span>
            <div className="ringtone__choices">
              {(Object.keys(RINGTONES) as Ringtone[]).map((key) => (
                <label key={key} className="ringtone__choice">
                  <input
                    type="radio"
                    name="ringtone"
                    className="sr-only"
                    checked={tone === key}
                    onChange={() => {
                      setRingtone(key);
                      setTone(key);
                    }}
                    // Also when it is already chosen, to hear it again.
                    onClick={() => sounds && previewRingtone(key)}
                  />
                  {RINGTONES[key].label}
                </label>
              ))}
            </div>
          </div>
          <NotificationSwitch userId={userId} />
        </>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
