import * as T from 'three';

// The coat stays attached to local surface coordinates when limbs stretch.
// A broad studio key, soft fill, two rim lights and a short velvet nap.
export function fabric(base: string, shade = base, pattern: 'head' | 'body' | 'tail' | 'plain' = 'plain', cat = 0) {
  return new T.ShaderMaterial({
    uniforms: {
      base: { value: new T.Color(base) },
      shade: { value: new T.Color(shade) },
      cream: { value: new T.Color('#fff2db') },
      cat: { value: cat },
    },
    vertexShader: `
      varying vec3 vN, vP, vEye;
      varying vec2 vUv;
      void main() {
        vec4 p = modelViewMatrix * vec4(position,1.);
        vN = normalMatrix * normal;
        vEye = -p.xyz;
        vP = position;
        vUv = uv;
        gl_Position = projectionMatrix * p;
      }
    `,
    fragmentShader: `
      uniform vec3 base, shade, cream;
      uniform int cat;
      varying vec3 vN, vP, vEye;
      varying vec2 vUv;
      float oval(vec2 p, vec2 scale) {
        return 1.-smoothstep(.96,1.,length(p/scale));
      }
      float noise(vec3 p) {
        vec3 q = fract(p*vec3(.1031,.11369,.13787));
        q += dot(q,q.yzx+19.19);
        return fract((q.x+q.y)*q.z);
      }
      void main() {
        vec3 n = normalize(vN);
        vec3 eye = normalize(vEye);
        vec3 c = base;
        vec3 p = vP;
        float fuzz = (noise(floor(vP*280.))-.5);
        ${
          pattern === 'head'
            ? `
          float x = abs(p.x), y = p.y + .012*fuzz;
          if(cat==0) {
            float bib = 1.-smoothstep(.23,.25,x+.36*y+.08*sin(y*5.));
            c = mix(c,cream,max(bib,1.-smoothstep(-.48,-.445,y-x*.17)));
            c = mix(c,shade,.65*oval(vec2(x-.65,y-.57),vec2(.19,.39)));
          } else if(cat==1) {
            float stripes = max(oval(vec2(x,y-.94),vec2(.095,.51)),
              oval(vec2(x-.28-.09*y,y-.88),vec2(.085,.35)));
            stripes = max(stripes, max(oval(vec2(x-.97,y+.12),vec2(.24,.064)),
              oval(vec2(x-.94,y+.3),vec2(.18,.056))));
            c = mix(c,shade,stripes);
            c = mix(c,cream,1.-smoothstep(-.46,-.43,y-.17*cos(x*4.3)));
          } else {
            float mask = max(oval(vec2(x-.49,y-.19),vec2(.38,.49)),
              oval(vec2(x-.82,y-.52),vec2(.46,.69)));
            c = mix(c,shade,mask * smoothstep(.08,.55,p.z));
            c = mix(c,cream,1.-smoothstep(-.52,-.49,y-.08*cos(x*4.)));
          }
        `
            : pattern === 'body'
              ? `
          float bib = oval(vec2(vUv.x-.25,vUv.y-.54),vec2(.162,.5));
          c = mix(c,cream,bib);
        `
              : pattern === 'tail'
                ? `
          float rings = smoothstep(.21,.36,cos(26.*vUv.y));
          c = mix(c,shade,rings);
          c = mix(c,cream,smoothstep(.81,.84,vUv.y));
        `
                : ''
        }
        float lambert = dot(n,normalize(vec3(-.5,.8,.63)));
        float key = smoothstep(-.76,.83,lambert);
        float edge = pow(1.-clamp(dot(n,eye),0.,1.),2.15);
        float warm = smoothstep(.08,1.,n.x+.48*n.y);
        vec3 tint = mix(vec3(.11,.66,.94),vec3(1.,.31,.59),warm);
        vec3 diffuse = mix(vec3(.41,.33,.52),vec3(1.23,1.13,1.02),key);
        vec3 color = c * diffuse * (1.+.067*fuzz);
        color += (.055+.08*fuzz)*max(0.,n.y)*vec3(.69,.65,1.);
        color += edge*(.19+.67*max(.0,n.y+.5))*tint;
        color += .14*tint*pow(abs(n.x),5.);
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }
    `,
  });
}

// Parallel-transport rings over a changing centerline. The same indexed mesh
// bends continuously across the joint, with no rigid hinge or visible seam.
export function sweep(parent: T.Object3D, material: T.Material, segments = 16, sides = 12) {
  const geometry = new T.BufferGeometry();
  const positions = new T.BufferAttribute(new Float32Array((segments + 1) * sides * 3), 3).setUsage(
    T.DynamicDrawUsage,
  );
  const normals = new T.BufferAttribute(new Float32Array(positions.array.length), 3).setUsage(T.DynamicDrawUsage);
  const uvs = new T.BufferAttribute(new Float32Array((segments + 1) * sides * 2), 2);
  const indices: number[] = [];
  const angles = Array.from({ length: sides }, (_, j) => [
    Math.cos((2 * Math.PI * j) / sides),
    Math.sin((2 * Math.PI * j) / sides),
  ]);
  for (let i = 0; i <= segments; i++)
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j,
        b = i * sides + ((j + 1) % sides);
      uvs.setXY(a, j / sides, i / segments);
      if (i < segments) indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  geometry.setIndex(indices);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('normal', normals);
  geometry.setAttribute('uv', uvs);
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  parent.add(mesh);
  const points = Array.from({ length: segments + 1 }, () => new T.Vector3());
  const tangent = new T.Vector3(),
    u = new T.Vector3(),
    v = new T.Vector3(),
    normal = new T.Vector3();
  const widths = new Float32Array(segments + 1);
  return (path: (t: number, p: T.Vector3) => void, radius: (t: number) => number, depth = 1) => {
    for (let i = 0; i <= segments; i++) {
      path(i / segments, points[i]);
      widths[i] = radius(i / segments);
    }
    u.set(1, 0, 0);
    for (let i = 0; i <= segments; i++) {
      const back = Math.max(0, i - 1),
        next = Math.min(segments, i + 1);
      tangent.subVectors(points[next], points[back]);
      const slope = (widths[next] - widths[back]) / Math.max(0.0001, tangent.length());
      tangent.normalize();
      if (!i && Math.abs(tangent.x) > 0.97) u.set(0, 1, 0);
      v.crossVectors(u, tangent).normalize();
      u.crossVectors(tangent, v).normalize();
      for (let j = 0; j < sides; j++) {
        const k = i * sides + j,
          [c, s] = angles[j],
          p = points[i],
          r = widths[i];
        normal
          .copy(u)
          .multiplyScalar(c)
          .addScaledVector(v, s * depth);
        positions.setXYZ(k, p.x + r * normal.x, p.y + r * normal.y, p.z + r * normal.z);
        normal
          .addScaledVector(v, s * (1 / depth - depth))
          .addScaledVector(tangent, -slope)
          .normalize();
        normals.setXYZ(k, normal.x, normal.y, normal.z);
      }
    }
    positions.needsUpdate = true;
    normals.needsUpdate = true;
  };
}

export function limb(parent: T.Object3D, material: T.Material, radius: number) {
  const shape = sweep(parent, material);
  // Two quadratics meet with equal derivatives at the rounded joint.
  const start = new T.Vector3(),
    end = new T.Vector3();
  return (a: T.Vector3, joint: T.Vector3, b: T.Vector3) => {
    start.copy(a).lerp(joint, 0.78);
    end.copy(b).lerp(joint, 0.78);
    shape(
      (t, p) => {
        if (t < 0.32) p.lerpVectors(a, start, t / 0.32);
        else if (t > 0.68) p.lerpVectors(end, b, (t - 0.68) / 0.32);
        else {
          const q = (t - 0.32) / 0.36;
          p.copy(start)
            .multiplyScalar((1 - q) ** 2)
            .addScaledVector(joint, 2 * q * (1 - q))
            .addScaledVector(end, q * q);
        }
      },
      (t) => radius * (1.08 - 0.22 * t + 0.1 * Math.sin(Math.PI * t * 2)),
    );
  };
}
