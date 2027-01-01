"use client";

import { useEffect, useRef } from "react";

/** A picture only: the call's sound plays from its own audio element. */
export function Video({ track, className, label }: { track: MediaStreamTrack; className: string; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = new MediaStream([track]);
  }, [track]);
  return <video ref={ref} className={className} aria-label={label} autoPlay playsInline muted />;
}

/** Fills the call screen: them, with me in the corner, or me alone while it rings. */
export function CallVideo({
  name,
  remote,
  local,
  screen,
  fill,
  mirror,
}: {
  name: string;
  remote: MediaStreamTrack | null;
  local: MediaStreamTrack | null;
  /** A shared screen must not be cropped. */
  screen: boolean;
  /** Nobody else to show yet: my picture takes the whole screen. */
  fill: boolean;
  mirror: boolean;
}) {
  return (
    <>
      {remote && <Video track={remote} className={`call-video__remote${screen ? " call-video__remote--screen" : ""}`} label={`Video from ${name}`} />}
      {local && (
        <Video
          track={local}
          className={`call-video__local${fill ? " call-video__local--fill" : ""}${mirror ? " call-video__local--mirror" : ""}`}
          label="What you are showing"
        />
      )}
    </>
  );
}
