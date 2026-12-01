// Moving into, between and out of photo spots smoothly (like the double-click flight): how long a move takes, how the
// photos fade meanwhile, and where Esc pulls the view back to (out of the ball, above and behind it).
import type { Pose, V3 } from './navmath';

/** A move over this many metres takes this long (ms): quick for the next spot, never sluggish from afar. */
export function transitionMs(distance: number): number {
  return Math.round(Math.min(1100, Math.max(450, 450 + 40 * distance)));
}

/**
 * How visible the photos are at a point of the move (t: 0…1, already eased). Coming from the 3D view the photos fade
 * in over the second half (the cloud first, then the picture); from spot to spot the old ones give way to the new.
 */
export function photoFades(t: number, fromSpot: boolean): { incoming: number; outgoing: number } {
  if (fromSpot) return { incoming: t, outgoing: 1 - t };
  return { incoming: Math.max(0, Math.min(1, (t - 0.5) / 0.5)), outgoing: 0 };
}

/** Out of the ball: 7 m back and 5 m up from the spot, still facing the way you looked, looking down at the spot. */
export function exitPose(center: V3, yaw: number, _pitch: number): Pose {
  // navmath's direction(yaw, 0): yaw 0 looks along +y, turning towards -x.
  const fx = -Math.sin(yaw), fy = Math.cos(yaw);
  const back = 7, up = 5;
  return {
    position: [center[0] - fx * back, center[1] - fy * back, center[2] + up],
    yaw,
    pitch: -Math.atan2(up, back),
  };
}
