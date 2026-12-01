// A little colour: each class has one (like D&D Beyond's class colours), and each campaign gets
// one from its id. The values are the data-color names styled in styles.css.
import type { SectionColor } from './api.ts';

const CLASS_COLORS: [string, SectionColor][] = [
  ['artificer', 'orange'],
  ['barbarian', 'red'],
  ['bard', 'pink'],
  ['cleric', 'gold'],
  ['druid', 'green'],
  ['fighter', 'orange'],
  ['monk', 'teal'],
  ['paladin', 'gold'],
  ['ranger', 'green'],
  ['rogue', 'slate'],
  ['sorcerer', 'red'],
  ['warlock', 'purple'],
  ['wizard', 'blue'],
  ['tamer', 'teal'],
];

/** The colour of a class ("Wizard", "Tamer (Splicer)"…); undefined for unknown or no class. */
export function classColor(className: string): SectionColor | undefined {
  const name = className.toLowerCase();
  return CLASS_COLORS.find(([k]) => name.includes(k))?.[1];
}

const CAMPAIGN_COLORS: SectionColor[] = ['teal', 'purple', 'blue', 'green', 'orange', 'pink', 'gold'];

export const campaignColor = (id: number): SectionColor => CAMPAIGN_COLORS[id % CAMPAIGN_COLORS.length];
