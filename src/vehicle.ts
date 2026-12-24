import { streamStatic, unstream } from './stream.ts';
// Car physics: raycast suspension, spinning wheels with a combined-slip tyre,
// engine + gearbox + AWD, and the driving aids that make keys feel precise.
// Axes: +Z forward, +X left, +Y up. Positive steer turns left.
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { SURFACES, type Surface, type Terrain } from './terrain.ts';
import { addSolid, removeSolid, free as roomFor, type Solid } from './crash.ts';

/** All the numbers that define how the car feels. */
export const TUNE = {
  mass: 1400,
  inertia: { x: 2300, y: 3400, z: 750 },
  comHeight: 0.42,          // centre of mass above the ground, m
  wheelRadius: 0.384,
  wheelInertia: 1.7,        // kg·m²

  suspensionRest: 0.30,
  suspensionTravel: 0.17,
  spring: 33000,            // soft enough to sink, dive and rebound
  damper: 3100,             // on compression: soft, so bumps and kerbs are swallowed
  reboundDamper: 4300,      // on extension: firmer, so the car does not bounce back up
  antiRoll: 19000,          // springs, dampers and bars are for 1400 kg: step() scales them by the mass
  rollBalance: 0.15,        // share of roll stiffness moved to the front: the nose gives up grip first
  forceHeight: 0.03,        // tyre forces act near the road, so weight really shifts
  // the body swinging on top of the chassis: the "passengers in a braking bus" effect
  swayFrequency: 9,         // rad/s
  swayDamping: 0.32,        // below 1 = it swings past and comes back
  bodyPitch: 0.0028,        // rad per m/s² of braking or acceleration
  bodyRoll: 0.0008,         // rad per m/s² of cornering (visible lean on top of the springs)

  gripFront: 1.18,           // friction coefficient on asphalt
  gripRear: 1.3,           // a bit more at the back: stable unless provoked
  loadSensitivity: 0.14,
  peakSlip: 0.155,           // slip angle (rad) of maximum side force
  peakSlipRatio: 0.11,      // wheel slip of maximum drive/brake force
  relaxation: 0.45,        // side force builds over this distance: a touch of weight         // m of rolling before side force has fully built up

  gears: [3.1, 2.15, 1.62, 1.28, 1.05, 0.88],
  finalDrive: 3.6,
  redline: 7600,
  torque: [[900, 340], [2500, 470], [4500, 560], [6000, 540], [7200, 480], [7900, 300]],
  rearDrive: 0.62,          // share of engine torque on the rear axle
  diffLock: 0.5,
  shiftTime: 0.12,
  brakeTorque: 5600,        // N·m, all wheels together
  brakeFront: 0.6,
  tractionControl: 1.35,    // how far past the grip peak the driven wheels may spin

  maxSteer: 0.6,
  steerRate: 3.6,           // rad/s
  yawDamping: 5500,         // stability help; more = feels on rails
  driftAngle: 0.6,          // rad held in a drift at full lock
  maxDrift: 0.85,            // rad; in a drift, past this the game helps you not to spin
  drag: 0.6,                // N per (m/s)², driving forwards
  looseGrip: 1,             // grip off the asphalt: more for the ones made for it
  soft: 1,                  // how much soft ground holds this car back: less for the ones made for it
  sideDrag: 2.4,            // the flank is a much bigger sail than the nose
  downforceFront: 0.45,     // N per (m/s)², pressing on each axle
  downforceRear: 0.7,       // more at the back: the faster, the more stable
  engineBraking: 0.011,     // N·m per rpm when the throttle is closed
  power: 1,                 // engine strength multiplier
  launchTwitch: 1,          // how much the car squirms when pulling away hard
  overload: 1,              // how readily the tail lets go when full lock is held
  driftCamera: 1,           // how far the camera stays behind in a slide
  spin: 1,                  // how freely the car can be spun right round
  driftSlip: 0.38,          // rear grip given up while drifting
  camHeight: 1, camDist: 1, camLag: 1, camShake: 1, camFov: 1, camRush: 1, camLook: 1,
};

export interface Controls { throttle: number; brake: number; steer: number; handbrake: boolean; }

export interface Wheel {
  mount: Vector3;           // suspension top, in car space
  front: boolean;
  left: boolean;
  compression: number;
  length: number;           // current suspension length
  spin: number;             // visual rotation, rad
  omega: number;            // wheel speed, rad/s
  alpha: number;            // lagged slip angle
  grounded: boolean;
  slip: number;             // how much it slides beyond the grip peak, for effects
  contact: Vector3;
}

// Fences, lamps and boards are not solid to the car (see smash() in props.ts), so that a thin panel
// can never wedge under it or act as a ramp.
// Cars do not meet each other in the physics engine either: that is crash.ts. Neither do their wheels,
// or one could drive up another and be launched. A wreck (traffic.ts) is in the engine but not for cars.
export const CAR_GROUPS = 0x0002fff9, LIGHT_GROUPS = 0x0004fffd, WRECK_GROUPS = 0x0008fffd;

// one curve for the whole tyre: rises to 1 at slip = 1, then eases down to 0.85
const C = 1.35, B = Math.tan(Math.PI / (2 * C));
export const tyreCurve = (slip: number) => Math.sin(C * Math.atan(B * slip));

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const step01 = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
function engineTorque(rpm: number, t: number[][]) {
  if (rpm <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++)
    if (rpm <= t[i][0]) return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * (rpm - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
  return 0;
}

const gas_ = (c: Controls) => c.throttle > 0.4;

/** Working vectors of `step`, shared by all cars: it runs a thousand times a second and more, and fresh ones each
 *  time were rubbish for the phone to clear away in the middle of a frame. */
const S = {
  pos: new Vector3(), q: new Quaternion(), up: new Vector3(), forward: new Vector3(), left: new Vector3(),
  vel: new Vector3(), angvel: new Vector3(), cv: new Vector3(), dir: new Vector3(), side: new Vector3(),
  at: new Vector3(), force: new Vector3(), down: { x: 0, y: 0, z: 0 },
  hits: [0, 1, 2, 3].map(() => ({ origin: new Vector3(), normal: new Vector3() })),
};

let RAY: RAPIER.Ray | undefined;
export class Vehicle {
  /** this car's own handling; several cars can differ (see tuneFor in cars.ts) */
  tune: typeof TUNE = TUNE;
  readonly body: RAPIER.RigidBody;
  readonly wheels: Wheel[] = [];
  steerAngle = 0;
  speed = 0;                // m/s along the car's nose, negative when reversing
  gear = 1;
  rpm = 1000;
  shifting = 0;             // s left of the current gear change
  slide = 0;                // angle between nose and direction of travel
  accel = 0;                // smoothed forward acceleration, m/s²
  surface: Surface = SURFACES.asphalt;
  reversing = false;
  pitch = 0;                // visible swing of the body, rad (+ = nose down)
  lean = 0;                 // visible roll of the body, rad
  impact = 0;               // m/s of sudden speed change from the last hit, for sound and camera
  stunned = 0;              // s during which the driving aids stay out of a crash
  private pitchVel = 0;
  private leanVel = 0;
  private lastVel = new Vector3();
  loose = 0;                // 0..1: the driven rear tyres are giving way under power
  strain = 0;               // 0..1: the tail giving way after full lock was held too long
  spinning = 0;             // 0..1: a slide that keeps being fed; at 1 nothing stops the car coming round
  donut = 0;                // 0..1: the driver is spinning the car on purpose
  private donutHeld = 0;
  private donutSide = 0;
  private stuckFor = 0;
  private load = 0;         // the throttle as the chassis feels it, 0..1
  private held = 0;         // s of full lock at speed
  private launch = 0;       // s since a hard start began
  private launchSide = 1;
  private launchPhase = 0;
  private massNow = 0;
  drifting = 0;             // 1 while a drift started by the handbrake is being held
  private driftHold = 0;    // 0..1: how much of the drift aid is in, so it never arrives at once

  private world: RAPIER.World;
  private terrain: Terrain;
  private wheelbase = 2.8;
  private hull!: RAPIER.Collider;
  /** s for which other cars pass through this one (after being put back on the road) */
  ghost = 0;
  /** this car as crash.ts sees it */
  readonly solid: Solid;
  private frontZ = 1.45;

  constructor(world: RAPIER.World, terrain: Terrain, wheelPositions: Vector3[], spawn: Vector3, yaw: number) {
    this.world = world;
    this.terrain = terrain;
    const T = this.tune;
    this.massNow = T.mass;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, spawn.y, spawn.z)
        .setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw))
        .setCcdEnabled(true)
        .setCanSleep(false)
        .setAdditionalMassProperties(T.mass, { x: 0, y: 0, z: 0 }, T.inertia, { x: 0, y: 0, z: 0, w: 1 }));
    // body origin = centre of mass; the collision box sits above wheel level
    this.hull = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(0.9, 0.22, 2.1, 0.12)
        .setTranslation(0, 0.34, 0).setDensity(0).setFriction(0.25).setRestitution(0.25).setCollisionGroups(CAR_GROUPS),
      this.body);

    // wheelPositions are given relative to the ground under the car's centre
    for (const p of wheelPositions) {
      const mountY = T.wheelRadius - T.comHeight + T.suspensionRest - 0.065;
      this.wheels.push({
        mount: new Vector3(p.x, mountY, p.z), front: p.z > 0, left: p.x > 0, compression: 0,
        length: T.suspensionRest, spin: 0, omega: 0, alpha: 0, grounded: false, slip: 0, contact: new Vector3(),
      });
    }
    const front = wheelPositions.find(p => p.z > 0)!, rear = wheelPositions.find(p => p.z < 0)!;
    this.frontZ = front.z;
    this.wheelbase = front.z - rear.z;
    this.solid = this.asSolid();
    addSolid(world, this.solid);
  }

  private asSolid(): Solid {
    const vehicle = this;
    return {
      x: 0, y: 0, z: 0, fx: 0, fz: 1, vx: 0, vz: 0, w: 0, hw: 1, hl: 2.2, mass: 1400, inertia: 3400,
      kind: 'player', loose: true,
      read() {
        const b = vehicle.body, p = b.translation(), q = b.rotation(), v = b.linvel(), half = vehicle.hull.halfExtents()!;
        const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y), flat = Math.hypot(fx, fz) || 1;
        this.x = p.x; this.y = p.y; this.z = p.z; this.fx = fx / flat; this.fz = fz / flat;
        this.vx = v.x; this.vz = v.z; this.w = b.angvel().y;
        this.hw = half.x + 0.12; this.hl = half.z + 0.12;
        this.mass = vehicle.tune.mass; this.inertia = vehicle.tune.inertia.y * this.mass / 1400;
        return vehicle.ghost <= 0;
      },
      push(dvx, dvz, dw, dx, dz) {
        const b = vehicle.body, p = b.translation(), v = b.linvel(), w = b.angvel();
        b.setTranslation({ x: p.x + dx, y: p.y, z: p.z + dz }, true);
        b.setLinvel({ x: v.x + dvx, y: v.y, z: v.z + dvz }, true);
        // blows add up over a few steps: never faster round than a second and a half per turn
        if (dw) b.setAngvel({ x: w.x, y: clamp(w.y + dw, -Math.max(4, Math.abs(w.y)), Math.max(4, Math.abs(w.y))), z: w.z }, true);
      },
    };
  }

  remove() {
    removeSolid(this.world, this.solid);
    unstream(this.world, this);
    this.world.removeRigidBody(this.body);
  }

  /** Takes the size of another car: where its wheels are, how big they and its body are. */
  fit(wheelPositions: Vector3[], radius: number, halfWidth: number, halfLength: number) {
    this.wheels.forEach((w, i) => {
      w.mount.set(wheelPositions[i].x, radius - this.tune.comHeight + this.tune.suspensionRest - 0.065, wheelPositions[i].z);
    });
    const front = wheelPositions.find(p => p.z > 0)!, rear = wheelPositions.find(p => p.z < 0)!;
    this.frontZ = front.z;
    this.wheelbase = front.z - rear.z;
    this.hull.setHalfExtents({ x: halfWidth - 0.1, y: 0.22, z: halfLength - 0.1 });
  }

  reset(position: Vector3, yaw: number) {
    this.body.setTranslation(position, true);
    this.body.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steerAngle = this.accel = this.slide = this.speed = 0;
    this.gear = 1;
    this.drifting = this.driftHold = this.loose = this.strain = this.spinning = this.held = this.launch = this.load = 0;
    this.donut = this.donutHeld = this.stuckFor = 0;
    this.pitch = this.lean = this.pitchVel = this.leanVel = this.impact = this.stunned = 0;
    this.lastVel.set(0, 0, 0);
    for (const w of this.wheels) w.omega = w.alpha = 0;
  }

  /** Sets the wheels rolling to match a speed given from outside (tests, respawns). */
  roll(speed: number) {
    for (const w of this.wheels) w.omega = speed / this.tune.wheelRadius;
    this.drifting = this.driftHold = this.loose = this.strain = this.spinning = this.held = this.launch = 0;
    this.speed = speed;
    this.lastVel.copy(this.body.linvel() as Vector3);
    while (this.gear < this.tune.gears.length && this.rpmAt(speed, this.gear) > 7000) this.gear++;
  }

  private rpmAt(speed: number, gear: number) {
    return Math.abs(speed) / this.tune.wheelRadius * this.tune.gears[gear - 1] * this.tune.finalDrive * 60 / (2 * Math.PI);
  }

  step(dt: number, c: Controls) {
    // never solid again while inside another car: that would throw both apart
    if (this.ghost > 0 && !(this.ghost = Math.max(0, this.ghost - dt)) && !roomFor(this.world, this.solid)) this.ghost = dt;
    const at = this.body.translation();
    streamStatic(this.world, at.x, at.z, this);
    const T = this.tune, body = this.body, R = T.wheelRadius;
    // the weight slider: springs grow with the mass so the ride height stays
    const heft = T.mass / 1400;
    if (T.mass !== this.massNow) {
      body.setAdditionalMassProperties(T.mass, { x: 0, y: 0, z: 0 },
        { x: T.inertia.x * heft, y: T.inertia.y * heft, z: T.inertia.z * heft }, { x: 0, y: 0, z: 0, w: 1 }, true);
      this.massNow = T.mass;
    }
    body.resetForces(false);
    body.resetTorques(false);

    const pos = S.pos.copy(body.translation() as Vector3);
    const q = S.q.copy(body.rotation() as Quaternion);
    const up = S.up.set(0, 1, 0).applyQuaternion(q);
    const forward = S.forward.set(0, 0, 1).applyQuaternion(q);
    const leftAxis = S.left.set(1, 0, 0).applyQuaternion(q);
    const vel = S.vel.copy(body.linvel() as Vector3);
    const angvel = S.angvel.copy(body.angvel() as Vector3);
    // the last guard against being thrown into the sky or set spinning like a top, whatever it was that hit
    if (vel.y > 14 || angvel.length() > 7) {
      vel.y = Math.min(vel.y, 14);
      angvel.clampLength(0, 7);
      body.setLinvel(vel, true);
      body.setAngvel(angvel, true);
    }
    // a change of velocity no tyre could cause means we hit something
    const jolt = vel.distanceTo(this.lastVel);
    this.lastVel.copy(vel);
    this.stunned = Math.max(0, this.stunned - dt);
    if (jolt / dt > 45 && jolt > 0.45) {
      this.impact = jolt;
      this.stunned = Math.min(1.1, 0.25 + jolt * 0.07);
      // the body is thrown towards the blow
      this.pitchVel += clamp(jolt, 0, 9) * 0.07;
      this.leanVel += clamp(angvel.y, -2, 2) * 0.25;
    }
    const before = this.speed;
    this.speed = vel.dot(forward);
    this.accel += ((this.speed - before) / dt - this.accel) * Math.min(1, dt * 8);
    const absSpeed = Math.abs(this.speed);
    const yawRate = angvel.dot(up);
    const vSide = vel.dot(leftAxis);
    this.slide = absSpeed > 3 && this.speed > 0 ? Math.atan2(vSide, this.speed) : 0;

    // turning on the power asks more of the driver; off it the car is eager and forgiving
    this.load += ((this.reversing ? 0 : c.throttle) - this.load) * Math.min(1, dt * 6);
    const free = 1 - this.load;

    // --- rear-wheel drive: full throttle with a lot of lock at low or middle speed breaks the tail loose.
    // Easing off the throttle or the wheel brings it back; at high speed the car is settled.
    const rwd = step01(0.62, 1, T.rearDrive);
    const provoke = c.throttle > 0.4 && !this.reversing ? rwd * step01(0.55, 1, Math.abs(c.steer))
      * step01(5, 10, this.speed) * (1 - step01(17, 29, this.speed)) : 0;
    this.loose += (provoke - this.loose) * Math.min(1, dt * (provoke > this.loose ? 2.1 : 6));

    // --- holding full lock: a short press turns, a long one lets the tail creep out, more the longer it is
    // held and the harder the throttle. Easing either one brings it back just as gradually.
    const holdingLock = Math.abs(c.steer) > 0.85 && c.steer * this.slide <= 0.05 && this.speed > 11 && !c.handbrake && this.drifting < 0.5;
    this.held = holdingLock && this.load > 0.3 ? Math.min(4, this.held + dt * step01(11, 22, this.speed) * (0.4 + 0.8 * this.load))
      : Math.max(0, this.held - dt * 3);
    const give = step01(0.6, 3.6, this.held) * Math.min(1.15, T.overload);
    this.strain += (give - this.strain) * Math.min(1, dt * (give > this.strain ? 3 : 4));

    // --- spinning out: only for one who keeps feeding a big slide - full lock into it with the power or the
    // handbrake on. Steering against the slide or lifting off takes it back.
    const into = c.steer * this.slide < 0;
    const feeding = into && Math.abs(c.steer) > 0.7 && Math.hypot(this.speed, vSide) > 9 && Math.abs(this.slide) > 0.25 && (this.load > 0.75 || c.handbrake);
    const counter = !into && Math.abs(c.steer) > 0.2 && Math.abs(this.slide) > 0.05;
    this.spinning = clamp(this.spinning + dt * (feeding
      ? (c.handbrake ? 1.1 * step01(8, 18, Math.hypot(this.speed, vSide)) : 0.24 * step01(0.25, 0.5, Math.abs(this.slide)) * step01(6, 14, Math.hypot(this.speed, vSide)))
      : counter ? -4 : this.load < 0.4 && !c.handbrake ? -1.5 : -0.5), 0, 1);

    // --- spinning right round: full lock held with the power or the handbrake. Steering back or
    // letting both go ends it, so it is always the driver's to catch.
    const side_ = Math.abs(c.steer) > 0.82 ? Math.sign(c.steer) : 0;
    const pace = Math.hypot(this.speed, vSide);
    const byHand = c.handbrake && pace > 5;
    const byPower = c.throttle > 0.8 && !this.reversing && (pace < 12 || this.drifting > 0.5 && Math.abs(this.slide) > 0.3);
    if (this.donut > 0.05 ? side_ === this.donutSide && (c.throttle > 0.5 || c.handbrake) : side_ !== 0 && (byHand || byPower)) {
      if (side_ !== this.donutSide) { this.donutSide = side_; this.donutHeld = 0; }
      this.donutHeld += dt * T.spin * (byHand ? 2.2 : pace < 12 ? 1 : 0.7);
    } else this.donutHeld = 0;
    const spinTo = this.donutHeld > 1.2 ? Math.min(1, 0.4 + 0.6 * T.rearDrive) : 0;
    this.donut += clamp(spinTo - this.donut, -dt * 5, dt * 2);

    // --- hard start: the tail squirms to one side, differently every time ---
    if (this.speed < 1.5 && c.throttle < 0.1) this.launch = 0;
    if (c.throttle > 0.6 && !this.reversing) {
      if (this.launch === 0) {
        this.launchSide = Math.random() < 0.5 ? -1 : 1;
        this.launchPhase = Math.random() * 2;
      }
      this.launch += dt;
    }

    // --- drifting: the handbrake starts it, throttle plus lock into the corner keeps it going ---
    const holding = gas_(c) && Math.abs(this.slide) > 0.12 && c.steer * this.slide <= 0;
    // a tail let out by holding the wheel turns into an ordinary drift, to be held or caught like one
    if (c.handbrake && absSpeed > 8 || this.strain > 0.45 && Math.abs(this.slide) > 0.16 && gas_(c)) this.drifting = 1;
    else if (holding && this.drifting > 0.25) this.drifting = 1;
    // easing the wheel for a moment does not end it; steering against the slide does, sooner
    else this.drifting = Math.max(0, this.drifting - dt * (c.steer * this.slide > 0 ? 2.5 : 1.2));

    // --- the body swings on its own springs ---
    const w2 = T.swayFrequency ** 2, damp = 2 * T.swayDamping * T.swayFrequency;
    const pitchTo = clamp(-this.accel * T.bodyPitch, -0.04, 0.05);
    const leanTo = clamp(yawRate * this.speed * T.bodyRoll, -0.014, 0.014);
    this.pitchVel += ((pitchTo - this.pitch) * w2 - this.pitchVel * damp) * dt;
    this.leanVel += ((leanTo - this.lean) * w2 - this.leanVel * damp) * dt;
    this.pitch = clamp(this.pitch + this.pitchVel * dt, -0.08, 0.09);
    this.lean = clamp(this.lean + this.leanVel * dt, -0.08, 0.08);

    // --- pedals: holding brake at a standstill engages reverse ---
    if (c.brake > 0 && c.throttle === 0 && this.speed < 0.8) this.reversing = true;
    if (c.throttle > 0 && this.speed > -0.8) this.reversing = false;
    let gas = c.throttle, brake = c.brake;
    if (this.reversing) { gas = c.brake; brake = c.throttle; }
    if (gas === 0 && brake === 0 && absSpeed < 2) brake = 0.25; // hold still on slopes

    // --- steering ---
    // The front wheels are aimed relative to where the front of the car is actually travelling:
    // full lock asks for exactly the tyre's peak (no scrubbing), and a slide is counter-steered.
    const usable = Math.atan(this.wheelbase * T.gripFront * this.surface.grip * 9.81 / Math.max(1, absSpeed * absSpeed))
      + T.peakSlip;
    // parking and town corners: the wheels turn further and quicker, so the car feels light
    const slow = 1 - step01(3, 14, absSpeed), lock = T.maxSteer * (1 + 0.3 * slow + 0.1 * free);
    const travel = this.speed > 1 ? Math.atan2(vSide + yawRate * this.frontZ, this.speed) : 0;
    const assisted = step01(4, 14, this.speed);
    const sliding = step01(0.05, 0.16, Math.abs(this.slide));
    const follow = 0.6 + 0.4 * Math.max(sliding, Math.abs(c.steer));
    const direct = c.steer * Math.min(lock, usable);
    const aimed = travel * follow + c.steer * T.peakSlip * 1.05;
    // turn-in uses the larger of the two so the car never feels lazy
    const aim = sliding > 0 || Math.abs(aimed) > Math.abs(direct) ? aimed : direct + (aimed - direct) * 0.5;
    const target = clamp(direct + (aim - direct) * assisted, -lock, lock);
    // the wheels turn a little slower at speed, so a tap on a key does not jerk the car
    const rate = T.steerRate * (1 + 0.6 * slow) * (0.8 + 0.55 * free) / (1 + absSpeed / 11) * dt;
    this.steerAngle += clamp(target - this.steerAngle, -rate, rate);

    // --- engine and gearbox ---
    const driven = this.wheels.reduce((s, w) => s + Math.abs(w.omega) * (w.front ? 1 - T.rearDrive : T.rearDrive) / 2, 0);
    const ratio = (this.reversing ? 3.0 : T.gears[this.gear - 1]) * T.finalDrive;
    let rpm = driven * ratio * 60 / (2 * Math.PI);
    rpm = Math.max(rpm, 900 + gas * (this.gear === 1 ? 3400 : 0)); // clutch slips at launch
    this.shifting = Math.max(0, this.shifting - dt);
    if (!this.shifting && !this.reversing) {
      const roadRpm = this.rpmAt(this.speed, this.gear); // ignore wheelspin when choosing gears
      if (this.gear < T.gears.length && roadRpm > 7200 && gas > 0) { this.gear++; this.shifting = T.shiftTime; }
      // a change down takes as long as a change up, so braking steps through the gears one by one
      else if (this.gear > 1 && this.rpmAt(this.speed, this.gear - 1) < (gas > 0.5 ? 6300 : 5000)) { this.gear--; this.shifting = T.shiftTime; }
    }
    this.rpm += (Math.min(rpm, T.redline) - this.rpm) * Math.min(1, dt * 18);
    let axleTorque = rpm < T.redline ? gas * T.power * engineTorque(rpm, this.tune.torque) * ratio * 0.9 : 0;
    if (this.shifting) axleTorque *= 0.15;
    // lifting off: the engine holds the car back and shifts weight onto the nose
    else if (gas === 0 && brake === 0 && this.speed > 3) axleTorque = -T.engineBraking * Math.max(0, rpm - 900) * ratio;
    if (this.reversing) axleTorque = absSpeed < 11 ? -gas * 3200 : 0;

    // --- suspension ---
    const ray = RAY ??= new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });    // one for all cars
    let n = 0;
    const hits = this.wheels.map(w => {
      const spot = S.hits[n++];
      const origin = spot.origin.copy(w.mount).applyQuaternion(q).add(pos);
      ray.origin = origin;
      S.down.x = -up.x; S.down.y = -up.y; S.down.z = -up.z;
      ray.dir = S.down;
      const hit = this.world.castRayAndGetNormal(
        ray, T.suspensionRest + R, true, undefined, CAR_GROUPS, undefined, body);
      w.grounded = !!hit && up.y > 0.2;
      w.slip = 0;
      if (!hit || !w.grounded) { w.length = T.suspensionRest; w.compression = 0; return null; }
      w.length = Math.max(T.suspensionRest - T.suspensionTravel - 0.08, hit.timeOfImpact - R);
      w.compression = T.suspensionRest - w.length;
      w.contact.copy(origin).addScaledVector(up, -hit.timeOfImpact);
      spot.normal.copy(hit.normal as Vector3);
      return spot;
    });
    if (hits.some(h => h)) this.surface = this.terrain.surface(pos.x, pos.z);

    // how fast a point of the body moves; written into `out`
    const velocityAt = (p: Vector3, out: Vector3) => out.copy(p).sub(pos).crossVectors(angvel, out).add(vel);

    this.wheels.forEach((w, i) => {
      const hit = hits[i];
      // torque from the engine reaching this wheel, with traction control
      let driveTorque = axleTorque * (w.front ? 1 - T.rearDrive : T.rearDrive) / 2;
      let brakeTorque = brake * T.brakeTorque * (w.front ? T.brakeFront : 1 - T.brakeFront) / 2;
      const locked = c.handbrake && !w.front;
      if (locked) driveTorque = 0;

      let fx = 0, stiffness = 0, load = 0;
      let dir!: Vector3, side!: Vector3, vLong = 0, vLat = 0, fy = 0;
      if (hit) {
        const other = this.wheels[i ^ 1];
        // how fast the wheel moves away from the ground: measured against the road, not the body,
        // or a slightly pitched car at high speed would read its own speed as bouncing
        const rising = velocityAt(hit.origin, S.cv).dot(hit.normal);
        load = heft * (T.spring * w.compression - (rising > 0 ? T.reboundDamper : T.damper) * rising
             + T.antiRoll * (1 + (w.front ? T.rollBalance : -T.rollBalance)) * (w.compression - other.compression)
             + Math.max(0, w.compression - T.suspensionTravel) * 160000); // bump stop
        load = clamp(load, 0, T.mass * 9.81 * 2);
        body.addForceAtPoint(S.force.copy(up).multiplyScalar(load), hit.origin, true);

        const n = hit.normal;
        dir = S.dir.copy(forward).applyAxisAngle(up, w.front ? this.steerAngle : 0);
        dir.addScaledVector(n, -dir.dot(n)).normalize();
        side = S.side.copy(n).cross(dir).normalize(); // to the left
        const cv = velocityAt(w.contact, S.cv);
        vLong = cv.dot(dir); vLat = cv.dot(side);

        const ground = this.terrain.surface(w.contact.x, w.contact.z);
        let mu = (w.front ? T.gripFront : T.gripRear) * ground.grip * (ground.grip < 0.8 ? T.looseGrip ?? 1 : 1);
        mu *= 1 - T.loadSensitivity * clamp(load / (T.mass * 9.81 / 4) - 1, -0.5, 1);
        if (locked) mu *= 0.95;
        // under power the nose goes a little light and runs wide
        else if (w.front) mu *= 1 - 0.08 * this.load * Math.abs(c.steer);
        else mu *= 1 - Math.max(T.driftSlip * this.drifting, 0.2 * this.loose, 0.25 * this.strain, 0.45 * this.donut) - 0.08 * this.spinning;
        const grip = mu * load;

        const ref = Math.max(Math.abs(vLong), 4);
        const kappa = (w.omega * R - vLong) / ref;
        const alpha = Math.atan2(vLat, Math.max(Math.abs(vLong), 2.5));
        w.alpha += (alpha - w.alpha) * Math.min(1, Math.max(Math.abs(vLong), 6) * dt / T.relaxation);
        // drive/brake and cornering share one circle of grip
        const sx = kappa / T.peakSlipRatio, sy = w.alpha / T.peakSlip;
        const rho = Math.max(1e-4, Math.hypot(sx, sy));
        const force = grip * tyreCurve(rho);
        fx = force * sx / rho;
        fy = -force * sy / rho;
        stiffness = grip * tyreCurve(Math.min(1, rho)) / Math.max(rho, 0.3) / T.peakSlipRatio * R / ref;

        // at walking pace never push harder than needed to stop the sideways motion
        const cancel = Math.abs(vLat) * T.mass / 4 / dt * 0.35;
        fy = clamp(fy, -cancel, cancel);
        const sliding = Math.max(rho - 1.15, locked && cv.length() > 5 ? 0.6 : 0,
          ground.grip < 0.7 && cv.length() > 9 ? 0.35 : 0);
        w.slip = sliding * Math.min(1, cv.length() / 8);

        // traction control: trim torque that would only spin the wheel
        if (!this.reversing && !locked) {
          // rear-drive is allowed to spin its wheels when pulling away
          const allowed = T.tractionControl * (1 + (1.2 * step01(0.62, 1, T.rearDrive) + 1.5 * step01(0.3, 0.55, 1 - ground.grip)) * (1 - step01(8, 24, absSpeed)));
          const spinning = kappa / (T.peakSlipRatio * allowed);
          if (spinning > 1) driveTorque /= spinning * spinning;
          // ABS: release the brake that would lock the wheel; earlier in a corner, so the car still steers
          const turning = Math.min(1, Math.abs(w.alpha) / T.peakSlip);
          if (brakeTorque > 0 && kappa * Math.sign(vLong) < -T.peakSlipRatio * 1.2 * Math.sqrt(1 - 0.7 * turning * turning)) brakeTorque *= 0.45;
        }
        // soft ground drags less on a crawling car, so it can always pull away
        const resist = 40 + ground.drag * (T.soft ?? 1) * T.mass * 9.81 / 4 * Math.min(1, 0.4 + absSpeed / 15);
        const stop = Math.min(resist, Math.abs(vLong) * T.mass / 4 / dt * 0.3);
        const at = S.at.copy(w.contact).addScaledVector(up, T.forceHeight);
        body.addForceAtPoint(
          S.force.copy(dir).multiplyScalar(fx - Math.sign(vLong) * stop).addScaledVector(side, fy), at, true);
      }

      // spin the wheel: implicit, so the very stiff tyre stays stable
      const inertia = T.wheelInertia + (w.front ? 0.4 : 0.8);
      // brake torque goes through the same damping as the others, or it acts far too strongly
      const damping = inertia + dt * R * stiffness;
      w.omega += dt * (driveTorque - fx * R) / damping;
      const braked = brakeTorque * dt / damping;
      w.omega = locked || Math.abs(w.omega) <= braked ? 0 : w.omega - Math.sign(w.omega) * braked;
      w.omega = clamp(w.omega, -330, 330);
      w.spin += w.omega * dt;
    });

    // limited-slip differential keeps the two wheels of an axle together
    for (const [a, b] of [[0, 1], [2, 3]]) {
      const l = this.wheels[a], r = this.wheels[b];
      const share = (l.omega - r.omega) * 0.5 * T.diffLock * Math.min(1, dt * 40) * (gas > 0 ? 1 : 0.3);
      l.omega -= share; r.omega += share;
    }

    // --- a small lip or a crest under the belly must not hold the car: a little hop over it ---
    this.stuckFor = gas > 0.5 && absSpeed < 1.2 && !c.handbrake ? this.stuckFor + dt : 0;
    if (this.stuckFor > 0.6) {
      this.stuckFor = 0.2;
      const way = this.reversing ? -1 : 1;
      const flat = new Vector3(forward.x, 0, forward.z).normalize().multiplyScalar(way);
      // only if there is nothing tall ahead: walls stay walls
      ray.origin = { x: pos.x, y: pos.y + 0.45, z: pos.z };
      ray.dir = { x: flat.x, y: 0, z: flat.z };
      if (!this.world.castRay(ray, this.hull.halfExtents()!.z + 1, true, undefined, CAR_GROUPS, undefined, body))
        body.setLinvel({ x: vel.x + flat.x * 2.2, y: Math.max(vel.y, 2.2), z: vel.z + flat.z * 2.2 }, true);
    }

    // --- air ---
    const v = vel.length();
    const sideways = vel.dot(leftAxis), along = vel.dot(forward);
    body.addForce(S.force.copy(vel).multiplyScalar(-T.drag * v)
      .addScaledVector(leftAxis, -(T.sideDrag - T.drag) * sideways * Math.abs(sideways)), true);
    // wings and floor work with the air flowing from the front, at each axle separately
    const air = along > 0 ? along * along : 0;
    for (const [z, k] of [[this.frontZ, T.downforceFront], [this.frontZ - this.wheelbase, T.downforceRear]])
      body.addForceAtPoint(S.force.copy(up).multiplyScalar(-k * air), S.at.copy(forward).multiplyScalar(z).add(pos), true);
    // the drift aid comes in over a third of a second and leaves as gently
    this.driftHold += clamp((this.drifting > 0.5 && this.speed > 6 ? 1 : 0) - this.driftHold, -dt * 4, dt * 3);
    if (this.wheels.filter(w => w.grounded).length > 1) {
      // stability help: settle the yaw on what the driver is asking for
      const limit = 1.12 * this.surface.grip * 9.81 / Math.max(absSpeed, 6);
      const wanted = clamp(this.speed * Math.tan(c.steer * Math.min(T.maxSteer, usable)) / this.wheelbase, -limit, limit);
      const assist = c.handbrake ? 0.65 : 1;
      // rotating faster than asked is damped much harder than rotating too slowly
      const excess = !this.drifting && Math.abs(yawRate) > Math.abs(wanted) ? 1 + 5 * (1 - 0.8 * this.loose) : 1;
      let torque = (wanted - yawRate) * T.yawDamping * excess * assist * this.surface.grip * step01(2, 8, absSpeed) * (1 - 0.5 * this.loose) * (1 - 0.65 * this.strain) * (1 - this.spinning);
      // while drifting the game helps to hold an angle: the throttle makes it wider, the stick steers it,
      // and steering the other way brings the tail back in without flicking it across
      const angle = T.driftAngle * (0.45 + 0.5 * this.load);
      // with the wheel let be, it eases out of the slide instead of snapping straight
      const want = this.slide * (counter ? 20000 : Math.abs(c.steer) < 0.3 ? 11000 : 24000) + c.steer * angle * (counter ? 9000 : 24000);
      const held = (want - (yawRate - wanted) * (c.handbrake ? 9000 : 5000)) * heft;
      torque += (held - torque) * this.driftHold * (1 - this.spinning);
      // the held lock starts the tail moving
      torque += Math.sign(c.steer) * this.strain * 4500 * heft * (1 - this.driftHold);
      // a slide that is being fed keeps winding the car round
      if (feeding) torque += Math.sign(c.steer) * this.spinning * (c.handbrake ? 9000 : 6000) * heft;
      // the limit of the angle: wide in a drift, narrower when nobody asked to slide, gone for a spin
      const tight = T.maxDrift - 0.47 * step01(0.62, 1, T.rearDrive) - 0.18 * (1 - step01(0.62, 1, T.rearDrive));
      const room = Math.max(this.driftHold, 0.7 * this.strain, 0.08 * this.loose);
      const over = this.donut > 0.05 ? 0 : Math.abs(this.slide) - (tight + (T.maxDrift - tight) * room);
      if (over > 0 && this.speed > 6) torque += (Math.sign(this.slide) * over * (60000 - 20000 * room) - yawRate * 3000 * Math.min(1, over * 60))
        * heft * (1 - this.spinning);
      if (this.launch > 0 && this.launch < 2.6 && c.throttle > 0.6) {
        const fade = step01(0, 0.25, this.launch) * (1 - step01(1.4, 2.6, this.launch));
        const driven = 0.35 + 0.65 * step01(0.62, 1, T.rearDrive);
        torque += T.launchTwitch * driven * fade * heft * step01(0.5, 3, this.speed)
          * (this.launchSide * 2600 + Math.sin(this.launch * 8 + this.launchPhase) * 3200);
      }
      // gone past sideways: the aids let go, and only the tyres and a little damping stop the spin
      const round = step01(0.9, 1.3, Math.abs(Math.atan2(vSide, this.speed))) * step01(5, 10, Math.hypot(this.speed, vSide));
      torque += (((feeding ? Math.sign(c.steer) * this.spinning * 5000 : 0) - yawRate * 1200) * heft - torque) * round;
      // a spin on purpose turns at a steady rate, whatever the angle
      torque += ((this.donutSide * 3 * Math.min(1.4, T.spin) - yawRate) * 9000 * heft - torque) * this.donut;
      // after a hit the car is left to spin and bounce as it will
      body.addTorque(S.force.copy(up).multiplyScalar(torque * Math.max(0, 1 - this.stunned * 1.6)), true);
    } else {
      // in the air: keep the car level
      const tilt = up.clone().cross(new Vector3(0, 1, 0)).multiplyScalar(2200 * heft);
      body.addTorque(tilt.addScaledVector(angvel, -900 * heft), true);
    }
  }
}
