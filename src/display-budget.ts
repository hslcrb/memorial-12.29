// Hardware signals only select the starting point. Every phone may fall
// back further when it misses frames, or recover after a sustained headroom.
export function displayBudget(
  compact: boolean,
  cores?: number,
  memory?: number,
) {
  const limited = (n?: number) => n !== undefined && n > 0 && n <= 4;
  const floor = !compact ? 0 : limited(cores) || limited(memory) ? 2 : 1;
  let level = floor,
    pressure = false,
    slow = 0,
    fast = 0;
  return {
    get level() {
      return level;
    },
    get pressure() {
      return pressure;
    },
    update(seconds: number) {
      if (!compact || seconds <= 0) return false;
      slow =
        seconds > (level === 2 ? 0.047 : 0.038)
          ? slow + (seconds > 0.075 && level === 2 ? 3 : 1)
          : Math.max(0, slow - 1);
      fast = seconds < 0.022 ? fast + 1 : 0;
      if (slow >= (level === 2 ? 24 : 18)) {
        if (level === 1) level = 2;
        else if (!pressure) pressure = true;
        else return false;
      } else if (fast >= 210) {
        if (pressure) pressure = false;
        else if (level > floor) level = floor;
        else return false;
      } else return false;
      slow = fast = 0;
      return true;
    },
  };
}
// The HTML inscription, reading dialog and pen canvas stay independent of
// the scene buffer. The GPU budget applies only to the moving shore.
export function pixelRatio(
  level: number,
  pressure: boolean,
  w: number,
  h: number,
  dpr: number,
) {
  const maxPixels = pressure
    ? 210000
    : level === 2
      ? 315000
      : level === 1
        ? 920000
        : 2400000;
  const scale = pressure ? 0.78 : level === 2 ? 0.95 : level === 1 ? 1.25 : 1.7;
  return Math.min(scale, dpr, Math.sqrt(maxPixels / Math.max(1, w * h)));
}
