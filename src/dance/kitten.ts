import * as T from 'three';
import { CATS } from './score';
import { dancePose, type Move, type Response } from './choreography';
import { fabric, limb, sweep } from './fabric';

const coats = [
  { fur: '#343350', shade: '#575a78', eye: '#55ffd1', inner: '#ec8899', accent: '#31dfc0' },
  { fur: '#ff9c38', shade: '#cc4b1d', eye: '#75dfbb', inner: '#ff827f', accent: '#ff5770' },
  { fur: '#eee4ff', shade: '#8a79b9', eye: '#7ccaff', inner: '#ffabcb', accent: '#ab72ff' },
];
const { sin, cos, PI } = Math;
const group = (parent: T.Object3D, x = 0, y = 0, z = 0) => {
  const o = new T.Group();
  parent.add(o);
  o.position.set(x, y, z);
  return o;
};

export function kitten(index: number) {
  const root = new T.Group();
  root.name = CATS[index].name;
  const palette = coats[index];
  const fur = fabric(palette.fur),
    bib = fabric(palette.fur, palette.shade, 'body', index);
  const vanilla = fabric('#fff3de'),
    dark = fabric('#21162f'),
    accent = fabric(palette.accent);
  const pink = fabric('#ff9eae'),
    nose = fabric('#86394b'),
    inner = fabric(palette.inner);
  const white = new T.MeshBasicMaterial({ color: '#fffef7' });
  const gold = new T.MeshStandardMaterial({ color: 0xffc53f, roughness: 0.25, metalness: 0.38 });
  const iris = fabric(palette.eye);
  const ink = new T.MeshBasicMaterial({ color: '#19152e' });
  const tip = fabric(index === 2 ? palette.shade : palette.fur);
  const sphere = new T.SphereGeometry(1, 32, 22);
  const dot = new T.SphereGeometry(1, 14, 10);
  const ball = (
    parent: T.Object3D,
    mat: T.Material,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy = sx,
    sz = sx,
  ) => {
    const o = new T.Mesh(sx > 0.14 ? sphere : dot, mat);
    o.position.set(x, y, z);
    o.scale.set(sx, sy, sz);
    parent.add(o);
    return o;
  };
  const line = (parent: T.Object3D, mat: T.Material, r: number, ...points: number[][]) => {
    const curve = new T.CatmullRomCurve3(points.map(([x, y, z]) => new T.Vector3(x, y, z)));
    const mesh = new T.Mesh(new T.TubeGeometry(curve, 12, r, 6, false), mat);
    parent.add(mesh);
    return mesh;
  };
  function badge(parent: T.Object3D, x: number, y: number, z: number, r: number) {
    const star = new T.Shape();
    for (let i = 0; i < 10; i++) {
      const angle = PI / 2 + (i * PI) / 5,
        len = i % 2 ? r * 0.54 : r;
      if (i === 0) star.moveTo(0, len);
      else star.lineTo(len * cos(angle), len * sin(angle));
    }
    star.closePath();
    const mesh = new T.Mesh(
      new T.ExtrudeGeometry(star, { depth: 0.022, bevelSegments: 3, bevelThickness: 0.01, bevelSize: 0.009 }),
      gold,
    );
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  const head = group(root);
  ball(head, fabric(palette.fur, palette.shade, 'head', index), 0, 0, 0, 0.736, 0.602, 0.59);
  const ears: T.Group[] = [],
    eyes: T.Group[] = [],
    pupils: T.Group[] = [];
  const earShape = new T.Shape();
  earShape.moveTo(-0.245, 0.015);
  earShape.quadraticCurveTo(-0.235, 0.19, 0.057, 0.435);
  earShape.quadraticCurveTo(0.136, 0.5, 0.167, 0.383);
  earShape.quadraticCurveTo(0.237, 0.17, 0.217, -0.01);
  earShape.quadraticCurveTo(0.0, -0.112, -0.245, 0.015);
  const earGeo = new T.ExtrudeGeometry(earShape, {
    depth: 0.092,
    bevelThickness: 0.079,
    bevelSize: 0.05,
    bevelSegments: 5,
  });
  for (const s of [-1, 1]) {
    const ear = group(head, s * 0.416, 0.341, -0.05);
    ears.push(ear);
    ear.scale.x = s;
    const outer = new T.Mesh(earGeo, tip);
    ear.add(outer);
    const inside = new T.Mesh(earGeo, inner);
    inside.scale.set(0.7, 0.74, 0.42);
    inside.position.set(0.017, 0.024, 0.153);
    ear.add(inside);
    ball(ear, vanilla, 0.034, 0.07, 0.224, 0.106, 0.099, 0.029);
    const eye = group(head, s * 0.294, 0.009, 0.534);
    eye.rotation.y = s * 0.3;
    eyes.push(eye);
    ball(eye, ink, 0, 0, 0, 0.175, 0.202, 0.056);
    ball(eye, iris, 0, -0.009, 0.018, 0.156, 0.178, 0.056);
    const pupil = group(eye);
    pupils.push(pupil);
    ball(pupil, ink, 0, 0.017, 0.046, 0.126, 0.15, 0.045);
    ball(pupil, white, -0.038, 0.085, 0.092, 0.045, 0.05, 0.018);
    ball(pupil, white, 0.067, -0.04, 0.088, 0.018);
    line(
      head,
      index === 0 ? vanilla : dark,
      0.013,
      [s * 0.191, 0.25, 0.5],
      [s * 0.287, 0.281, 0.47],
      [s * 0.367, 0.26, 0.428],
    );
    ball(head, pink, s * 0.443, -0.184, 0.453, 0.082, 0.033, 0.025).rotation.y = s * 0.55;
    ball(head, vanilla, s * 0.094, -0.184, 0.552, 0.151, 0.112, 0.081);
    for (let j = 0; j < 2; j++) {
      line(
        head,
        index === 2 ? dark : vanilla,
        0.009,
        [s * 0.46, -0.175 - j * 0.059, 0.435],
        [s * 0.657, -0.168 - j * 0.086, 0.348],
        [s * (0.855 - j * 0.052), -0.135 - j * 0.156, 0.276],
      );
    }
    line(
      head,
      ink,
      0.011,
      [0, -0.18, 0.635],
      [s * 0.051, -0.221, 0.637],
      [s * 0.103, -0.218, 0.637],
      [s * 0.14, -0.191, 0.63],
    );
  }
  ball(head, nose, 0, -0.141, 0.64, 0.064, 0.043, 0.026);
  ball(head, pink, -0.012, -0.124, 0.66, 0.033, 0.011, 0.006);
  const mouth = group(head, 0, -0.235, 0.599);
  ball(mouth, dark, 0, -0.035, 0.006, 0.075, 0.092, 0.024);
  ball(mouth, pink, 0, -0.082, 0.023, 0.053, 0.034, 0.015);

  // The three silhouettes have different accessories and markings.
  if (index === 1) {
    line(
      head,
      dark,
      0.046,
      [-0.728, 0, 0],
      [-0.64, 0.34, 0],
      [-0.35, 0.57, 0],
      [0, 0.655, 0],
      [0.35, 0.57, 0],
      [0.64, 0.34, 0],
      [0.728, 0, 0],
    );
    for (const s of [-1, 1]) {
      ball(head, dark, 0.714 * s, 0.015, 0, 0.121, 0.228, 0.199);
      ball(head, accent, 0.788 * s, 0.017, 0.018, 0.084, 0.183, 0.163);
      ball(head, gold, 0.821 * s, 0.018, 0.055, 0.059, 0.117, 0.11);
    }
  } else if (index === 2) {
    badge(head, 0.454, 0.373, 0.406, 0.121).rotation.z = 0.21;
    badge(head, 0.592, 0.278, 0.332, 0.065);
  } else {
    for (const s of [-1, 1]) ball(head, accent, 0.109 * s, -0.525, 0.39, 0.139, 0.092, 0.064).rotation.z = s * 0.42;
    ball(head, gold, 0, -0.521, 0.433, 0.073);
  }

  const trunk = sweep(root, bib, 26, 28);
  const scarf = group(root);
  const band = new T.Mesh(new T.TorusGeometry(0.27, 0.067, 12, 40), accent);
  band.rotation.x = PI / 2;
  scarf.add(band);
  const charm = badge(scarf, 0, -0.105, 0.344, 0.086);

  const arms = [-1, 1].map(() => {
    const sleeve = limb(root, fur, 0.127);
    const paw = group(root);
    ball(paw, vanilla, 0, 0, 0, 0.175, 0.192, 0.165);
    ball(paw, pink, 0, -0.039, 0.151, 0.078, 0.06, 0.019);
    for (const i of [-1, 0, 1])
      ball(paw, pink, i * 0.072, 0.054 + 0.031 * (1 - Math.abs(i)), 0.138, 0.029, 0.035, 0.018);
    return { sleeve, paw, cap: ball(root, fur, 0, 0, 0, 0.139) };
  });
  const legs = [-1, 1].map(() => {
    const leg = limb(root, tip, 0.16);
    const foot = group(root);
    ball(foot, vanilla, 0, 0, 0.056, 0.178, 0.141, 0.225);
    for (const d of [-1, 0, 1]) ball(foot, vanilla, d * 0.082, -0.01, 0.181, 0.085, 0.102, 0.108);
    return { leg, foot, cap: ball(root, tip, 0, 0, 0, 0.174) };
  });
  const tail = sweep(root, fabric(palette.fur, palette.shade, 'tail', index), 30, 14);
  const end = ball(root, vanilla, 0, 0, 0, 0.073);
  const tailSign = index === 0 ? -1 : 1;
  function update(time: number, beat: number, response: Response, energy: number, move: Move) {
    const p = dancePose(index, time, beat, response, energy, move);
    const { hip, spine, chest, phase, groove, power } = p;
    root.rotation.y = p.spin;
    head.position.copy(p.head);
    head.rotation.set(p.nod, p.turn, p.headTilt, 'YXZ');
    const stretch = p.stretch ** 0.48;
    head.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch));
    const blink = (time + index * 0.84) % 3.72;
    const lid = 1 - 0.938 * Math.max(0, 1 - Math.abs(blink - 3.47) / 0.106);
    for (let j = 0; j < 2; j++) {
      const side = j * 2 - 1;
      ears[j].rotation.set(
        0.13 - 0.24 * response.tail * power,
        0.21 * side,
        -side * (0.076 + 0.26 * response.accent * power + 0.075 * sin(phase + j) * groove),
      );
      eyes[j].scale.y = lid * (1 - 0.25 * power * response.kick);
      pupils[j].position.x = -0.024 * p.turn + 0.016 * groove * sin(phase);
      pupils[j].position.y = 0.018 * response.high;
      const a = p.arms[j],
        l = p.legs[j];
      arms[j].cap.position.copy(a.shoulder);
      legs[j].cap.position.copy(l.hip);
      arms[j].sleeve(a.shoulder, a.elbow, a.paw);
      arms[j].paw.position.copy(a.paw);
      arms[j].paw.rotation.set(-0.39 + 0.43 * a.reach, side * 0.18, -side * (0.37 + 0.3 * groove * sin(phase)));
      legs[j].leg(l.hip, l.knee, l.foot);
      legs[j].foot.position.copy(l.foot);
      legs[j].foot.rotation.set(-0.52 * l.stride, 0.13 * side, 0.12 * side * l.stride);
    }
    mouth.scale.y =
      0.18 + power * (0.62 * response.melody + 0.61 * response.snap + 0.32 * response.chord + 0.14 * response.high);
    trunk(
      (t, q) => {
        const z = (t - 0.195) / 0.655;
        q.copy(hip)
          .multiplyScalar((1 - z) ** 2)
          .addScaledVector(spine, 2 * (1 - z) * z)
          .addScaledVector(chest, z * z);
      },
      (t) => (0.392 * (1 - 0.17 * t) * Math.pow(Math.max(0, sin(t * PI)), 0.42)) / Math.sqrt(p.stretch),
      0.884,
    );
    scarf.position.copy(chest);
    scarf.position.y += 0.061;
    scarf.rotation.set(p.nod * 0.36, p.twist, -(chest.x - hip.x) * 0.7);
    charm.rotation.z = 0.47 * groove * sin(phase - 0.67);
    tail(
      (t, q) => {
        const arc = PI * t * 0.84;
        const ripple = sin(phase - 3.9 * t + index) * groove;
        q.set(
          hip.x + tailSign * (1.02 * sin(arc) + 0.108 * t + 0.18 * t * ripple),
          hip.y -
            0.27 * sin(arc * 1.36) +
            0.41 * t +
            0.19 * t * power * response.tail +
            0.14 * t * cos(time * 3 - 4 * t),
          hip.z - 0.108 - 0.64 * t - 0.15 * sin(arc) + 0.17 * t * ripple,
        );
        if (t === 1) end.position.copy(q);
      },
      (t) => 0.121 - 0.049 * t + 0.014 * sin(PI * t),
    );
    return p;
  }
  return { root, update };
}
