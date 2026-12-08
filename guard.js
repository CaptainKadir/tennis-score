// Needs two presses within a window to fire. Used so a stray headset Play/Pause never undoes a point.
export function createPressGuard(windowMs = 2000) {
  let last = -Infinity;
  return {
    press(now) {
      if (now - last <= windowMs) { last = -Infinity; return true; }
      last = now;
      return false;
    },
  };
}
