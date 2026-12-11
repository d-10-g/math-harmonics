import * as THREE from 'three';

// Closed, indexed parametric surfaces. Connect the seam by index so both the
// normal and the silhouette are continuous, including at the shell's tip.
export function flightMesh(shape: 'rosette' | 'shell') {
  const rings = 96, sides = 16;
  const positions = new Float32Array(rings * sides * 3);
  const indices = new Uint16Array(rings * sides * 6);
  const tau = Math.PI * 2;
  for (let i = 0; i < rings; i++) {
    const u = tau * i / rings;
    for (let j = 0; j < sides; j++) {
      const v = tau * j / sides, n = i * sides + j;
      let r: number, z: number;
      if (shape === 'rosette') {
        const fold = 5 * u + .65 * Math.sin(v);
        r = .61 + .23 * Math.cos(fold) + .14 * Math.cos(v);
        z = .18 * Math.sin(fold) + .13 * Math.sin(v);
      } else {
        // A fluted whorl, twisted once around its central aperture.
        const flute = .31 + .045 * Math.cos(12 * u + 2 * v);
        r = .61 + flute * Math.cos(v) + .10 * Math.sin(3 * u + v);
        z = flute * Math.sin(v) + .21 * Math.sin(u + v) + .09 * Math.cos(3 * u);
      }
      positions[3 * n] = r * Math.cos(u);
      positions[3 * n + 1] = r * Math.sin(u);
      positions[3 * n + 2] = z;
      const next = ((i + 1) % rings) * sides, k = (j + 1) % sides;
      indices.set([n, next + j, next + k, n, next + k, i * sides + k], n * 6);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}
