import { useEffect, useId, useRef } from 'react';

export interface VideoTileProps {
  track: MediaStreamTrack;
  /** Accessible name, e.g. the participant's name. */
  label: string;
  /** Received video: reports its visible size so the server sends a fitting layer. */
  consumerId?: string;
  onReport?: (tileId: string, consumerId: string | undefined, height?: number) => void;
  /** Mirror the own camera preview. */
  mirrored?: boolean;
  className?: string;
}

/** Height used where the browser cannot measure layout (no ResizeObserver). */
const FALLBACK_HEIGHT = 180;

/** A camera video. Received videos only stream while the tile is on screen. */
export function VideoTile({
  track,
  label,
  consumerId,
  onReport,
  mirrored = false,
  className = '',
}: VideoTileProps) {
  const tileId = useId();
  const ref = useRef<HTMLVideoElement>(null);
  const reportRef = useRef(onReport);
  useEffect(() => {
    reportRef.current = onReport;
  });
  const reporting = onReport !== undefined;

  useEffect(() => {
    const video = ref.current;
    if (!video || typeof MediaStream === 'undefined') return;
    video.srcObject = new MediaStream([track]);
    video.play?.()?.catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [track]);

  useEffect(() => {
    const video = ref.current;
    if (!video || !consumerId || !reporting) return;
    let visible = true;
    let height = 0;
    const report = () =>
      reportRef.current?.(
        tileId,
        consumerId,
        visible ? Math.round(height * (window.devicePixelRatio || 1)) : 0,
      );
    const unregister = () => reportRef.current?.(tileId, undefined);

    if (typeof ResizeObserver === 'undefined') {
      height = video.clientHeight || FALLBACK_HEIGHT;
      report();
      return unregister;
    }
    const resize = new ResizeObserver(([entry]) => {
      height = entry?.contentRect.height ?? 0;
      report();
    });
    resize.observe(video);
    let intersect: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== 'undefined') {
      intersect = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? true;
        report();
      });
      intersect.observe(video);
    }
    return () => {
      resize.disconnect();
      intersect?.disconnect();
      unregister();
    };
  }, [tileId, consumerId, reporting]);

  return (
    <video
      ref={ref}
      aria-label={label}
      title={label}
      autoPlay
      playsInline
      muted
      className={`bg-slate-900 object-cover ${mirrored ? '-scale-x-100' : ''} ${className}`}
    />
  );
}
