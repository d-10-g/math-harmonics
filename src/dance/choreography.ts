import { Vector3 } from 'three';
import { upperBound, type Cue, type Part } from './score';

const { sin, cos, PI, max, min, exp } = Math;
const clamp = (x: number) => min(1, max(0, x));
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));
const hit = (age: number, peak: number, end: number) =>
  smooth(age / peak) * (1 - smooth((age - peak) / (end - peak)));

export type LiveHit = { note: Cue; at: number };
export function samplePart(part: Part, time: number, live: LiveHit[] = [], now = 0) {
  const pivot = part.turns[upperBound(part.turns, time, (n) => n.time) - 1];
  const turn = pivot && time < pivot.time + pivot.turn! ? smooth((time - pivot.time) / pivot.turn!) : 0;
  let bassPluck = 0,
    drumHit = 0,
    bounce = 0,
    kick = 0,
    snap = 0,
    roll = 0,
    melody = 0,
    sustain = 0,
    impulse = 0,
    chord = 0;
  let strongest = 0,
    low = 0,
    high = 0,
    left = 0,
    right = 0,
    pulse = 0,
    tail = 0,
    accent = 0;
  const sounding: number[] = [];
  const strikes: { note: Cue; age: number }[] = [];
  // Fold each onset into several independent physical envelopes. Neither a
  // fast hi-hat nor the last note in a chord overwrites the other limbs.
  function play(n: Cue, age: number) {
    if (age < 0 || age > max(1.25, n.duration + 0.4)) return;
    const drum = n.style === 'drums',
      bass = n.style === 'bass';
    const drumKick = drum && (n.pitch <= 36 || n.channel !== 9);
    const hat = drum && n.pitch >= 42 && n.channel === 9;
    const v = (n.velocity / 127) ** 0.75;
    const weight = v * (hat ? 0.53 : 1);
    const s = weight * hit(age, 0.132, 0.45);
    const strength = weight * hit(age, 0.16, 0.62);
    const hold = smooth(age / 0.1) * (1 - smooth((age - n.duration) / 0.4)) * weight;
    const rel = clamp((n.pitch - part.center + 12) / 24);
    const lift = (drumKick ? 0.18 : bass ? 0.42 : 1) * max(s, hold * 0.58);
    const l = n.side < 0 ? 1 : 0;
    left = max(left, lift * max(l, 1 - rel));
    right = max(right, lift * max(1 - l, rel));
    low = max(low, (1 - rel) * strength);
    high = max(high, rel * strength);
    pulse = max(pulse, v * exp(-age * 9));
    // Delayed response travels through the spine and out to the tail.
    tail = max(tail, weight * hit(age, 0.235, 0.73));
    accent = max(accent, weight * hit(age, 0.072, 0.26));
    bounce = max(bounce, strength);
    impulse = max(impulse, weight * hit(age, 0.092, 0.38));
    sustain = max(sustain, hold, weight * (1 - smooth((age - 0.32) / 0.89)) * smooth(age / 0.16));
    if (bass) bassPluck = max(bassPluck, strength);
    if (drumKick) drumHit = max(drumHit, s);
    if (drumKick || bass) kick = max(kick, s);
    if ((drum && !hat && !drumKick) || n.style === 'brass') snap = max(snap, strength);
    if (n.style === 'strings') roll = max(roll, hold);
    if (n.style === 'keys') melody = max(melody, strength);
    const voice = weight * hit(age, 0.176, 0.48);
    chord += voice;
    strongest = max(strongest, voice);
    if (age < max(n.duration, 0.12)) sounding.push(n.pitch);
    if (age < 0.5) strikes.push({ note: n, age });
  }
  const end = upperBound(part.notes, time, (n) => n.time);
  for (let i = end - 1; i >= 0 && time - part.notes[i].time <= 1.25; i--)
    play(part.notes[i], time - part.notes[i].time);
  for (const note of part.sustain.get(Math.floor(time)) ?? [])
    if (time - note.time > 1.25) play(note, time - note.time);
  for (const strike of live) play(strike.note, now - strike.at);
  return {
    turn,
    bassPluck,
    drumHit,
    bounce,
    kick,
    snap,
    roll,
    melody,
    sustain,
    impulse,
    chord: 1 - Math.exp(-0.81 * Math.max(0, chord - strongest)),
    low,
    high,
    left,
    right,
    pulse,
    tail,
    accent,
    sounding,
    strikes,
  };
}

export type Response = ReturnType<typeof samplePart>;
export type Move = 'freestyle' | 'step' | 'disco' | 'jump';

// Analytic two-link IK. Bend the elbow or knee in the chosen pole plane,
// softening the minimum flexion as the paw reaches full extension.
export function joint(a: Vector3, b: Vector3, pole: Vector3, length: number) {
  const axis = b.clone().sub(a);
  const distance = axis.length();
  axis.normalize();
  const bend = pole.clone().addScaledVector(axis, -axis.dot(pole)).normalize();
  const flex = 0.5 * Math.sqrt(max(0.002, length * length - distance * distance));
  return a.clone().lerp(b, 0.5).addScaledVector(bend, min(flex, 0.31));
}

/** All positions are absolute score samples. Rhythm coordinates the weight
 * transfer, notes do the work. Quiet parts return to a breathing stance. */
export function dancePose(index: number, time: number, beat: number, r: Response, energy: number, move: Move) {
  const offset = [0, 0.23, 0.48][index];
  const b = beat + offset;
  const phase = b * PI;
  const sway = sin(phase);
  const slow = sin(phase * 0.5 + index * 1.3);
  const cycle = (b + index * 4) % 16;
  const motif = move === 'freestyle' ? Math.floor(cycle / 4) : { step: 0, disco: 1, jump: 2 }[move];
  const mix = move === 'freestyle' ? smooth((cycle % 4) / 0.65) : 1;
  const strength = (i: number) => (motif === i ? mix : 0) + ((motif + 3) % 4 === i ? 1 - mix : 0);
  const walking = strength(0),
    disco = strength(1),
    spring = strength(2),
    sweep = strength(3);
  const groove = min(1.22, energy * r.sustain * 1.52);
  const power = min(1.45, energy);
  // Accents lift the body in a ballistic arc. Between accents the
  // supporting foot rests on the stage, even through sustained chords.
  const flight = Math.max(0, 1 - (((b % 1) - 0.38) / 0.31) ** 2);
  const lift =
    flight * power * max(0, spring * 0.38 * r.bounce + 0.28 * r.snap + 0.17 * r.chord + 0.065 * r.high - 0.052);
  const step = groove * (0.79 + 0.22 * walking + 0.13 * r.bassPluck);
  const shift = step * 0.237 * sin(phase - 0.3) + 0.075 * slow * groove;
  const squat = (0.102 + 0.095 * cos(phase * 2)) * groove + (0.17 * r.kick + 0.054 * r.accent) * power;
  const twist = groove * (0.34 * cos(phase - 0.3) + 0.13 * slow) + power * 0.31 * (r.right - r.left);
  const lean =
    (0.2 * sin(phase - 0.65) + 0.093 * slow) * groove +
    power * (0.22 * (r.right - r.left) + 0.084 * r.bassPluck * sway);
  const stretch = 1 + power * (0.095 * r.high - 0.13 * r.kick + 0.075 * r.chord);
  const hip = new Vector3(shift, 0.805 + lift - squat * 0.62, 0.045 * cos(phase) * groove);
  const chest = new Vector3(
    shift + lean,
    hip.y + 0.65 * stretch - squat * 0.13 + 0.018 * sin(3.2 * time + index),
    0.06 + 0.15 * groove * sin(phase * 2 - 0.45) + 0.17 * r.kick * power,
  );
  const spine = hip.clone().lerp(chest, 0.52);
  spine.x -= 0.115 * groove * cos(phase) + 0.12 * power * r.roll;
  spine.z -= 0.11 * power * r.tail;
  const head = chest.clone().add(new Vector3(0.48 * lean, 0.586 * stretch - 0.046 * power * r.accent, 0.034));
  const headTilt = -0.36 * groove * sin(phase - 0.78) + power * (0.18 * (r.left - r.right) + 0.09 * r.snap);
  const nod = (0.21 * r.accent - 0.21 * r.high - 0.095 * r.melody) * power + groove * 0.12 * sin(2 * phase - 0.8);
  const turn = twist * 0.52 + groove * 0.19 * sin(phase * 0.5 - 0.35);
  const arms = [],
    legs = [];
  for (const side of [-1, 1]) {
    const reach = side === 1 ? r.right : r.left;
    const answer = side === 1 ? r.left : r.right;
    const shoulder = chest
      .clone()
      .add(new Vector3(side * 0.237 * cos(twist), -0.044 - side * 0.078 * lean, -side * 0.226 * sin(twist)));
    // Four phrase variations: cross-body punch, disco point, double throw,
    // and a side sweep. Paws move in front of the chest on the return.
    const stepPhase = side * sin(phase - 0.35);
    const throwUp = power * (reach * 0.96 + r.chord * 0.43 + r.snap * 0.52);
    let angle = -0.91 + 0.28 * sin(phase * 2) * groove + 1.34 * throwUp;
    let front = 0.27 + power * (0.35 * answer + 0.14 * r.melody);
    angle +=
      groove *
      (walking * (0.4 + 0.78 * stepPhase) +
        disco * (0.67 + 0.91 * side * slow) +
        spring * (0.78 + 0.32 * sway) +
        sweep * (0.94 + 0.48 * stepPhase));
    angle += power * (spring * 0.44 * r.bounce - 0.42 * r.drumHit - 0.17 * r.bassPluck + 0.22 * r.roll * side * sway);
    front += groove * (0.28 * walking + 0.14 * sweep);
    angle = Math.max(-1.28, Math.min(1.12, angle));
    const extent = 0.81 - 0.13 * groove + 0.135 * power * reach;
    const paw = shoulder
      .clone()
      .add(new Vector3(side * (cos(angle) * extent - 0.36 * answer * power), sin(angle) * extent, front));
    paw.x += (walking * 0.39 + sweep * 0.53) * groove * cos(phase + 0.22);
    // Keep high paws clear of the cheeks.
    if (paw.y > chest.y) paw.x += side * max(0, 0.79 - side * (paw.x - head.x)) * smooth((paw.y - chest.y) / 0.24);
    const reachVector = paw.clone().sub(shoulder).clampLength(0.38, 1.07);
    paw.copy(shoulder).add(reachVector);
    const elbow = joint(shoulder, paw, new Vector3(side * 0.57, -1, -0.62), 0.92);
    arms.push({ shoulder, elbow, paw, side, reach });

    // The loaded foot stays on the floor while the other knee lifts.
    const lifting = max(0, -side * sin(phase - 0.3));
    const stride = lifting * lifting * step;
    const leg = hip.clone().add(new Vector3(side * 0.176, 0, -side * 0.09 * twist));
    const foot = new Vector3(
      side * (0.31 + 0.21 * stride + 0.12 * power * r.kick * stride),
      0.142 + lift + stride * (0.31 + 0.23 * r.kick * power),
      0.085 + stride * (0.43 + 0.18 * power * r.kick),
    );
    const knee = joint(leg, foot, new Vector3(side * 0.39, 0, 1), 0.79);
    legs.push({ hip: leg, knee, foot, side, stride });
  }
  return {
    hip,
    spine,
    chest,
    head,
    headTilt,
    turn,
    nod,
    twist,
    arms,
    legs,
    lift,
    groove,
    power,
    phase,
    stretch,
    // A single whole-body turn on a phrase break, with a quiet landing.
    spin: move === 'freestyle' ? PI * 2 * r.turn : 0,
  };
}
