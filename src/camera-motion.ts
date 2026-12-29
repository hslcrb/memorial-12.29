// Carry displacement in metres or radians. For constant velocity v and
// response time t, the pending distance tends to v*t. Integrating that
// curve over each frame also preserves the final travel on key release.
class Axis {
  pending = 0;

  step(dt: number, response: number, velocity = 0) {
    if (!velocity && !this.pending) return 0;
    const total = this.pending + dt * velocity;
    const steady = response * velocity;
    this.pending = response
      ? steady + (this.pending - steady) * Math.exp(-dt / response)
      : 0;
    if (Math.abs(this.pending) < 0.00001) this.pending = 0;
    return total - this.pending;
  }
}

type Point = { x: number; z: number };
const pace = 1.62;
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));

export class CameraMotion {
  readonly keys = new Set<string>();
  destination: Point | null = null;
  yaw: number;
  pitch = -0.225;
  private turn = new Axis();
  private tilt = new Axis();
  private side = new Axis();
  private depth = new Axis();
  private walked = 0;
  private sway = 0;

  constructor(yaw: number) {
    this.yaw = yaw;
  }

  stop() {
    this.keys.clear();
    this.side.pending = this.depth.pending = 0;
    this.turn.pending = this.tilt.pending = 0;
    this.destination = null;
    this.sway = 0;
  }

  look(yaw: number, pitch: number) {
    this.turn.pending += yaw;
    this.tilt.pending =
      clamp(this.pitch + this.tilt.pending + pitch, -1.17, 1.12) - this.pitch;
  }

  pan(x: number, z: number) {
    this.side.pending += x;
    this.depth.pending += z;
  }

  private held(key: string) {
    return this.keys.has(key) ? 1 : 0;
  }

  advance(p: Point & { y: number }, dt: number, still: boolean) {
    const glance = still ? 0 : 0.018;
    this.yaw += this.turn.step(dt, glance, this.held("e") - this.held("q"));
    this.pitch += this.tilt.step(dt, glance);

    let vx = 0,
      vz = 0;
    if (this.destination) {
      // Account for travel that is already queued, including the final
      // fraction of a step. The camera settles exactly on the chosen point.
      const dx = this.destination.x - p.x - this.side.pending;
      const dz = this.destination.z - p.z - this.depth.pending;
      const distance = Math.hypot(dx, dz);
      if (distance <= dt * pace) {
        this.pan(dx, dz);
        this.destination = null;
      } else {
        vx = (pace * dx) / distance;
        vz = (pace * dz) / distance;
      }
    } else if (this.keys.size) {
      const forward = this.held("w") - this.held("s"),
        right = this.held("d") - this.held("a");
      const sin = Math.sin(this.yaw),
        cos = Math.cos(this.yaw);
      vx =
        forward * sin +
        right * cos +
        this.held("arrowright") -
        this.held("arrowleft");
      vz =
        -forward * cos +
        right * sin +
        this.held("arrowdown") -
        this.held("arrowup");
      const speed = pace / Math.max(1, Math.hypot(vx, vz));
      vx *= speed;
      vz *= speed;
    }

    const response = still ? 0 : 0.052;
    const x = p.x + this.side.step(dt, response, vx);
    const z = p.z + this.depth.step(dt, response, vz);
    const px = clamp(x, -5999940, 5999940),
      pz = clamp(z, 0.62, 3.5);
    if (x !== px) this.side.pending = 0;
    if (z !== pz) this.depth.pending = 0;
    const travel = Math.hypot(px - p.x, pz - p.z);
    p.x = px;
    p.z = pz;
    if (still) this.sway = 0;
    else if (dt && (travel || this.sway)) {
      this.walked += travel;
      const strength = Math.min(1, travel / (pace * dt));
      this.sway += (strength - this.sway) * -Math.expm1(-dt / 0.072);
      if (this.sway < 0.001) this.sway = 0;
    }
    p.y = 1.63 + this.sway * 0.009 * Math.sin(this.walked * 6.7);
  }
}
