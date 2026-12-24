// Chase camera that reacts to the car: it falls back under acceleration, widens with speed and trembles.
import * as THREE from 'three';
import type { Vehicle } from './vehicle.ts';
import type { Terrain } from './terrain.ts';
import { TUNE } from './vehicle.ts';

export function createCamera(camera: THREE.PerspectiveCamera, terrain: Terrain) {
  let mode = Math.min(2, Number(localStorage.getItem('openroad.camera')) || 0), snap = true, time = 0, height = 0;
  const heading = new THREE.Vector3(0, 0, 1), look = new THREE.Vector3();
  let pull = 0, pullVel = 0, blow = 0, swing = 0;
  // looking around with the mouse: a click on the picture takes hold of it, Esc lets go
  let turn = 0, tilt = 0, idle = 0;
  const around = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const picture = () => document.body.firstElementChild as HTMLElement;
  addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.target === picture() && !document.pointerLockElement)
      (picture().requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {});
  });
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !(document.pointerLockElement || (e.buttons & 1 && e.target === picture()))) return;
    turn -= e.movementX * 0.005;
    tilt = Math.max(-0.12, Math.min(1.1, tilt + e.movementY * 0.004));
    idle = 0;
  });
  // menus need the pointer back: any key that is not for driving gives it up
  addEventListener('keydown', e => {
    if (document.pointerLockElement && !/^(Key[WASDRC]|Arrow|Space|Shift|Backspace)/.test(e.code)) document.exitPointerLock();
  });

  // how much longer and taller than a family car: the camera steps back and up to see over it
  let long = 0, tall = 0;

  return {
    size(halfLength = 2.5, height = 1.6) { long = Math.max(0, halfLength - 2.5); tall = Math.max(0, height - 1.6); },
    get mode() { return mode; },
    set(to: number) { mode = to; snap = true; try { localStorage.setItem('openroad.camera', String(to)); } catch { /* this visit only */ } },
    next() { this.set((mode + 1) % 3); },
    snap() { snap = true; },
    heading,
    hit(strength: number) { blow = Math.min(0.45, blow + strength * 0.045); },
    update(car: Vehicle, position: THREE.Vector3, rotation: THREE.Quaternion, dt: number) {
      time += dt;
      const nose = new THREE.Vector3(0, 0, 1).applyQuaternion(rotation);
      const target = nose.clone();
      const v = new THREE.Vector3().copy(car.body.linvel() as THREE.Vector3);
      // In a slide the camera stops following the nose and stays with the direction of travel
      // (even a little beyond it), so the flank and doors come into view.
      const sideways = Math.min(1, Math.max(0, (Math.abs(car.slide) - 0.09) / 0.3));
      const spun = car.speed < 0 && !car.reversing; // travelling backwards after a spin
      const blend = spun ? 1 : 0.45 + sideways * 0.75 * TUNE.driftCamera;
      // comes in gradually from walking pace, so the view never jumps when the car starts to slide
      const moving = Math.min(1, Math.max(0, (v.length() - 2) / 5));
      if (moving > 0 && !car.reversing) target.lerp(v.normalize(), Math.min(1.6, blend) * moving);
      target.y = 0;
      const ease = (rate: number) => (snap ? 1 : 1 - Math.exp(-dt * rate));
      heading.lerp(target.normalize(), ease((5 - 2.6 * sideways) / TUNE.camLag)).normalize();
      // left behind by a turning car, so its side and doors show
      const yaw = car.speed > 3 || Math.abs(car.slide) > 0.1 || car.donut > 0 ? car.body.angvel().y : 0;
      swing += (Math.max(-0.6, Math.min(0.6, -yaw * 0.16 * TUNE.camLag)) - swing) * ease(4);
      const speed = Math.abs(car.speed), fast = Math.min(1, speed / 52);
      const offRoad = !terrain.isAsphalt(position.x, position.z);
      const want = Math.max(-1.1, Math.min(1, car.accel * 0.085));
      if (snap) { pull = pullVel = blow = 0; }
      else {
        const h = Math.min(dt, 0.05);
        pullVel += ((want - pull) * 45 - pullVel * 6) * h;
        pull += pullVel * h;
      }
      blow *= Math.exp(-dt * 5);

      // once the car drives on and the mouse rests, the view swings back behind it
      idle += dt;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      if (snap) turn = tilt = 0;
      else if (idle > 1.5 && speed > 3) { const back = Math.exp(-dt * 2.5); turn *= back; tilt *= back; }
      around.copy(heading).applyAxisAngle(up, turn + (mode < 2 ? swing : 0));
      if (mode < 2) {
        const dist = (mode === 0 ? 5.9 : 9) * TUNE.camDist + long * 1.5 + pull - fast * 1.1;
        // big-wheeled trucks are looked over from higher up, to see what is ahead of them
        const rise = ((mode === 0 ? 2.75 : 4.1) + Math.max(0, car.tune.wheelRadius - 0.38) * 5) * TUNE.camHeight + tall * 1.3 + dist * Math.sin(tilt);
        // height is smoothed, the horizontal distance is not: no lag at high speed
        height += (position.y + rise - height) * ease(9);
        camera.position.copy(position).addScaledVector(around, -dist * Math.cos(tilt));
        camera.position.y = Math.max(height, terrain.height(camera.position.x, camera.position.z) + 0.6);
        // looked at from the side, the car itself stays in the middle of the picture
        look.copy(position).addScaledVector(around, 4 * Math.max(0, Math.cos(turn)));
        look.y += 0.9 + (TUNE.camLook - 1) * 1.6 + tall * 0.65;
      } else {
        camera.position.set(0, 0.75, 1.1).applyQuaternion(rotation).add(position);
        look.copy(camera.position).addScaledVector(around.copy(nose).applyAxisAngle(up, turn), 10);
        look.y -= Math.sin(tilt) * 6;
      }
      const shake = TUNE.camShake * (blow + (car.wheels.some(w => w.grounded) ? fast * fast * 0.012 + (offRoad ? fast * 0.018 : 0) : 0));
      camera.position.x += Math.sin(time * 27) * shake;
      camera.position.y += Math.sin(time * 33 + 1) * shake;
      camera.lookAt(look);
      camera.rotateZ(Math.sin(time * 21) * shake * 0.05);
      const fov = 56 * TUNE.camFov + fast * 34 * TUNE.camRush + Math.max(0, pull) * 3;
      camera.fov += (Math.min(118, fov) - camera.fov) * ease(3.5);
      camera.updateProjectionMatrix();
      snap = false;
    },
  };
}
