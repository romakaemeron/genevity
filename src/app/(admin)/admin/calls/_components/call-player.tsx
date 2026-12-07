"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAdminLocale } from "../../_i18n/context";
import type { Segment } from "@/lib/calls/types";
import { clock } from "./clock";

interface PlayerCtx {
  segments: Segment[];
  operatorSpeaker: string | null;
  current: number;
  active: number;
  seekTo: (sec: number) => void;
  audioRef: (el: HTMLAudioElement | null) => void;
  audioState: "ok" | "gone" | "error";
  onAudioError: () => void;
  src: string;
}

const Ctx = createContext<PlayerCtx | null>(null);

function usePlayer(): PlayerCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("CallPlayer context missing");
  return v;
}

/** Index of the segment playing at `t` (last one that started at or before t), or -1. */
function segmentAt(segments: Segment[], t: number): number {
  let idx = -1;
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].start <= t + 0.05) idx = i;
    else break;
  }
  return idx >= 0 && t <= segments[idx].end + 1.5 ? idx : -1;
}

/**
 * Shares one <audio> between the transcript and every timestamp on the call page:
 * the turning point, evidence links and transcript lines all seek the same player.
 */
export function CallPlayer({
  src, segments, operatorSpeaker, children,
}: { src: string; segments: Segment[]; operatorSpeaker: string | null; children: ReactNode }) {
  const el = useRef<HTMLAudioElement | null>(null);
  const [current, setCurrent] = useState(0);
  const [audioState, setAudioState] = useState<"ok" | "gone" | "error">("ok");

  const onTime = useCallback(() => setCurrent(el.current?.currentTime ?? 0), []);
  const audioRef = useCallback((node: HTMLAudioElement | null) => {
    el.current?.removeEventListener("timeupdate", onTime);
    el.current?.removeEventListener("seeked", onTime);
    el.current = node;
    node?.addEventListener("timeupdate", onTime);
    node?.addEventListener("seeked", onTime);
  }, [onTime]);

  const seekTo = useCallback((sec: number) => {
    const a = el.current;
    setCurrent(sec);
    if (!a) return;
    a.currentTime = sec;
    void a.play().catch(() => {});
    a.closest("section")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);

  // The <audio> element cannot see HTTP statuses: ask the route once to tell "gone" (410) from other failures.
  const onAudioError = useCallback(() => {
    fetch(src, { headers: { Range: "bytes=0-0" }, cache: "no-store" })
      .then((r) => setAudioState(r.status === 410 ? "gone" : "error"))
      .catch(() => setAudioState("error"));
  }, [src]);

  const active = segmentAt(segments, current);
  return (
    <Ctx.Provider value={{ segments, operatorSpeaker, current, active, seekTo, audioRef, audioState, onAudioError, src }}>
      {children}
    </Ctx.Provider>
  );
}

/** The audio element itself (or the reason it can't play). */
export function AudioBar() {
  const { audioRef, audioState, onAudioError, src } = usePlayer();
  const { t } = useAdminLocale();
  const c = t.callsSection.callPage;
  const local = useRef<HTMLAudioElement | null>(null);
  // An error raised while the server HTML loaded (before hydration) fires no React onError: check once on mount.
  useEffect(() => {
    if (local.current?.error) onAudioError();
  }, [onAudioError]);
  const setRefs = useCallback((node: HTMLAudioElement | null) => {
    local.current = node;
    audioRef(node);
  }, [audioRef]);
  if (audioState !== "ok") {
    return (
      <p role="status" className="rounded-xl bg-champagne-dark px-4 py-3 text-sm text-muted">
        {audioState === "gone" ? c.audioGone : c.audioError}
      </p>
    );
  }
  return <audio ref={setRefs} src={src} controls preload="metadata" onError={onAudioError} className="w-full" />;
}

/** A [m:ss] button that seeks the player to a segment (by index, as the analysis cites them). */
export function SeekSegment({ index, className }: { index: number; className?: string }) {
  const { segments, seekTo } = usePlayer();
  const { t } = useAdminLocale();
  const seg = segments[index];
  if (!seg) return null;
  return (
    <button
      type="button"
      onClick={() => seekTo(seg.start)}
      aria-label={t.callsSection.callPage.seek(clock(seg.start))}
      className={cn(
        "inline-flex items-center gap-1 rounded-md bg-main-subtle px-1.5 py-px font-medium tabular-nums text-main-darker",
        "hover:bg-main-lighter focus-visible:outline-2 focus-visible:outline-main",
        className,
      )}
    >
      <Play size={10} className="fill-current" aria-hidden />
      {clock(seg.start)}
    </button>
  );
}

/** Transcript with speaker colours; the playing line is highlighted and kept in view inside the box. */
export function Transcript() {
  const { segments, operatorSpeaker, active, seekTo } = usePlayer();
  const { t } = useAdminLocale();
  const c = t.callsSection.callPage;
  const box = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    const list = box.current;
    const row = list?.querySelector<HTMLElement>(`[data-seg="${active}"]`);
    if (!list || !row) return;
    const top = row.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTo({ top: Math.max(0, top - list.clientHeight / 3), behavior: "smooth" });
    }
  }, [active]);

  if (segments.length === 0) return <p className="text-sm text-muted">{c.noTranscript}</p>;
  // Before analysis nobody knows which channel is the operator: neutral "Спікер 1/2" labels.
  const speakers = [...new Set(segments.map((x) => x.speaker))];
  return (
    <ol ref={box} className="relative mt-4 flex max-h-[32rem] flex-col gap-1 overflow-y-auto pr-2">
      {segments.map((s, i) => {
        const isOp = operatorSpeaker !== null && s.speaker === operatorSpeaker;
        const label = operatorSpeaker === null ? c.speakerN(speakers.indexOf(s.speaker) + 1) : isOp ? c.speakerOperator : c.speakerPatient;
        return (
          <li
            key={i}
            data-seg={i}
            className={cn(
              "grid grid-cols-[3.5rem_1fr] gap-3 rounded-lg px-3 py-2 transition-colors",
              i === active ? "bg-champagne-darker" : isOp || operatorSpeaker === null ? "bg-champagne" : "bg-ice-subtle",
            )}
            aria-current={i === active ? "true" : undefined}
          >
            <button
              type="button"
              onClick={() => seekTo(s.start)}
              aria-label={c.seek(clock(s.start))}
              className="self-start pt-0.5 text-left text-xs tabular-nums text-muted hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-main"
            >
              [{clock(s.start)}]
            </button>
            <div className="min-w-0">
              <span className={cn("block text-[11px] font-semibold", isOp || operatorSpeaker === null ? "text-main-dark" : "text-ice-darker")}>
                {label}
              </span>
              <p className="text-sm leading-relaxed text-ink">{s.text}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
