export const WORD_LIST = [
  // Nature
  "ocean", "mountain", "forest", "river", "desert", "glacier", "volcano",
  "thunder", "rainbow", "tornado", "blizzard", "meadow", "island", "canyon",
  "waterfall", "swamp", "tundra", "prairie", "lagoon", "delta",

  // Animals
  "eagle", "tiger", "dolphin", "elephant", "penguin", "gorilla", "crocodile",
  "falcon", "panther", "cobra", "jaguar", "bison", "wolverine", "mongoose",
  "octopus", "peacock", "narwhal", "platypus", "condor", "manta",

  // Objects / Items
  "compass", "lantern", "anchor", "telescope", "anvil", "candle", "dagger",
  "hammer", "mirror", "locket", "hourglass", "scroll", "scepter", "chalice",
  "quiver", "saddle", "bellows", "furnace", "prism", "loom",

  // Places / Structures
  "castle", "library", "harbor", "temple", "lighthouse", "dungeon", "citadel",
  "palace", "pyramid", "cathedral", "tavern", "fortress", "bazaar", "colosseum",
  "monastery", "observatory", "amphitheater", "labyrinth", "catacombs", "sanctuary",

  // Fantasy / Myth
  "dragon", "phoenix", "unicorn", "vampire", "wizard", "sorcerer", "goblin",
  "wraith", "chimera", "kraken", "minotaur", "oracle", "sphinx", "banshee",
  "djinn", "valkyrie", "leviathan", "hydra", "pegasus", "werewolf",

  // Concepts / Abstract
  "journey", "shadow", "dream", "legend", "karma", "chaos", "valor",
  "illusion", "destiny", "alchemy", "mirage", "omen", "riddle", "twilight",
  "eclipse", "horizon", "infinity", "paradox", "enigma", "nexus",

  // Materials / Gems
  "diamond", "emerald", "obsidian", "sapphire", "crystal", "marble", "granite",
  "ivory", "onyx", "jade", "amber", "topaz", "quartz", "jasper", "opal",
  "iron", "copper", "bronze", "silver", "mercury",

  // Weather / Elements
  "lightning", "avalanche", "cyclone", "monsoon", "drought", "frost",
  "geyser", "inferno", "tempest", "maelstrom", "vortex", "nebula",
  "aurora", "comet", "meteor", "eclipse", "solstice", "equinox",

  // Food / Plants
  "mango", "cactus", "lotus", "cedar", "bamboo", "saffron", "ginger",
  "vanilla", "truffle", "cinnamon", "basil", "thyme", "orchid", "fern",
  "willow", "cypress", "magnolia", "dahlia", "peony", "jasmine",

  // Misc vivid nouns
  "carnival", "ballad", "mosaic", "fresco", "tapestry", "lanyard", "nomad",
  "pilgrim", "herald", "scribe", "exile", "rogue", "bard", "scholar",
  "admiral", "captain", "sentinel", "guardian", "wanderer", "seeker",
];

export function getRandomWord(): string {
  return WORD_LIST[Math.floor(Math.random() * WORD_LIST.length)];
}
