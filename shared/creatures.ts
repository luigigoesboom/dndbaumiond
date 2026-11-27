// Ready-made creatures to tame as companions (not bespoke familiars: no bonus improvement, no Shared
// Resilience). Each is a stat block for companion improvement training; the numbers that depend on the
// tamer (proficiency bonus, Hit Dice from Ability Score Improvements, improvement count) are worked out
// by companionTraining.ts. Traits are short rule summaries.
import { newCompanion, type Companion } from './character.ts';
import { applyTraining, type TrainingBase } from './companionTraining.ts';

export interface Creature {
  name: string;
  source: string;
  base: Omit<TrainingBase, 'attacks'> & { attacks: Omit<TrainingBase['attacks'][number], 'id'>[] };
  senses: string;
  notes: string[];
}

export const CREATURES: Creature[] = [
  {
    name: 'Carvaloth',
    source: 'Grim Hollow Monster Grimoire',
    base: {
      size: 'Small',
      type: 'beast, unaligned (CR 1/2)',
      cr: '1/2',
      armorClass: 13,
      hp: 18,
      hitDice: 4,
      hitDie: 6,
      speeds: { walk: 30 },
      abilities: { str: 6, dex: 14, con: 13, int: 3, wis: 12, cha: 5 },
      saves: [],
      attacks: [
        { name: 'Bite', ability: 'dex', dice: '1d4', damageType: 'piercing', kind: 'natural', extra: '1d4 acid' },
        { name: 'Claws', ability: 'dex', dice: '1d4', damageType: 'slashing', kind: 'natural' },
      ],
    },
    senses: 'passive Perception 11',
    notes: [
      'Natural armour. Skills: Stealth (DEX + your proficiency bonus). Languages: none.',
      '• Chameleon. Advantage on Dexterity (Stealth) checks made to hide.',
      '• Pack Tactics. Advantage on an attack roll against a creature when one of its allies is within 5 ft of that creature and isn’t incapacitated.',
      '• Multiattack. One bite and one claws attack (when you command it; tamer level 5+).',
    ],
  },
];

/** A new companion from a ready-made creature, with numbers for this tamer level and full HP. */
export function creatureCompanion(cr: Creature, tamerLevel: number, id: string): Companion {
  const pet: Companion = {
    ...newCompanion(id),
    name: cr.name,
    senses: cr.senses,
    notes: [`${cr.source}.`, ...cr.notes].join('\n'),
    training: {
      familiar: null,
      picks: [],
      hpAdjust: 0,
      augments: [],
      base: { ...cr.base, attacks: cr.base.attacks.map((a, i) => ({ ...a, id: `${id}-attack-${i}` })) },
    },
  };
  const trained = applyTraining(pet, tamerLevel);
  return { ...trained, hp: { ...trained.hp, current: trained.hp.max } };
}
