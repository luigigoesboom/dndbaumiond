// Bespoke familiars (Domen's book, Chapter 11 "Familiars", pp. 205-220): crafted familiars that a tamer
// can bond as companions, each with its own improvement tree. The rules that turn these into numbers are
// in companionTraining.ts.
import type { Ability } from './rules.ts';

/** What an improvement changes in the numbers (everything else is text on the card). */
export interface ImprovementEffects {
  size?: 'Small' | 'Medium';
  hitDie?: number;
  /** New damage die for its own attack (e.g. Claw 1d4 → 1d6). */
  attackDie?: number;
  ac?: number;
  speedBonus?: Partial<Record<'walk' | 'swim' | 'climb' | 'fly' | 'burrow', number>>;
  /** Speeds that become equal to its walking speed. */
  matchWalk?: ('climb' | 'swim')[];
  /** Extra damage on its weapon attacks, e.g. "1d4 fire". */
  weaponExtra?: string;
}

export interface FamiliarImprovement {
  name: string;
  /** Tamer level needed; 1 = "become a tamer's companion". */
  level: number;
  prereq?: string;
  type: string;
  text: string;
  effects?: ImprovementEffects;
}

export interface Familiar {
  name: string;
  kind: string;
  armorClass: number;
  /** Stat-block hit points (the average of its single 1d4 Hit Die plus Con). */
  hp: number;
  speed: string;
  abilities: Record<Ability, number>;
  senses: string;
  /** Skills, immunities, languages, CR line from the stat block. */
  statLines: string[];
  traits: string[];
  attack?: { name: string; ability: Ability; damage: string; damageType: string; note: string; kind: 'natural' | 'weapon' | 'spell' };
  /** Actions that aren't attack rolls (e.g. a save-based action). */
  actions: string[];
  creatureType: string;
  component: string;
  saveAbility: Ability;
  /** Its free Bonus Tamer Improvement (it also gets +2 Hit Dice). */
  bonus: string;
  improvements: FamiliarImprovement[];
  page: string;
}

const MULTIATTACK: FamiliarImprovement = { name: 'Multiattack', level: 5, type: 'Active (action)', text: 'As an action, it can make two attacks.' };

export const FAMILIARS: Familiar[] = [
  {
    name: 'Bancho-gama',
    kind: 'Monstrosity, lawful neutral',
    armorClass: 12,
    hp: 3,
    speed: '30 ft.',
    abilities: { str: 10, dex: 15, con: 13, int: 8, wis: 10, cha: 14 },
    senses: 'passive Perception 10',
    statLines: ['Skills Intimidation +4', 'Languages Common', 'Challenge 1/8 (25 XP)'],
    traits: [
      'Amphibious. It can breathe air and water.',
      'Standing Leap. Its long jump is up to 20 ft and its high jump up to 10 ft, with or without a running start.',
      'Superiority Complex. It can’t take the Help action.',
    ],
    attack: { name: 'Dagger', ability: 'dex', damage: '1d4', damageType: 'piercing', note: 'melee or ranged, reach 5 ft or range 20/60 ft', kind: 'weapon' },
    actions: [],
    creatureType: 'Monstrosity',
    component: 'any Fey or Yokai with a swimming speed',
    saveAbility: 'cha',
    bonus: 'Growth I',
    page: 'pp. 206–208',
    improvements: [
      { name: 'Growth I', level: 1, type: 'Passive', text: 'Size becomes Small and its Hit Die a d6 (max HP +1 per Hit Die).', effects: { size: 'Small', hitDie: 6 } },
      { name: 'Shinobi I', level: 3, type: 'Passive', text: 'Proficiency in Stealth; climbing and swimming speeds equal to its walking speed.', effects: { matchWalk: ['climb', 'swim'] } },
      { name: 'Tongue Swing', level: 3, type: 'Active (bonus action)', text: 'Extends its tongue to a point on a surface within 30 ft and moves there. The tongue detaches after it moves; it falls if not on a surface that can hold it.' },
      { name: 'Bossy I', level: 5, type: 'Active (action)', text: 'Barks a command at a creature within 30 ft that can hear it: take the Dodge action, move up to its speed, or make a weapon attack against a target of the creature’s choice. The creature can use its reaction to follow the command. Once per short or long rest.' },
      { name: 'Growth II', level: 5, prereq: 'Growth I', type: 'Passive', text: 'Size becomes Medium and its Hit Die a d8 (max HP +1 per Hit Die).', effects: { size: 'Medium', hitDie: 8 } },
      MULTIATTACK,
      { name: 'Pipe Elemental I', level: 9, type: 'Passive', text: 'A fire sprite lives in its pipe: its weapon attacks deal an extra 2 (1d4) fire damage on a hit.', effects: { weaponExtra: '1d4 fire' } },
      { name: 'Shinobi II', level: 9, prereq: 'Shinobi I', type: 'Passive', text: 'Once on each of its turns, when it attacks with advantage, it can forgo the advantage for a precise strike. On a hit choose one: an extra 7 (2d6) damage; the creature is knocked prone; or the creature has disadvantage on its next attack roll before the end of the bancho-gama’s next turn. From tamer level 17: any number of times per turn.' },
      { name: 'Bossy II', level: 13, prereq: 'Bossy I', type: 'Active (action)', text: 'It can cast command. Once per short or long rest.' },
      { name: 'Pipe Elemental II', level: 13, prereq: 'Pipe Elemental I', type: 'Passive, Active (action)', text: 'The extra fire damage becomes 3 (1d6). As an action its sprite casts faerie fire (no components, no concentration, the bancho-gama’s save DC). Once per short or long rest.', effects: { weaponExtra: '1d6 fire' } },
      { name: 'Bossy III', level: 17, prereq: 'Bossy II', type: 'Active (action and bonus action)', text: 'It can use Bossy I as a bonus action, and can cast dominate person without somatic components (once per long rest).' },
    ],
  },
  {
    name: 'Betobeto-kun',
    kind: 'Fey, chaotic neutral',
    armorClass: 12,
    hp: 3,
    speed: '30 ft.',
    abilities: { str: 8, dex: 14, con: 13, int: 7, wis: 11, cha: 14 },
    senses: 'darkvision 60 ft., passive Perception 10',
    statLines: ['Skills Stealth +4', 'Condition Immunities frightened', 'Languages understands Common but can’t speak', 'Challenge 1/8 (25 XP)'],
    traits: ['Impatient. It can’t take the Ready action.'],
    actions: [
      'Frighten. It tries to scare a creature within 5 ft: Wisdom save against its save DC or take 4 (1d8) psychic damage. A creature that rolls a 1 and fails is also frightened of it until the end of its next turn.',
    ],
    creatureType: 'Fey',
    component: 'any betobeto-san or betobeto-sama',
    saveAbility: 'cha',
    bonus: 'Jumpscare',
    page: 'pp. 209–211',
    improvements: [
      { name: 'Jumpscare', level: 1, type: 'Passive', text: 'If it’s hidden from a creature when it uses Frighten on it, the creature has disadvantage on the save. When a creature becomes frightened by it, it gains 2d6 temporary HP for 1 minute (3d6 from tamer level 5).' },
      { name: 'Shadow Armour I', level: 3, type: 'Passive', text: 'In dim light or darkness and wearing no armour: +2 AC.' },
      { name: 'Shadow Stealth I', level: 3, type: 'Active (bonus action)', text: 'In dim light or darkness it can take the Hide action as a bonus action.' },
      { name: 'Growth', level: 5, type: 'Passive', text: 'Size becomes Small and its Hit Die a d6 (max HP +1 per Hit Die).', effects: { size: 'Small', hitDie: 6 } },
      { name: 'Scary I', level: 5, type: 'Active (action)', text: 'Frighten deals 2d8; a creature that rolls a 2 or lower and fails is frightened.' },
      { name: 'Shadow Stealth II', level: 5, prereq: 'Shadow Stealth I', type: 'Active (bonus action)', text: 'In dim light or darkness, bonus action: it and what it carries become invisible until it ends it (bonus action), is in bright light or incapacitated, attacks, casts a spell or uses Frighten. It can Hide as part of the same bonus action.' },
      { name: 'Shadow Armour II', level: 9, prereq: 'Shadow Armour I', type: 'Passive', text: 'Another +2 AC in dim light or darkness with no armour (on top of Shadow Armour I).' },
      { name: 'Sow Panic', level: 9, type: 'Active (action)', text: 'It can cast fear without verbal or material components. Once per long rest.' },
      { name: 'Fear-Eater', level: 13, type: 'Active (action)', text: 'Devours the fear of a frightened creature it can see within 30 ft: it gains 3d6 temporary HP, the frightened condition ends, and (tamer’s choice) the creature is immune to frightened until the end of its next turn, or makes a Wisdom save taking 5d8 psychic (half on a success).' },
      { name: 'Scary II', level: 13, prereq: 'Scary I', type: 'Active (action)', text: 'Frighten deals 3d8 (4d8 from tamer level 17); frightened on a 3 or lower and a failed save.' },
      { name: 'Shadow Aura', level: 17, type: 'Passive, Active (reaction)', text: 'Light within 5 ft of it dims one step (bright → dim, dim → darkness), except light from 6th-level+ spells or very rare+ items. In dim light or darkness its speed is +10 ft, and it can use its reaction when it takes bludgeoning, piercing or slashing damage to halve that damage.' },
    ],
  },
  {
    name: 'Kawawappa',
    kind: 'Fey, neutral good',
    armorClass: 13,
    hp: 3,
    speed: '30 ft., swim 30 ft.',
    abilities: { str: 14, dex: 14, con: 13, int: 8, wis: 10, cha: 8 },
    senses: 'darkvision 60 ft., passive Perception 10',
    statLines: ['Armour: natural armour', 'Languages Common', 'Challenge 1/8 (25 XP)'],
    traits: [
      'Amphibious. It can breathe air and water.',
      'Water Bowl. When knocked prone it makes a DC 11 Dexterity save or spills some of its head-water and has disadvantage on its next attack roll before the end of its next turn.',
    ],
    attack: { name: 'Claw', ability: 'str', damage: '1d4', damageType: 'piercing', note: 'melee, reach 5 ft', kind: 'natural' },
    actions: [],
    creatureType: 'Fey',
    component: 'any kappa',
    saveAbility: 'con',
    bonus: 'Versatile I',
    page: 'pp. 212–214',
    improvements: [
      { name: 'Versatile I', level: 1, type: 'Passive', text: 'Proficiency in the tamer’s choice of one weapon, one skill and one type of artisan’s tools.' },
      { name: 'Shell I', level: 3, type: 'Active (action)', text: 'Withdraws into its shell: +2 AC and no one benefits from advantage on attacks against it. Meanwhile it’s prone, its speed is 0 and can’t increase, it has disadvantage on Dexterity saves, and it can only take a bonus action to emerge.' },
      { name: 'Underwater Combatant', level: 3, type: 'Passive, Active (bonus action)', text: 'Underwater: advantage on checks to grapple or to avoid or escape grapples, and it can Dash or Disengage as a bonus action.' },
      { name: 'Growth', level: 5, type: 'Passive', text: 'Size becomes Small, its Hit Die a d6 (max HP +1 per Hit Die) and its Claw damage die a d6.', effects: { size: 'Small', hitDie: 6, attackDie: 6 } },
      MULTIATTACK,
      { name: 'Versatile II', level: 5, prereq: 'Versatile I', type: 'Passive', text: 'Proficiency in one weapon, one skill and one artisan’s tool (instead of the weapon: shields or one armour type; medium needs light, heavy needs medium). The tamer also picks one of its skill or tool proficiencies: its proficiency bonus is doubled for checks with it.' },
      { name: 'Shell II', level: 9, prereq: 'Shell I', type: 'Active (bonus action, reaction)', text: 'It can withdraw as a bonus action. In its shell it has advantage on Strength and Constitution saves, and it can emerge as a reaction when an effect calls for a Dexterity save, before rolling.' },
      { name: 'Tribute', level: 9, type: 'Passive, Active (action)', text: 'During a short or long rest a friendly creature can bond with it by feeding it 1 day’s rations (until someone else feeds it or the tamer finishes a long rest). It can cast warding bond on that creature without material components. Once per short or long rest.' },
      { name: 'Shell III', level: 13, prereq: 'Shell II', type: 'Active (action)', text: 'While in its shell it shoots out on a water jet, moving up to its speed in a straight line until it hits something. An object takes 21 (6d6) bludgeoning; a creature makes a Dexterity save, 21 (6d6) bludgeoning, half on a success. It can then change direction and keep going until it hits another obstacle or runs out of movement. Each creature or object is damaged once per turn. Once per short or long rest. From tamer level 17: 28 (8d6).' },
      { name: 'Versatile III', level: 13, prereq: 'Versatile II', type: 'Passive', text: 'Proficiency in one weapon (or shields / an armour type, same limits), one skill and one saving throw, and one more skill or tool proficiency gets doubled proficiency bonus.' },
      { name: 'Versatile IV', level: 17, prereq: 'Versatile III', type: 'Passive (companion and tamer)', text: 'Proficiency in one saving throw of the tamer’s choice. When the tamer finishes a long rest, pick one of its saving throw proficiencies and one weapon, skill or tool proficiency: while within 60 ft of it, the tamer is proficient with them too.' },
    ],
  },
  {
    name: 'Ko-inari',
    kind: 'Celestial, lawful good',
    armorClass: 12,
    hp: 3,
    speed: '30 ft.',
    abilities: { str: 9, dex: 14, con: 13, int: 10, wis: 14, cha: 12 },
    senses: 'darkvision 60 ft., passive Perception 10',
    statLines: ['Damage Immunities radiant', 'Languages Common, Celestial, Kitsune', 'Challenge 1/8 (25 XP)'],
    traits: [
      'Divine Reproach. When it sees an ally commit an evil deed, it scolds them at the earliest chance: 1 minute within 10 ft of the ally, then the ally makes a DC 11 Wisdom save or takes 4 (1d8) psychic damage. After failing, the ally can’t be affected again until it finishes a long rest.',
      'Fortified Mind. It’s immune to magic that would read its thoughts, tell whether it’s lying, or learn its alignment or creature type.',
    ],
    attack: { name: 'Radiant Strike', ability: 'wis', damage: '1d4', damageType: 'radiant', note: 'melee or ranged spell attack, reach 5 ft or range 20 ft', kind: 'spell' },
    actions: [],
    creatureType: 'Celestial',
    component: 'any Celestial or Fiend',
    saveAbility: 'wis',
    bonus: 'Messenger I',
    page: 'pp. 215–217',
    improvements: [
      { name: 'Messenger I', level: 1, type: 'Active (action)', text: 'It can cast message without material components; targeting its tamer, no verbal or somatic components either.' },
      { name: 'Divine Seal I', level: 3, type: 'Active (bonus action)', text: 'Inscribes a seal on a creature within 5 ft (one of its seals per creature; a new one replaces the old). Seal of Healing (willing): at the end of that creature’s next turn it regains 7 (2d6) HP. Seal of Strength (willing): the creature is under bless for 1 minute. Each seal: once per long rest.' },
      { name: 'Growth I', level: 3, type: 'Passive', text: 'Size becomes Small, its Hit Die a d6 (max HP +1 per Hit Die) and its Radiant Strike damage die a d6.', effects: { size: 'Small', hitDie: 6, attackDie: 6 } },
      { name: 'Scout', level: 3, type: 'Passive', text: 'Proficiency in Perception and Survival; walking speed +10 ft.', effects: { speedBonus: { walk: 10 } } },
      MULTIATTACK,
      { name: 'Messenger II', level: 5, prereq: 'Messenger I', type: 'Active (action)', text: 'It can cast comprehend languages, locate creature and sending without material components. After casting one, it can’t cast a Messenger II spell again until a short or long rest.' },
      { name: 'Shapeshifter', level: 5, type: 'Active (action)', text: 'Becomes a Tiny fox for 1 hour (or until it reverts as an action or dies); equipment melds in, it can’t wield weapons or tools, otherwise same statistics. Once per short or long rest.' },
      { name: 'Divine Seal II', level: 9, prereq: 'Divine Seal I', type: 'Active (bonus action)', text: 'Two new seals. Seal of Disruption: Wisdom save or disadvantage on the first attack roll on each of its turns for 1 minute. Seal of Purification: Wisdom save or 3 (1d6) radiant at the start of each of its turns for 1 minute. Both repeat the save at the end of each turn. Its seals now come back on a short or long rest.' },
      { name: 'Growth II', level: 9, prereq: 'Growth I', type: 'Passive', text: 'Size becomes Medium, its Hit Die a d8 (max HP +1 per Hit Die) and its Radiant Strike die a d8.', effects: { size: 'Medium', hitDie: 8, attackDie: 8 } },
      { name: 'Messenger III', level: 13, prereq: 'Messenger II', type: 'Active (action)', text: 'It can cast telepathic bond without material components; creatures under it are immune to magic that reads thoughts, detects lies, or learns alignment or creature type. Once per long rest.' },
      { name: 'Divine Seal III', level: 17, prereq: 'Divine Seal II', type: 'Active (bonus action)', text: 'A seal can adorn one additional creature within 5 ft. Two more seals: Seal of Protection (willing): +1 AC for 1 minute. Seal of Weakness: Wisdom save or disadvantage on its next saving throw within 1 minute.' },
    ],
  },
  {
    name: 'Senryoka',
    kind: 'Undead, neutral',
    armorClass: 12,
    hp: 4,
    speed: '30 ft.',
    abilities: { str: 14, dex: 10, con: 14, int: 8, wis: 13, cha: 9 },
    senses: 'darkvision 60 ft., passive Perception 11',
    statLines: ['Armour: natural armour', 'Damage Immunities poison', 'Condition Immunities poisoned', 'Languages understands Common but can’t speak', 'Challenge 1/8 (25 XP)'],
    traits: [
      'Kleptomaniac. When it sees a creature carrying a weapon or tool it hasn’t seen before, it makes a DC 11 Wisdom save; on a failure it must try to steal it (one attempt, success or not).',
    ],
    attack: { name: 'Salvaged Weapon', ability: 'str', damage: '1d4', damageType: 'bludgeoning, piercing or slashing', note: 'melee or ranged, reach 5 ft or range 20/60 ft, damage type of its choice', kind: 'weapon' },
    actions: [
      'Incorporeal Form (1/Day). Until the end of its turn it can move through creatures and objects as difficult terrain; ending its turn inside one deals 5 (1d10) force and shunts it to the nearest free space.',
    ],
    creatureType: 'Undead',
    component: 'any Undead with the Incorporeal Movement trait',
    saveAbility: 'str',
    bonus: 'Loot Bag I',
    page: 'pp. 218–220',
    improvements: [
      { name: 'Loot Bag I', level: 1, type: 'Active (action)', text: 'Pulls a simple or martial weapon of the tamer’s choice from its bag; it lasts until it’s recalled, the tamer finishes a long rest, or it makes another. The tamer can make it silvered or adamantine (once per long rest).' },
      { name: 'Ethereal I', level: 3, type: 'Active (bonus action)', text: 'It can use Incorporeal Form as a bonus action, a number of times equal to its proficiency bonus per long rest of its tamer.' },
      { name: 'Growth', level: 5, type: 'Passive', text: 'Size becomes Small, its Hit Die a d6 (max HP +1 per Hit Die) and its Salvaged Weapon damage die a d6.', effects: { size: 'Small', hitDie: 6, attackDie: 6 } },
      MULTIATTACK,
      { name: 'Weapon Barrage I', level: 5, type: 'Active (action)', text: '30-ft cone of thrown weapons: Dexterity save, 17 (5d6) damage (tamer picks bludgeoning, piercing or slashing), half on a success. Once per short or long rest. 21 (6d6) from tamer level 9, 28 (8d6) from 17 with Weapon Barrage II.' },
      { name: 'Junk Armour', level: 9, type: 'Passive', text: '+2 AC from salvaged armour.', effects: { ac: 2 } },
      { name: 'Loot Bag II', level: 9, prereq: 'Loot Bag I', type: 'Passive, Active (action)', text: 'Up to three bag weapons out at once (the tamer picks which vanishes beyond that). It can also produce a +1 weapon or +1 shield, once per long rest.' },
      { name: 'Mystery Bag', level: 9, type: 'Active (action)', text: 'Roll a d4. 1 Oversized Mallet: melee Salvaged Weapon attack within 15 ft, bludgeoning, +22 (5d8) on a hit; the mallet crumbles. 2 Boomerang of No Return: ranged Salvaged Weapon attack; on a hit it can attack another creature in range, up to five attacks or until it misses. 3 One-Hit Shield: a shield guards a creature within 30 ft for 1 minute; it can use its reaction to make a hit miss, then the shield breaks. 4 Malfunctioning Fire Lance: Salvaged Weapon attack (piercing), then it explodes: the target and each creature within 10 ft make a Dexterity save, 21 (6d6) fire, half on a success. Once per long rest.' },
      { name: 'Ethereal II', level: 13, prereq: 'Ethereal I', type: 'Passive', text: 'Resistance to bludgeoning, piercing and slashing damage from nonmagical attacks.' },
      { name: 'Scavenger', level: 13, type: 'Passive, Active (1 minute)', text: 'Proficiency in Perception. It can spend 1 minute searching the corpse of a creature that carried weapons or armour: DC 15 Wisdom (Perception). On a success it regains one use of Weapon Barrage I or Mystery Bag, or can produce another silvered, adamantine or +1 weapon or +1 shield with Loot Bag. Once per long rest after a success.' },
      { name: 'Weapon Barrage II', level: 13, prereq: 'Weapon Barrage I', type: 'Passive', text: 'A failed save against Weapon Barrage I adds: bludgeoning, disadvantage on attack rolls until the end of its next turn; piercing, speed 0 until the end of its next turn; slashing, an extra 7 (2d6) slashing at the start of its next turn.' },
      { name: 'Ethereal III', level: 17, prereq: 'Ethereal II', type: 'Passive', text: 'Immune to charmed, exhaustion, frightened, grappled, paralysed, petrified, prone and restrained.' },
    ],
  },
];
