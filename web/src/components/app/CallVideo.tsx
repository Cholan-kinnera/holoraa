"use client";

import { useEffect, useRef } from "react";

/** A picture only: the call's sound plays from its own audio element. */
function Video({ track, className, label }: { track: MediaStreamTrack; className: string; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = new MediaStream([track]);
  }, [track]);
  return <video ref={ref} className={className} aria-label={label} autoPlay playsInline muted />;
}

export function CallVideo({
  name,
  remote,
  local,
  mirror,
}: {
  name: string;
  remote: MediaStreamTrack | null;
  local: MediaStreamTrack | null;
  mirror: boolean;
}) {
  return (
    <div className="call-video">
      {remote && <Video track={remote} className="call-video__remote" label={`Video from ${name}`} />}
      {local && (
        <Video
          track={local}
          className={`call-video__local${mirror ? " call-video__local--mirror" : ""}`}
          label="What you are showing"
        />
      )}
    </div>
  );
}
