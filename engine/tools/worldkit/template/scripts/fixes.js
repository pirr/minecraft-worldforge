// Repairs made by the bench (tools/worldkit/autofix.mjs), not by hand: data only, repairs.js applies them when the scripts load.
// A repair applies only while the spot it moved is still the one in story.js ("was"): move the NPC in story.js and it is dropped.
// NPC_POS: { <npc id>: { was: [x, y, z], now: [x, y, z] } }   CAMP_POS: { <camp name>: { was, now } }
// WALLS: [{ barrier: <id>, boxes: <its boxes>, x, z0, z1 }] - a crossWall(x, z0, z1) round a gate players could walk around
// SUPPORTS: [{ fixture: <id>, pos: [x, y, z], block, facing?: 1, at?: [x, y, z], with?: <block> }] - a button/frame that hung on air
export const NPC_POS = {};
export const CAMP_POS = {};
export const WALLS = [];
// POOLS: [{ step: "ci.si", at, box: [x0, z0, x1, z1], top, keep: ["x z"...], rim: ["x z"...] }] - water under M11 stones
export const SUPPORTS = [];
export const POOLS = [];
