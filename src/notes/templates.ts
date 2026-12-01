// Ready-made page layouts for "New page from template". Plain TipTap / ProseMirror JSON, so they
// need nothing from the editor to build.
import type { PageDoc } from '../api.ts';

type Node = Record<string, unknown>;

const text = (t: string, marks?: Node[]): Node => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const bold = (t: string) => text(t, [{ type: 'bold' }]);
const p = (...content: (Node | string)[]): Node => ({
  type: 'paragraph',
  content: content.filter((c) => c !== '').map((c) => (typeof c === 'string' ? text(c) : c)),
});
const h = (level: 1 | 2 | 3, t: string): Node => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const bullets = (...items: string[]): Node => ({ type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: [p(i)] })) });
const todo = (...items: string[]): Node => ({
  type: 'taskList',
  content: items.map((i) => ({ type: 'taskItem', attrs: { checked: false }, content: [p(i)] })),
});
const callout = (tone: 'info' | 'warning' | 'secret' | 'success', ...content: Node[]): Node => ({ type: 'callout', attrs: { tone }, content });
const field = (label: string) => p(bold(`${label}: `));
const table = (head: string[], rows: number): Node => ({
  type: 'table',
  content: [
    { type: 'tableRow', content: head.map((c) => ({ type: 'tableHeader', content: [p(c)] })) },
    ...Array.from({ length: rows }, () => ({ type: 'tableRow', content: head.map(() => ({ type: 'tableCell', content: [p()] })) })),
  ],
});
const doc = (...content: Node[]): PageDoc => ({ type: 'doc', content });

const today = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export interface Template {
  id: string;
  label: string;
  /** Shown under the label in the menu. */
  hint: string;
  /** The new page's title. */
  title: () => string;
  content: () => PageDoc;
}

export const TEMPLATES: Template[] = [
  { id: 'blank', label: 'Blank page', hint: 'Start from nothing', title: () => '', content: () => doc(p()) },
  {
    id: 'session',
    label: 'Session log',
    hint: 'What happened, loot, people, to-dos',
    title: () => `Session: ${today()}`,
    content: () =>
      doc(
        h(2, 'What happened'),
        p(),
        h(2, 'People we met'),
        bullets(''),
        h(2, 'Loot & rewards'),
        table(['Item', 'Who has it', 'Value'], 2),
        h(2, 'To do next time'),
        todo(''),
      ),
  },
  {
    id: 'npc',
    label: 'NPC',
    hint: 'Look, manner, wants, secrets',
    title: () => 'New NPC',
    content: () =>
      doc(
        callout('info', p('Paste a portrait here, then drag it to the right so the text wraps around it.')),
        field('Where we met them'),
        field('Looks'),
        field('Manner & voice'),
        field('Wants'),
        field('Relationship to us'),
        h(3, 'What we know'),
        bullets(''),
        callout('secret', p(bold('Secrets: '), 'what they are hiding…')),
      ),
  },
  {
    id: 'location',
    label: 'Location',
    hint: 'A place, its map and its people',
    title: () => 'New place',
    content: () =>
      doc(
        callout('info', p('Paste or drop the map here.')),
        h(2, 'Overview'),
        p(),
        h(2, 'Notable places'),
        bullets(''),
        h(2, 'Who lives here'),
        bullets(''),
        h(2, 'Rumours'),
        bullets(''),
      ),
  },
  {
    id: 'quest',
    label: 'Quest',
    hint: 'Goal, steps, reward',
    title: () => 'New quest',
    content: () =>
      doc(
        field('Given by'),
        field('Goal'),
        field('Reward'),
        h(2, 'Steps'),
        todo('', ''),
        h(2, 'Clues'),
        bullets(''),
        callout('warning', p(bold('Deadline / danger: '))),
      ),
  },
  {
    id: 'shop',
    label: 'Shop or loot list',
    hint: 'A table of items and prices',
    title: () => 'Shop',
    content: () => doc(field('Owner'), field('Where'), table(['Item', 'Price', 'Notes'], 4)),
  },
  {
    id: 'handout',
    label: 'DM handout',
    hint: 'A picture or letter for the players',
    title: () => 'Handout',
    content: () =>
      doc(
        callout('info', p('Paste the handout picture or write the letter below, then share this section with the players.')),
        { type: 'blockquote', content: [p()] },
      ),
  },
];
