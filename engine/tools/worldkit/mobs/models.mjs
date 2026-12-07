// Generated mob models. Each model(opts) returns { bones, colours, anims, box: [width, height] }:
// bones in 1/16-block units (the front is -z), anims = { name: { bone: { rotation: [...] } } } (Molang),
// box = the collision box in blocks. mob.mjs turns this into a resource pack entity.
//   chudo   many-headed serpent-dragon: --heads N (0..12; 0 = the body for separate head mobs)
//   head    one dragon head on a short neck (a boss weak point, mob.mjs --as head)
//   serpent long snake of segments:     --segments N (4..16)
import { walk } from "./kit.mjs";

export const MODELS = {
  chudo({ heads = 6 } = {}) {
    const H = Math.max(0, Math.min(12, +heads)); // 0: the body alone (the heads are separate "head" mobs)
    const colours = { body: [44, 74, 40], belly: [120, 140, 70], scale: [30, 52, 30], head: [58, 96, 48], jaw: [90, 30, 30], eye: [250, 210, 40], tooth: [235, 230, 210], horn: [200, 190, 160], spike: [130, 30, 25], claw: [40, 35, 30] };
    return {
      colours, box: [2.6, 3.2],
      bones: (c) => {
        const b = [{ name: "root", pivot: [0, 0, 0] }];
        b.push({ name: "body", parent: "root", pivot: [0, 14, 0], cubes: [c([-16, 12, -18], [32, 22, 38], "body"), c([-12, 10, -16], [24, 4, 34], "belly"), ...[-14, -6, 2, 10].map((z) => c([-2, 34, z], [4, 5, 4], "spike"))] });
        for (const [n, x, z] of [["leg_fl", -12, -12], ["leg_fr", 8, -12], ["leg_bl", -12, 12], ["leg_br", 8, 12]])
          b.push({ name: n, parent: "body", pivot: [x + 2, 14, z + 2], cubes: [c([x, 0, z], [6, 14, 6], "scale"), c([x - 1, 0, z - 2], [8, 2, 3], "claw")] });
        let prev = "body";
        for (let i = 0; i < 4; i++) {
          const z = 20 + i * 10, s = 10 - i * 2;
          b.push({ name: `tail${i}`, parent: prev, pivot: [0, 24 - i * 2, z], cubes: [c([-s / 2, 20 - i * 2, z], [s, s, 10], i === 3 ? "spike" : "body")] });
          prev = `tail${i}`;
        }
        for (let i = 0; i < H; i++) { // a fan of necks over the front, inner ones taller
          const t = H === 1 ? 0 : i / (H - 1) - 0.5, yaw = t * 140, x = t * 24, L = 44 - Math.abs(t) * 16, pitch = -58 + Math.abs(t) * 36, hz = -14 - L;
          b.push({ name: `neck${i}`, parent: "body", pivot: [x, 30, -14], rotation: [pitch, -yaw, 0], cubes: [c([x - 3, 27, -14 - L], [6, 6, L], i % 2 ? "scale" : "body")] });
          b.push({ name: `head${i}`, parent: `neck${i}`, pivot: [x, 30, hz], rotation: [-pitch, 0, 0], cubes: [
            c([x - 5, 26, hz - 10], [10, 8, 11], "head"), c([x - 4, 23, hz - 9], [8, 3, 9], "jaw"),
            c([x - 4, 30, hz - 10.1], [2, 2, 1], "eye"), c([x + 2, 30, hz - 10.1], [2, 2, 1], "eye"),
            c([x - 3, 25, hz - 10.2], [1, 2, 1], "tooth"), c([x + 2, 25, hz - 10.2], [1, 2, 1], "tooth"),
            c([x - 5, 34, hz - 3], [2, 4, 2], "horn"), c([x + 3, 34, hz - 3], [2, 4, 2], "horn"),
          ] });
        }
        return b;
      },
      anims: {
        sway: Object.fromEntries([
          ...[...Array(H)].map((_, i) => [`neck${i}`, { rotation: [`math.sin(q.life_time * 110 + ${i * 57}) * 9`, `math.cos(q.life_time * 80 + ${i * 41}) * 7`, 0] }]),
          ...[...Array(H)].map((_, i) => [`head${i}`, { rotation: [`math.sin(q.life_time * 160 + ${i * 33}) * 6`, 0, 0] }]),
          ...[0, 1, 2, 3].map((i) => [`tail${i}`, { rotation: [0, `math.sin(q.life_time * 90 - ${i * 30}) * ${6 + i * 3}`, 0] }]),
        ]),
        walk: walk(["leg_fl", "leg_fr"], ["leg_bl", "leg_br"]),
      },
    };
  },

  head() {
    const colours = { head: [58, 96, 48], neck: [44, 74, 40], jaw: [90, 30, 30], eye: [250, 210, 40], tooth: [235, 230, 210], horn: [200, 190, 160] };
    return {
      colours, box: [1, 1],
      bones: (c) => [
        { name: "root", pivot: [0, 0, 0] },
        { name: "neck", parent: "root", pivot: [0, 4, 4], cubes: [c([-3, 1, 2], [6, 6, 12], "neck")] },
        { name: "head", parent: "neck", pivot: [0, 6, 2], cubes: [
          c([-5, 2, -9], [10, 8, 11], "head"), c([-4, -1, -8], [8, 3, 9], "jaw"),
          c([-4, 6, -9.1], [2, 2, 1], "eye"), c([2, 6, -9.1], [2, 2, 1], "eye"),
          c([-3, 1, -9.2], [1, 2, 1], "tooth"), c([2, 1, -9.2], [1, 2, 1], "tooth"),
          c([-5, 10, -2], [2, 4, 2], "horn"), c([3, 10, -2], [2, 4, 2], "horn"),
        ] },
      ],
      anims: { snap: { head: { rotation: ["math.sin(q.life_time * 220) * 8", 0, 0] }, neck: { rotation: [0, "math.sin(q.life_time * 90) * 10", 0] } } },
    };
  },

  serpent({ segments = 10 } = {}) {
    const N = Math.max(4, Math.min(16, +segments));
    const colours = { body: [70, 60, 30], back: [40, 34, 20], belly: [170, 150, 90], head: [80, 70, 34], eye: [220, 40, 30], fang: [235, 230, 210], tongue: [190, 40, 60], frill: [120, 30, 30] };
    return {
      colours, box: [1.6, 1.4],
      bones: (c) => {
        const b = [{ name: "root", pivot: [0, 0, 0] }];
        b.push({ name: "head", parent: "root", pivot: [0, 8, -8], cubes: [
          c([-6, 4, -20], [12, 9, 14], "head"), c([-5, 2, -19], [10, 2, 12], "belly"),
          c([-5, 10, -20.1], [2, 2, 1], "eye"), c([3, 10, -20.1], [2, 2, 1], "eye"),
          c([-4, 1, -20], [1, 3, 1], "fang"), c([3, 1, -20], [1, 3, 1], "fang"), c([-1, 5, -24], [2, 1, 4], "tongue"),
          c([-9, 8, -10], [3, 8, 2], "frill"), c([6, 8, -10], [3, 8, 2], "frill"),
        ] });
        let prev = "root";
        for (let i = 0; i < N; i++) {
          const z = -8 + i * 10, s = Math.max(5, 12 - Math.floor(i * 7 / N));
          b.push({ name: `seg${i}`, parent: prev, pivot: [0, s / 2, z], cubes: [c([-s / 2, 0, z], [s, s, 10], i % 2 ? "back" : "body"), c([-s / 2 + 1, -0.5, z + 1], [s - 2, 1, 8], "belly")] });
          prev = `seg${i}`;
        }
        return b;
      },
      anims: {
        slither: Object.fromEntries([...Array(N)].map((_, i) => [`seg${i}`, { rotation: [0, `math.sin(q.life_time * 200 - ${i * 45}) * 8 + math.sin(q.modified_distance_moved * 20 - ${i * 45}) * 10`, 0] }])),
        head: { head: { rotation: [`math.sin(q.life_time * 120) * 5`, `math.sin(q.life_time * 70) * 8`, 0] } },
      },
    };
  },
};
