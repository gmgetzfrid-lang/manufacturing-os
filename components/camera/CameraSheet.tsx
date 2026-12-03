"use client";
// CameraSheet: the app's own camera, for photos taken one after another
// without leaving the app. Each tap of the shutter adds a photo to the
// strip along the bottom (no "Use photo?" after every shot, the way the
// phone's camera app asks when a web page opens it); one tap on the main
// button hands them all back. Flash (where the phone allows it) and
// front/back are on the screen.
//
// When the browser can't open the camera here (blocked for the site, no
// camera, an old browser), it says so plainly and offers the phone's own
// camera app and the photo library instead, so a photo can always be
// taken.
//
//   <CameraSheet open title="Photos of X-31" onClose={...}
//     onDone={(files) => upload(files)} />
//
// Photos are JPEGs named like a phone names them (IMG_20261203_094112.jpg),
// so anything that dates photos by file name dates these to the shot.
import React from "react";
import { createPortal } from "react-dom";
import { Camera, ImagePlus, Loader2, SwitchCamera, X, Zap, ZapOff } from "lucide-react";

export type CameraFacing = "environment" | "user";

export type CameraSheetProps = {
  open: boolean;
  /** What the photos are for, at the top: "Photos of X-31". */
  title: string;
  /** Most photos to take; 1 hands the photo back the moment it's taken. */
  max?: number;
  /** Which camera first: the back one (default) or the selfie one. */
  facing?: CameraFacing;
  /** The main button's words for n photos ("Add 3 photos"). */
  doneLabel?: (n: number) => string;
  onClose: () => void;
  onDone: (files: File[]) => void;
};

type Shot = { file: File; url: string };
type State = "starting" | "live" | "blocked" | "none";

const JPEG_QUALITY = 0.88;
const pad = (n: number) => String(n).padStart(2, "0");

/** A phone-style name for a photo taken at `d`. */
export function photoName(d: Date, k = 0): string {
  const day = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `IMG_${day}_${time}${k ? `_${k}` : ""}.jpg`;
}

/** True when this browser can open a live camera in the page. */
export function canOpenCamera(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
}

export default function CameraSheet(props: CameraSheetProps): React.JSX.Element | null {
  if (!props.open || typeof document === "undefined") return null;
  return createPortal(<Sheet {...props} />, document.body);
}

function Sheet({ title, max = 50, facing: startFacing = "environment", doneLabel, onClose, onDone }: CameraSheetProps) {
  const video = React.useRef<HTMLVideoElement>(null);
  const stream = React.useRef<MediaStream | null>(null);
  const shutterRef = React.useRef<HTMLButtonElement>(null);
  const takeRef = React.useRef<HTMLInputElement>(null);
  const chooseRef = React.useRef<HTMLInputElement>(null);
  const [state, setState] = React.useState<State>(canOpenCamera() ? "starting" : "none");
  const [facing, setFacing] = React.useState<CameraFacing>(startFacing);
  const [shots, setShots] = React.useState<Shot[]>([]);
  const [torch, setTorch] = React.useState<boolean | null>(null); // null: the phone has none to switch
  const [flip, setFlip] = React.useState(false);
  const [blink, setBlink] = React.useState(0);
  const shotsRef = React.useRef<Shot[]>([]);
  React.useEffect(() => { shotsRef.current = shots; }, [shots]);

  const stop = React.useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  const start = React.useCallback(async (want: CameraFacing) => {
    if (!canOpenCamera()) { setState("none"); return; }
    stop();
    setState("starting");
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: want }, width: { ideal: 3840 }, height: { ideal: 2160 } },
      });
      stream.current = s;
      const v = video.current;
      if (v) { v.srcObject = s; await v.play().catch(() => undefined); }
      const track = s.getVideoTracks()[0];
      const caps = (track?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
      setTorch(caps.torch ? false : null);
      const cams = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput");
      setFlip(cams.length > 1);
      setState("live");
    } catch (e) {
      const name = (e as { name?: string })?.name;
      setState(name === "NotFoundError" || name === "OverconstrainedError" || name === "NotReadableError" ? "none" : "blocked");
    }
  }, [stop]);

  const facingRef = React.useRef(facing);
  React.useEffect(() => { facingRef.current = facing; }, [facing]);

  // Open the camera; let it go when the sheet closes or the app is put
  // away (a phone takes the camera back), and pick it up on return.
  React.useEffect(() => {
    void start(startFacing);
    const onVis = () => { if (document.hidden) stop(); else if (canOpenCamera()) void start(facingRef.current); };
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); stop(); };
  }, [start, stop, startFacing]);

  // Free the photos' previews when the sheet goes.
  React.useEffect(() => () => { shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url)); }, []);

  // Escape closes; the shutter has the focus to start with.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  React.useEffect(() => { if (state === "live") shutterRef.current?.focus(); }, [state]);

  const finish = React.useCallback((list: Shot[]) => {
    stop();
    onDone(list.map((s) => s.file));
  }, [onDone, stop]);

  const add = React.useCallback((files: File[]) => {
    if (!files.length) return;
    const next = [...shotsRef.current, ...files.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, max);
    setShots(next);
    if (max === 1) finish(next);
  }, [finish, max]);

  const snap = async () => {
    const v = video.current;
    if (!v || state !== "live" || shots.length >= max || !v.videoWidth) return;
    setBlink((b) => b + 1);
    try { navigator.vibrate?.(12); } catch { /* not every phone */ }
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    // The selfie camera shows mirrored; the photo is kept the right way round.
    ctx.drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", JPEG_QUALITY));
    if (!blob) return;
    const now = new Date();
    const same = shotsRef.current.filter((s) => s.file.name.startsWith(photoName(now).slice(0, -4))).length;
    add([new File([blob], photoName(now, same), { type: "image/jpeg", lastModified: now.getTime() })]);
  };

  const remove = (i: number) => {
    setShots((list) => { const gone = list[i]; if (gone) URL.revokeObjectURL(gone.url); return list.filter((_, k) => k !== i); });
    shutterRef.current?.focus();
  };

  const switchTorch = async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    try { await track.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch); }
    catch { setTorch(null); }
  };

  const turn = () => { const next = facing === "environment" ? "user" : "environment"; setFacing(next); void start(next); };

  const n = shots.length;
  const full = n >= max;
  const say = doneLabel ? doneLabel(n) : `Use ${n} photo${n === 1 ? "" : "s"}`;
  const round = "grid place-items-center w-12 h-12 rounded-full bg-black/45 text-white backdrop-blur-sm ui-press disabled:opacity-40";

  return (
    // Taps stay here: whatever opened the camera (a window that closes on a
    // tap outside it) never hears them.
    <div role="dialog" aria-modal="true" aria-label={title}
      onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[700] bg-black text-white flex flex-col select-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {/* Top: what it's for, and close. */}
      <div className="relative z-[2] flex items-center gap-2 px-3 h-14 shrink-0">
        <button type="button" onClick={onClose} aria-label="Close the camera" className={round}><X className="w-5 h-5" /></button>
        <p className="min-w-0 flex-1 text-center text-reading font-semibold truncate">{title}</p>
        {torch !== null
          ? <button type="button" onClick={() => void switchTorch()} aria-pressed={torch} aria-label={torch ? "Flash on" : "Flash off"} title={torch ? "Flash on" : "Flash off"} className={round}>{torch ? <Zap className="w-5 h-5 fill-current" /> : <ZapOff className="w-5 h-5" />}</button>
          : <span aria-hidden className="w-12" />}
      </div>

      {/* The view. */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <video ref={video} playsInline muted autoPlay aria-hidden
          className={`absolute inset-0 w-full h-full object-cover ${facing === "user" ? "-scale-x-100" : ""} ${state === "live" ? "" : "opacity-0"}`} />
        {blink > 0 && <span key={blink} aria-hidden className="cam-blink absolute inset-0 bg-white pointer-events-none" />}
        {state === "starting" && (
          <div className="absolute inset-0 grid place-items-center text-body text-white/80"><span className="inline-flex items-center gap-2"><Loader2 className="w-5 h-5 animate-spin" /> Opening the camera…</span></div>
        )}
        {(state === "blocked" || state === "none") && (
          <div className="absolute inset-0 grid place-items-center p-6">
            <div className="max-w-sm text-center">
              <Camera aria-hidden className="w-10 h-10 mx-auto text-white/70" />
              <p className="mt-3 text-reading font-semibold">{state === "blocked" ? "The camera is blocked for this site." : "This browser can't open the camera here."}</p>
              <p className="mt-1 text-body text-white/75">
                {state === "blocked"
                  ? "Allow the camera for this site in your browser's settings and open this again, or take the photos with your phone's camera app."
                  : "Take the photos with your phone's camera app, or pick ones you already took."}
              </p>
              <div className="mt-4 grid gap-2">
                <button type="button" onClick={() => takeRef.current?.click()} className="h-12 rounded-xl bg-white text-black text-reading font-semibold inline-flex items-center justify-center gap-2 ui-press"><Camera className="w-5 h-5" /> Use the camera app</button>
                <button type="button" onClick={() => chooseRef.current?.click()} className="h-12 rounded-xl border border-white/40 text-reading font-medium inline-flex items-center justify-center gap-2 ui-press"><ImagePlus className="w-5 h-5" /> Choose photos</button>
              </div>
            </div>
          </div>
        )}
        {full && max > 1 && state === "live" && (
          <p role="status" className="absolute top-3 inset-x-0 mx-auto w-fit px-3 py-1.5 rounded-full bg-black/60 text-body">That&apos;s {max}. Tap {say.toLowerCase()}.</p>
        )}
      </div>

      {/* The photos so far, newest last. */}
      {n > 0 && max > 1 && (
        <ol aria-label={`${n} photo${n === 1 ? "" : "s"} taken`} className="shrink-0 flex gap-2 overflow-x-auto px-3 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {shots.map((s, i) => (
            <li key={s.url} className="relative shrink-0 cam-pop">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of a photo just taken */}
              <img src={s.url} alt={`Photo ${i + 1}`} className="w-14 h-14 rounded-lg object-cover border border-white/30" />
              <button type="button" onClick={() => remove(i)} aria-label={`Delete photo ${i + 1}`}
                className="absolute -top-2 -right-2 w-8 h-8 grid place-items-center">
                <span className="w-6 h-6 grid place-items-center rounded-full bg-black/80 border border-white/40"><X className="w-3.5 h-3.5" /></span>
              </button>
            </li>
          ))}
        </ol>
      )}

      {/* Shutter, with flip on one side and the hand-back on the other
          (not while the camera can't open: the choices above stand in). */}
      <div className={`shrink-0 ${state === "blocked" || state === "none" ? "hidden" : "grid"} grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 pt-4 pb-5`}>
        <div className="justify-self-start">
          {flip && state === "live" && <button type="button" onClick={turn} aria-label="Switch camera" title="Switch camera" className={round}><SwitchCamera className="w-5 h-5" /></button>}
        </div>
        <button ref={shutterRef} type="button" onClick={() => void snap()} disabled={state !== "live" || full}
          aria-label={n ? `Take a photo (${n} so far)` : "Take a photo"}
          className="w-[76px] h-[76px] rounded-full border-4 border-white grid place-items-center disabled:opacity-40 focus-visible:outline-offset-4 ui-press">
          <span className="w-[60px] h-[60px] rounded-full bg-white" />
        </button>
        <div className="justify-self-end">
          {max > 1 && n > 0 && (
            <button type="button" onClick={() => finish(shots)}
              className="h-12 px-4 rounded-full bg-[var(--color-accent)] text-[var(--color-accent-fg)] text-reading font-semibold whitespace-nowrap ui-press">
              {say}
            </button>
          )}
        </div>
      </div>

      {/* The phone's own camera and the photo library, for when the live camera can't open. */}
      <input ref={takeRef} type="file" accept="image/*" capture={facing} tabIndex={-1} aria-hidden className="sr-only"
        onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      <input ref={chooseRef} type="file" accept="image/*" multiple={max > 1} tabIndex={-1} aria-hidden className="sr-only"
        onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
    </div>
  );
}
