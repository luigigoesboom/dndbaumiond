// Equipment from the SRD 5.1 (CC-BY-4.0, see srd/ATTRIBUTION.md): armour, weapons, common gear and
// the equipment packs, plus what the app does with them: armour class from what's equipped, an
// attack from a weapon, and a suggested starting kit per class.
import type { Attack, Character, Item } from './character.ts';
import { newId } from './id.ts';
import { abilityMod, abilityScore, type Ability } from './rules.ts';

export type ArmorCategory = 'light' | 'medium' | 'heavy' | 'shield';

export interface Armor {
  name: string;
  category: ArmorCategory;
  /** Base AC (for a shield: the bonus). */
  ac: number;
  /** Most Dexterity that counts: null = all of it, 0 = none. */
  dexCap: number | null;
  strength: number;
  stealthDisadvantage: boolean;
  weight: number;
  cost: string;
}

const armor = (name: string, category: ArmorCategory, ac: number, weight: number, cost: string, extra: Partial<Armor> = {}): Armor => ({
  name,
  category,
  ac,
  dexCap: category === 'light' ? null : category === 'medium' ? 2 : 0,
  strength: 0,
  stealthDisadvantage: false,
  weight,
  cost,
  ...extra,
});

export const ARMOR: Armor[] = [
  armor('Padded armor', 'light', 11, 8, '5 gp', { stealthDisadvantage: true }),
  armor('Leather armor', 'light', 11, 10, '10 gp'),
  armor('Studded leather armor', 'light', 12, 13, '45 gp'),
  armor('Hide armor', 'medium', 12, 12, '10 gp'),
  armor('Chain shirt', 'medium', 13, 20, '50 gp'),
  armor('Scale mail', 'medium', 14, 45, '50 gp', { stealthDisadvantage: true }),
  armor('Breastplate', 'medium', 14, 20, '400 gp'),
  armor('Half plate', 'medium', 15, 40, '750 gp', { stealthDisadvantage: true }),
  armor('Ring mail', 'heavy', 14, 40, '30 gp', { stealthDisadvantage: true }),
  armor('Chain mail', 'heavy', 16, 55, '75 gp', { strength: 13, stealthDisadvantage: true }),
  armor('Splint armor', 'heavy', 17, 60, '200 gp', { strength: 15, stealthDisadvantage: true }),
  armor('Plate armor', 'heavy', 18, 65, '1,500 gp', { strength: 15, stealthDisadvantage: true }),
  armor('Shield', 'shield', 2, 6, '10 gp', { dexCap: 0 }),
];

export interface Weapon {
  name: string;
  category: 'simple' | 'martial';
  ranged: boolean;
  damage: string;
  damageType: string;
  properties: string[];
  /** Normal / long range in feet, for ranged and thrown weapons. */
  range?: string;
  weight: number;
  cost: string;
}

const weapon = (
  name: string,
  category: Weapon['category'],
  ranged: boolean,
  damage: string,
  damageType: string,
  weight: number,
  cost: string,
  properties: string[] = [],
  range?: string,
): Weapon => ({ name, category, ranged, damage, damageType, properties, range, weight, cost });

export const WEAPONS: Weapon[] = [
  weapon('Club', 'simple', false, '1d4', 'bludgeoning', 2, '1 sp', ['light']),
  weapon('Dagger', 'simple', false, '1d4', 'piercing', 1, '2 gp', ['finesse', 'light', 'thrown'], '20/60'),
  weapon('Greatclub', 'simple', false, '1d8', 'bludgeoning', 10, '2 sp', ['two-handed']),
  weapon('Handaxe', 'simple', false, '1d6', 'slashing', 2, '5 gp', ['light', 'thrown'], '20/60'),
  weapon('Javelin', 'simple', false, '1d6', 'piercing', 2, '5 sp', ['thrown'], '30/120'),
  weapon('Light hammer', 'simple', false, '1d4', 'bludgeoning', 2, '2 gp', ['light', 'thrown'], '20/60'),
  weapon('Mace', 'simple', false, '1d6', 'bludgeoning', 4, '5 gp'),
  weapon('Quarterstaff', 'simple', false, '1d6', 'bludgeoning', 4, '2 sp', ['versatile (1d8)']),
  weapon('Sickle', 'simple', false, '1d4', 'slashing', 2, '1 gp', ['light']),
  weapon('Spear', 'simple', false, '1d6', 'piercing', 3, '1 gp', ['thrown', 'versatile (1d8)'], '20/60'),
  weapon('Light crossbow', 'simple', true, '1d8', 'piercing', 5, '25 gp', ['ammunition', 'loading', 'two-handed'], '80/320'),
  weapon('Dart', 'simple', true, '1d4', 'piercing', 0.25, '5 cp', ['finesse', 'thrown'], '20/60'),
  weapon('Shortbow', 'simple', true, '1d6', 'piercing', 2, '25 gp', ['ammunition', 'two-handed'], '80/320'),
  weapon('Sling', 'simple', true, '1d4', 'bludgeoning', 0, '1 sp', ['ammunition'], '30/120'),
  weapon('Battleaxe', 'martial', false, '1d8', 'slashing', 4, '10 gp', ['versatile (1d10)']),
  weapon('Flail', 'martial', false, '1d8', 'bludgeoning', 2, '10 gp'),
  weapon('Glaive', 'martial', false, '1d10', 'slashing', 6, '20 gp', ['heavy', 'reach', 'two-handed']),
  weapon('Greataxe', 'martial', false, '1d12', 'slashing', 7, '30 gp', ['heavy', 'two-handed']),
  weapon('Greatsword', 'martial', false, '2d6', 'slashing', 6, '50 gp', ['heavy', 'two-handed']),
  weapon('Halberd', 'martial', false, '1d10', 'slashing', 6, '20 gp', ['heavy', 'reach', 'two-handed']),
  weapon('Lance', 'martial', false, '1d12', 'piercing', 6, '10 gp', ['reach', 'special']),
  weapon('Longsword', 'martial', false, '1d8', 'slashing', 3, '15 gp', ['versatile (1d10)']),
  weapon('Maul', 'martial', false, '2d6', 'bludgeoning', 10, '10 gp', ['heavy', 'two-handed']),
  weapon('Morningstar', 'martial', false, '1d8', 'piercing', 4, '15 gp'),
  weapon('Pike', 'martial', false, '1d10', 'piercing', 18, '5 gp', ['heavy', 'reach', 'two-handed']),
  weapon('Rapier', 'martial', false, '1d8', 'piercing', 2, '25 gp', ['finesse']),
  weapon('Scimitar', 'martial', false, '1d6', 'slashing', 3, '25 gp', ['finesse', 'light']),
  weapon('Shortsword', 'martial', false, '1d6', 'piercing', 2, '10 gp', ['finesse', 'light']),
  weapon('Trident', 'martial', false, '1d6', 'piercing', 4, '5 gp', ['thrown', 'versatile (1d8)'], '20/60'),
  weapon('War pick', 'martial', false, '1d8', 'piercing', 2, '5 gp'),
  weapon('Warhammer', 'martial', false, '1d8', 'bludgeoning', 2, '15 gp', ['versatile (1d10)']),
  weapon('Whip', 'martial', false, '1d4', 'slashing', 3, '2 gp', ['finesse', 'reach']),
  weapon('Blowgun', 'martial', true, '1', 'piercing', 1, '10 gp', ['ammunition', 'loading'], '25/100'),
  weapon('Hand crossbow', 'martial', true, '1d6', 'piercing', 3, '75 gp', ['ammunition', 'light', 'loading'], '30/120'),
  weapon('Heavy crossbow', 'martial', true, '1d10', 'piercing', 18, '50 gp', ['ammunition', 'heavy', 'loading', 'two-handed'], '100/400'),
  weapon('Longbow', 'martial', true, '1d8', 'piercing', 2, '50 gp', ['ammunition', 'heavy', 'two-handed'], '150/600'),
];

export interface Gear {
  name: string;
  weight: number;
  cost: string;
  /** How many come in one purchase (arrows come in 20s). */
  quantity?: number;
}

export const GEAR: Gear[] = [
  { name: 'Arrows', weight: 0.05, cost: '1 gp / 20', quantity: 20 },
  { name: 'Crossbow bolts', weight: 0.075, cost: '1 gp / 20', quantity: 20 },
  { name: 'Sling bullets', weight: 0.075, cost: '4 cp / 20', quantity: 20 },
  { name: 'Backpack', weight: 5, cost: '2 gp' },
  { name: 'Bedroll', weight: 7, cost: '1 gp' },
  { name: 'Blanket', weight: 3, cost: '5 sp' },
  { name: 'Candle', weight: 0, cost: '1 cp' },
  { name: 'Crowbar', weight: 5, cost: '2 gp' },
  { name: 'Grappling hook', weight: 4, cost: '2 gp' },
  { name: 'Hammer', weight: 3, cost: '1 gp' },
  { name: 'Healer’s kit', weight: 3, cost: '5 gp' },
  { name: 'Holy symbol', weight: 1, cost: '5 gp' },
  { name: 'Arcane focus (crystal)', weight: 1, cost: '10 gp' },
  { name: 'Druidic focus (wooden staff)', weight: 4, cost: '5 gp' },
  { name: 'Component pouch', weight: 2, cost: '25 gp' },
  { name: 'Spellbook', weight: 3, cost: '50 gp' },
  { name: 'Lantern, hooded', weight: 2, cost: '5 gp' },
  { name: 'Oil (flask)', weight: 1, cost: '1 sp' },
  { name: 'Mess kit', weight: 1, cost: '2 sp' },
  { name: 'Piton', weight: 0.25, cost: '5 cp' },
  { name: 'Potion of healing', weight: 0.5, cost: '50 gp' },
  { name: 'Rations (1 day)', weight: 2, cost: '5 sp' },
  { name: 'Rope, hempen (50 feet)', weight: 10, cost: '1 gp' },
  { name: 'Rope, silk (50 feet)', weight: 5, cost: '10 gp' },
  { name: 'Shovel', weight: 5, cost: '2 gp' },
  { name: 'Thieves’ tools', weight: 1, cost: '25 gp' },
  { name: 'Tinderbox', weight: 1, cost: '5 sp' },
  { name: 'Torch', weight: 1, cost: '1 cp' },
  { name: 'Waterskin', weight: 5, cost: '2 sp' },
  { name: 'Clothes, common', weight: 3, cost: '5 sp' },
  { name: 'Clothes, traveler’s', weight: 4, cost: '2 gp' },
  { name: 'Disguise kit', weight: 3, cost: '25 gp' },
  { name: 'Musical instrument (lute)', weight: 2, cost: '35 gp' },
];

/** The SRD equipment packs and what's in them. */
export const PACKS: Record<string, [string, number][]> = {
  'Burglar’s pack': [['Backpack', 1], ['Ball bearings (bag of 1,000)', 1], ['String (10 feet)', 1], ['Bell', 1], ['Candle', 5], ['Crowbar', 1], ['Hammer', 1], ['Piton', 10], ['Lantern, hooded', 1], ['Oil (flask)', 2], ['Rations (1 day)', 5], ['Tinderbox', 1], ['Waterskin', 1], ['Rope, hempen (50 feet)', 1]],
  'Diplomat’s pack': [['Chest', 1], ['Case, map or scroll', 2], ['Clothes, fine', 1], ['Ink (1 ounce bottle)', 1], ['Ink pen', 1], ['Lamp', 1], ['Oil (flask)', 2], ['Paper (one sheet)', 5], ['Perfume (vial)', 1], ['Sealing wax', 1], ['Soap', 1]],
  'Dungeoneer’s pack': [['Backpack', 1], ['Crowbar', 1], ['Hammer', 1], ['Piton', 10], ['Torch', 10], ['Tinderbox', 1], ['Rations (1 day)', 10], ['Waterskin', 1], ['Rope, hempen (50 feet)', 1]],
  'Entertainer’s pack': [['Backpack', 1], ['Bedroll', 1], ['Costume clothes', 2], ['Candle', 5], ['Rations (1 day)', 5], ['Waterskin', 1], ['Disguise kit', 1]],
  'Explorer’s pack': [['Backpack', 1], ['Bedroll', 1], ['Mess kit', 1], ['Tinderbox', 1], ['Torch', 10], ['Rations (1 day)', 10], ['Waterskin', 1], ['Rope, hempen (50 feet)', 1]],
  'Priest’s pack': [['Backpack', 1], ['Blanket', 1], ['Candle', 10], ['Tinderbox', 1], ['Alms box', 1], ['Block of incense', 2], ['Censer', 1], ['Vestments', 1], ['Rations (1 day)', 2], ['Waterskin', 1]],
  'Scholar’s pack': [['Backpack', 1], ['Book of lore', 1], ['Ink (1 ounce bottle)', 1], ['Ink pen', 1], ['Parchment (one sheet)', 10], ['Little bag of sand', 1], ['Small knife', 1]],
};

const norm = (s: string) => s.trim().toLowerCase().replace(/[’']/g, "'");
export const findArmor = (name: string): Armor | undefined => ARMOR.find((a) => norm(a.name) === norm(name));
export const findWeapon = (name: string): Weapon | undefined => WEAPONS.find((w) => norm(w.name) === norm(name));
const findGear = (name: string): Gear | undefined => GEAR.find((g) => norm(g.name) === norm(name));

export const itemFor = (name: string, quantity = 1, equipped = false): Item => {
  const weight = findArmor(name)?.weight ?? findWeapon(name)?.weight ?? findGear(name)?.weight ?? 0;
  return { id: newId(), name, quantity, weight, equipped };
};

export const packItems = (pack: string): Item[] => (PACKS[pack] ?? []).map(([name, n]) => itemFor(name, n));

/**
 * Armour class from what's equipped: the first equipped armour (else 10), Dexterity up to its cap,
 * +2 for an equipped shield. Without armour, a Barbarian adds Constitution and a Monk (no shield)
 * Wisdom (Unarmored Defense). `parts` explains the number.
 */
export function armorClassFromGear(c: Character): { ac: number; parts: string[] } {
  const equipped = c.inventory.filter((i) => i.equipped);
  const body = equipped.map((i) => findArmor(i.name)).find((a) => a && a.category !== 'shield');
  const shield = equipped.some((i) => findArmor(i.name)?.category === 'shield');
  const dex = abilityMod(abilityScore(c, 'dex'));
  const parts: string[] = [];
  let ac: number;
  if (body) {
    // Heavy armour ignores Dexterity either way; medium caps it (a penalty still counts).
    const counted = body.dexCap === null ? dex : body.dexCap === 0 ? 0 : Math.min(dex, body.dexCap);
    ac = body.ac + counted;
    parts.push(`${body.name} ${body.ac}`);
    if (body.dexCap !== 0) parts.push(`Dexterity ${counted >= 0 ? '+' : ''}${counted}${body.dexCap !== null && dex > body.dexCap ? ` (max ${body.dexCap})` : ''}`);
  } else {
    ac = 10 + dex;
    parts.push('Unarmoured 10', `Dexterity ${dex >= 0 ? '+' : ''}${dex}`);
    const cls = c.className.toLowerCase();
    const extra: Ability | null = cls.includes('barbarian') ? 'con' : cls.includes('monk') && !shield ? 'wis' : null;
    if (extra) {
      const m = abilityMod(abilityScore(c, extra));
      ac += m;
      parts.push(`Unarmored Defense ${extra === 'con' ? 'Constitution' : 'Wisdom'} ${m >= 0 ? '+' : ''}${m}`);
    }
  }
  if (shield) {
    ac += 2;
    parts.push('Shield +2');
  }
  return { ac, parts };
}

/** The armour class to show: from gear when automatic, else the number typed in. */
export const effectiveAc = (c: Character): number => (c.acAuto ? armorClassFromGear(c).ac : c.armorClass);

/** Whether the class's weapon proficiencies (e.g. "Simple Weapons, Longswords") cover this weapon. */
export function proficientWith(c: Character, w: Weapon): boolean {
  const list = norm(c.proficiencies.weapons);
  if (list.includes(`${w.category} weapons`)) return true;
  const n = norm(w.name);
  return list.split(',').some((p) => {
    const q = p.trim();
    return q && (q === n || q === `${n}s` || q.replace(/s$/, '') === n);
  });
}

/** An attack for the sheet's Actions tab from a weapon. */
export function attackFromWeapon(c: Character, w: Weapon): Attack {
  const str = abilityMod(abilityScore(c, 'str'));
  const dex = abilityMod(abilityScore(c, 'dex'));
  const finesse = w.properties.includes('finesse');
  const ability: Ability = finesse ? (dex > str ? 'dex' : 'str') : w.ranged ? 'dex' : 'str';
  const reach = w.properties.includes('reach') ? '10 ft' : '5 ft';
  return {
    id: newId(),
    name: w.name,
    ability,
    proficient: proficientWith(c, w),
    damage: w.damage,
    damageType: w.damageType,
    range: w.range ? `${w.range} ft` : reach,
    notes: w.properties.join(', '),
  };
}

/** A starting kit to suggest in the builder (a simplified pick of each class's SRD starting gear). */
export interface Kit {
  armor: string | null;
  shield: boolean;
  weapons: string[];
  pack: string | null;
  extras: string[];
}

const KITS: Record<string, Kit> = {
  barbarian: { armor: null, shield: false, weapons: ['Greataxe', 'Handaxe', 'Javelin'], pack: 'Explorer’s pack', extras: [] },
  bard: { armor: 'Leather armor', shield: false, weapons: ['Rapier', 'Dagger'], pack: 'Entertainer’s pack', extras: ['Musical instrument (lute)'] },
  cleric: { armor: 'Scale mail', shield: true, weapons: ['Mace', 'Light crossbow'], pack: 'Priest’s pack', extras: ['Holy symbol', 'Crossbow bolts'] },
  druid: { armor: 'Leather armor', shield: true, weapons: ['Scimitar'], pack: 'Explorer’s pack', extras: ['Druidic focus (wooden staff)'] },
  fighter: { armor: 'Chain mail', shield: true, weapons: ['Longsword', 'Light crossbow'], pack: 'Dungeoneer’s pack', extras: ['Crossbow bolts'] },
  monk: { armor: null, shield: false, weapons: ['Shortsword', 'Dart'], pack: 'Explorer’s pack', extras: [] },
  paladin: { armor: 'Chain mail', shield: true, weapons: ['Longsword', 'Javelin'], pack: 'Priest’s pack', extras: ['Holy symbol'] },
  ranger: { armor: 'Scale mail', shield: false, weapons: ['Shortsword', 'Longbow'], pack: 'Explorer’s pack', extras: ['Arrows'] },
  rogue: { armor: 'Leather armor', shield: false, weapons: ['Rapier', 'Shortbow', 'Dagger'], pack: 'Burglar’s pack', extras: ['Arrows', 'Thieves’ tools'] },
  sorcerer: { armor: null, shield: false, weapons: ['Light crossbow', 'Dagger'], pack: 'Dungeoneer’s pack', extras: ['Component pouch', 'Crossbow bolts'] },
  warlock: { armor: 'Leather armor', shield: false, weapons: ['Light crossbow', 'Dagger'], pack: 'Scholar’s pack', extras: ['Component pouch', 'Crossbow bolts'] },
  wizard: { armor: null, shield: false, weapons: ['Quarterstaff'], pack: 'Scholar’s pack', extras: ['Spellbook', 'Component pouch'] },
};

export const EMPTY_KIT: Kit = { armor: null, shield: false, weapons: [], pack: null, extras: [] };

export function suggestedKit(className: string): Kit {
  const name = className.toLowerCase();
  return Object.entries(KITS).find(([k]) => name.includes(k))?.[1] ?? { ...EMPTY_KIT, pack: 'Explorer’s pack' };
}

/** Adds a kit to a character: items (armour and shield equipped), attacks for the weapons. */
export function applyKit(c: Character, kit: Kit): Character {
  const items: Item[] = [];
  if (kit.armor) items.push(itemFor(kit.armor, 1, true));
  if (kit.shield) items.push(itemFor('Shield', 1, true));
  for (const w of kit.weapons) items.push(itemFor(w, w === 'Javelin' ? 4 : w === 'Dart' ? 10 : w === 'Handaxe' ? 2 : 1));
  for (const e of kit.extras) items.push(itemFor(e, findGear(e)?.quantity ?? 1));
  if (kit.pack) items.push(...packItems(kit.pack));
  const withItems: Character = { ...c, inventory: [...c.inventory, ...items] };
  const attacks = kit.weapons.map((n) => findWeapon(n)).filter((w): w is Weapon => !!w).map((w) => attackFromWeapon(withItems, w));
  return { ...withItems, attacks: [...c.attacks, ...attacks] };
}
