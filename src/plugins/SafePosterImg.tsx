import { useEffect, useRef, useState } from "react";
import { useCustomCover } from "./customCovers";

/** Renders a work cover with custom-cover override, 1 transient retry, and clean initials fallback on error. */
export default function SafePosterImg({
  pluginId,
  mediaId,
  src,
  title,
  className = "",
  fallbackClassName = "",
}: {
  pluginId?: string;
  mediaId?: string;
  src?: string;
  title: string;
  className?: string;
  fallbackClassName?: string;
}) {
  const custom = useCustomCover(pluginId, mediaId);
  const effectiveSrc = custom || src;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    window.clearTimeout(timer.current);
    setFailed(false);
    setAttempt(0);
    return () => window.clearTimeout(timer.current);
  }, [effectiveSrc]);

  if (!effectiveSrc || failed) {
    return (
      <span
        aria-hidden="true"
        className={`hg-poster-fallback ${fallbackClassName}`}
      >
        {[...title].slice(0, 2).join("") || "HG"}
      </span>
    );
  }

  return (
    <img
      key={`${effectiveSrc}:${attempt}`}
      src={effectiveSrc}
      alt=""
      loading="lazy"
      className={className}
      onError={() => {
        if (custom || attempt > 0) setFailed(true);
        else timer.current = window.setTimeout(() => setAttempt(1), 800);
      }}
    />
  );
}
