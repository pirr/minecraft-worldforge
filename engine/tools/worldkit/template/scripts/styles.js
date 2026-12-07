// ENGINE - do not edit (lint compares engine files with tools/worldkit/template).
// Land styles: pick one per land in map.js (`style: "forest"`). Any field can be overridden in
// the land itself, e.g. { style: "meadow", gate: "minecraft:iron_bars", hills: [2, 3, 50] }.
//   hills      [base, amplitude, scale]: height = base + amplitude * noise(x / scale); base is in
//              blocks above the flat grass level, so 3 means "3 blocks higher than y = -61"
//   water      water level (relative): columns lower than it fill with water (marsh, lake land)
//   top        surface block, or a list: patches chosen by noise
//   sub        the 3 blocks under the surface;   wet: surface under water (list = random)
//   path       road surface (list = random mix);  bridge/rail: deck and railing over rivers
//   ridgeTop   surface of the ridges and outer mountains around this land
//   trees      tree features (tried in order of the list, those the server knows); treeFallback
//              "oak" | "spruce" | "birch" | "dead" when no feature works; treeGrid: one tree per
//              grid cell at most; treeChance: share of cells with a tree
//   plants     [[block, chance], ...] on the surface (chances add up, the rest stays empty)
//   lily       chance of a lily pad on water;  gate: the block of the gate at this land's east end
export const STYLES = {
  meadow: {
    hills: [3, 5, 48], top: "grass_block", sub: "dirt", path: "grass_path", ridgeTop: ["grass_block", "grass_block", "moss_block"],
    trees: ["oak_tree_feature", "birch_tree_feature", "fancy_oak_tree_feature"], treeFallback: "oak", treeGrid: 11, treeChance: 0.35,
    plants: [["short_grass", 0.24], ["dandelion", 0.015], ["poppy", 0.015], ["cornflower", 0.01], ["oxeye_daisy", 0.01], ["azure_bluet", 0.01]],
    gate: "oak_fence",
  },
  forest: {
    hills: [3, 7, 40], top: ["moss_block", "grass_block", "grass_block", "podzol"], sub: "dirt", path: ["grass_path", "grass_path", "grass_path", "coarse_dirt"], ridgeTop: ["grass_block", "moss_block"],
    trees: ["roofed_tree_feature", "dark_oak_tree_feature", "oak_tree_feature", "fancy_oak_tree_feature", "birch_tree_feature", "tall_birch_tree_feature"], treeFallback: "oak", treeGrid: 5, treeChance: 0.85,
    plants: [["fern", 0.13], ["short_grass", 0.12], ["brown_mushroom", 0.012], ["red_mushroom", 0.012]],
    gate: "dark_oak_fence",
  },
  birch: {
    hills: [3, 6, 40], top: "grass_block", sub: "dirt", path: "grass_path", ridgeTop: "grass_block",
    trees: ["birch_tree_feature", "tall_birch_tree_feature", "super_birch_tree_feature"], treeFallback: "birch", treeGrid: 6, treeChance: 0.7,
    plants: [["short_grass", 0.2], ["lily_of_the_valley", 0.02], ["allium", 0.01], ["oxeye_daisy", 0.01]],
    gate: "birch_fence",
  },
  swamp: {
    hills: [-0.4, 4, 18], water: 2, top: ["mud", "grass_block", "grass_block", "grass_block"], wet: ["mud", "mud", "clay"], sub: "mud", path: "packed_mud", ridgeTop: ["grass_block", "moss_block"],
    trees: ["swamp_tree_feature", "swamp_oak_tree_feature", "mangrove_tree_feature", "oak_tree_with_vines_feature"], treeFallback: "oak", treeGrid: 8, treeChance: 0.35,
    plants: [["blue_orchid", 0.03], ["short_grass", 0.22]], lily: 0.07,
    gate: "mangrove_roots",
  },
  taiga: {
    hills: [5, 6, 30], top: ["grass_block", "podzol", "grass_block", "coarse_dirt"], sub: "dirt", path: "gravel", ridgeTop: ["grass_block", "stone"],
    trees: ["spruce_tree_feature", "pine_tree_feature", "mega_spruce_tree_feature"], treeFallback: "spruce", treeGrid: 7, treeChance: 0.5,
    plants: [["fern", 0.15], ["short_grass", 0.1]],
    gate: "spruce_fence",
  },
  snow: {
    hills: [7, 6, 30], top: "grass_block", sub: "dirt", path: "gravel", ridgeTop: ["snow", "snow", "stone"],
    trees: ["spruce_tree_feature", "pine_tree_feature"], treeFallback: "spruce", treeGrid: 9, treeChance: 0.35,
    plants: [["snow_layer", 0.82], ["fern", 0.06]],
    gate: "iron_bars",
  },
  desert: {
    hills: [3, 4, 36], top: "sand", sub: "sandstone", path: "smooth_sandstone", ridgeTop: ["sandstone", "sand"],
    trees: [], treeFallback: "none", treeGrid: 12, treeChance: 0,
    plants: [["deadbush", 0.015]],
    gate: "smooth_sandstone", bridge: "sandstone", rail: "sandstone_wall",
  },
  badlands: {
    hills: [4, 5, 30], top: ["red_sand", "hardened_clay", "orange_terracotta", "red_sand"], sub: "red_sandstone", path: "red_sandstone", ridgeTop: ["hardened_clay", "orange_terracotta", "red_terracotta"],
    trees: [], treeFallback: "dead", treeGrid: 14, treeChance: 0.12,
    plants: [["deadbush", 0.02]],
    gate: "acacia_fence", bridge: "acacia_planks", rail: "acacia_fence",
  },
  ash: {
    hills: [3, 4, 36], top: ["blackstone", "basalt", "tuff", "gravel"], sub: "blackstone", path: "polished_blackstone_bricks", ridgeTop: ["blackstone", "basalt"],
    trees: [], treeFallback: "dead", treeGrid: 9, treeChance: 0.25,
    plants: [["deadbush", 0.03]],
    gate: "iron_bars", bridge: "polished_blackstone_bricks", rail: "polished_blackstone_brick_wall",
  },
  cherry: {
    hills: [4, 6, 40], top: "grass_block", sub: "dirt", path: "grass_path", ridgeTop: "grass_block",
    trees: ["cherry_tree_feature", "oak_tree_feature"], treeFallback: "oak", treeGrid: 8, treeChance: 0.6,
    plants: [["short_grass", 0.2], ["pink_tulip", 0.02], ["white_tulip", 0.01]],
    gate: "cherry_fence",
  },
};
// what every style falls back to
export const STYLE_DEFAULTS = { wet: ["gravel", "sand"], bridge: "spruce_planks", rail: "spruce_fence", lily: 0 };
