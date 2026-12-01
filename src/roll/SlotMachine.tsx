import { useEffect, useMemo, useRef, useState } from 'react';
import { formatMod } from '../../shared/rules.ts';
import type { LogEntry } from './RollContext.tsx';

/**
 * The Dice-O-Matic 3000: every roll pops up as a casino slot machine. One reel per die (up to five),
 * a lever, chasing lights, and a verdict: JACKPOT on a natural 20, BUST on a natural 1.
 * Click anywhere or press Esc to skip. With "reduce motion" on, it just shows the result.
 */

const CELL = 64; // px per reel cell
const MAX_REELS = 5;
const STRIP = 22; // cells a reel spins through before landing

type Outcome = 'jackpot' | 'bust' | 'max' | 'dud' | 'high' | 'low' | 'meh';

const QUIPS: Record<Outcome, string[]> = {
  jackpot: ['JACKPOT! The house is weeping.', 'NAT 20! Somebody call security.', 'Winner winner, dragon dinner!', 'The dice gods accept your offering.'],
  bust: ['BUST. The dice have filed a complaint.', 'NAT 1. The machine is laughing at you.', 'Please gamble responsibly.', 'Have you tried turning your luck off and on again?'],
  max: ['MAX ROLL! Cha-ching!', 'Every die maxed. Suspicious…', 'Someone loaded these dice.'],
  dud: ['All ones. The dice are on strike.', 'Snake eyes. Ssssad.'],
  high: ['Hot streak!', 'The odds are ever in your favour.', 'Big win! (moderately)'],
  low: ['The house always wins.', 'Have you tried rolling better?', 'Ouch. Insert more gold to continue.'],
  meh: ['Not bad, not great.', 'Spin again?', 'Perfectly average. Like gas station sushi.', 'The machine shrugs.'],
};

const HEADLINE: Partial<Record<Outcome, string>> = { jackpot: 'JACKPOT!', bust: 'BUST!', max: 'MAX!', dud: 'SNAKE EYES' };

function outcomeOf(entry: LogEntry): Outcome {
  const r = entry.result!;
  if (r.crit === 'hit') return 'jackpot';
  if (r.crit === 'miss') return 'bust';
  const kept = r.dice.filter((d) => !d.dropped);
  if (entry.kind === 'check') {
    const d20 = kept[0]?.value ?? 10;
    return d20 >= 15 ? 'high' : d20 <= 5 ? 'low' : 'meh';
  }
  if (kept.length > 0 && kept.every((d) => d.value === d.sides)) return 'max';
  if (kept.length > 1 && kept.every((d) => d.value === 1)) return 'dud';
  const share = kept.reduce((n, d) => n + d.value / d.sides, 0) / Math.max(1, kept.length);
  return share >= 0.75 ? 'high' : share <= 0.3 ? 'low' : 'meh';
}

const CONFETTI = ['#ff3b6b', '#3be0ff', '#ffe14d', '#7dff6a', '#c77dff', '#ff9f1c'];

const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

/** A reel strip that spins through random faces and lands on `value` in the middle row. */
function strip(sides: number, value: number): number[] {
  const faces = Array.from({ length: STRIP }, () => 1 + Math.floor(Math.random() * sides));
  return [...faces, value, 1 + Math.floor(Math.random() * sides)];
}

// ---------------------------------------------------------------- a few synthesized sounds

let audio: AudioContext | null = null;
function beep(freq: number, at: number, dur: number, type: OscillatorType = 'square', gain = 0.05) {
  try {
    audio ??= new AudioContext();
    const t = audio.currentTime + at;
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(audio.destination);
    osc.start(t);
    osc.stop(t + dur);
  } catch {
    /* no audio: fine */
  }
}
const SOUNDS = {
  clunk: () => beep(140, 0, 0.09, 'square', 0.06),
  jackpot: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => beep(f, i * 0.09, 0.16, 'triangle', 0.07)),
  bust: () => [392, 370, 349, 262].forEach((f, i) => beep(f, i * 0.28, i === 3 ? 0.7 : 0.26, 'sawtooth', 0.04)),
  win: () => [659, 988].forEach((f, i) => beep(f, i * 0.1, 0.15, 'triangle', 0.05)),
};

// ---------------------------------------------------------------- the machine

export function SlotMachine({ entry, sound, onDone }: { entry: LogEntry; sound: boolean; onDone: () => void }) {
  const r = entry.result!;
  const reduced = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false, []);
  const dice = r.dice.slice(0, MAX_REELS);
  const hidden = r.dice.length - dice.length;
  const strips = useMemo(() => dice.map((d) => strip(d.sides, d.value)), [entry.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const outcome = useMemo(() => outcomeOf(entry), [entry]);
  const quip = useMemo(() => pick(QUIPS[outcome]), [outcome, entry.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [spinning, setSpinning] = useState(false); // reels start at the top, then roll down to their faces
  const [stopped, setStopped] = useState(reduced ? dice.length : 0);
  const done = stopped >= dice.length;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  // Lever, then reels stop one by one; then the verdict, then it bows out.
  useEffect(() => {
    if (reduced) return;
    const timers = [window.setTimeout(() => setSpinning(true), 30)];
    dice.forEach((_, i) =>
      timers.push(
        window.setTimeout(() => {
          setStopped(i + 1);
          if (sound) SOUNDS.clunk();
        }, 850 + i * 380),
      ),
    );
    return () => timers.forEach(clearTimeout);
  }, [entry.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!done) return;
    if (sound) {
      if (outcome === 'jackpot' || outcome === 'max') SOUNDS.jackpot();
      else if (outcome === 'bust' || outcome === 'dud') SOUNDS.bust();
      else if (outcome === 'high') SOUNDS.win();
    }
    const t = window.setTimeout(() => onDoneRef.current(), outcome === 'jackpot' || outcome === 'bust' ? 3600 : 2300);
    return () => clearTimeout(t);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onDoneRef.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The total counts up like a payout display.
  const [shown, setShown] = useState(reduced ? r.total : 0);
  useEffect(() => {
    if (!done || reduced) return;
    const start = performance.now();
    const ms = Math.min(900, 250 + r.total * 25);
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      setShown(Math.round(r.total * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const headline = HEADLINE[outcome];
  const big = outcome === 'jackpot' || outcome === 'max';
  const winning = big || outcome === 'high';
  return (
    <div className={`slot-overlay outcome-${outcome}${done ? ' done' : ''}`} onClick={() => onDone()} role="presentation">
      {!reduced && <div className="slot-rays" aria-hidden="true" />}
      {done && big && !reduced && <div className="slot-flash" aria-hidden="true" />}
      <div
        className={`slot-machine outcome-${outcome}${done ? ' done' : ''}${reduced ? ' reduced' : ''}`}
        role="dialog"
        aria-label={`${entry.label}: rolled ${r.total}`}
      >
        <div className="slot-lights" aria-hidden="true">
          {Array.from({ length: 18 }, (_, i) => (
            <span key={i} style={{ '--i': i } as React.CSSProperties} />
          ))}
        </div>
        <div className="slot-marquee">
          <span className="slot-brand">Dice-O-Matic 3000</span>
          <span className="slot-label">{entry.label}</span>
        </div>

        <div className="slot-reels">
          {dice.map((d, i) => {
            const cells = strips[i];
            const landed = i < stopped;
            const y = spinning ? -(cells.length - 2) * CELL + CELL : 0;
            return (
              <div key={i} className={`slot-reel${landed ? ' landed' : spinning ? ' blur' : ''}${landed && d.dropped ? ' dropped' : ''}`}>
                <div
                  className="slot-strip"
                  style={{
                    transform: `translateY(${y}px)`,
                    transitionDuration: reduced ? '0ms' : `${850 + i * 380}ms`,
                  }}
                >
                  {(reduced ? [cells[cells.length - 3] ?? d.value, d.value, cells[cells.length - 1]] : cells).map((n, j) => (
                    <span key={j} className="slot-cell">
                      {n}
                    </span>
                  ))}
                </div>
                <span className="slot-die">d{d.sides}</span>
              </div>
            );
          })}
          {hidden > 0 && <div className="slot-more">+{hidden} more</div>}
          {done && winning && !reduced && <span className="slot-winline" aria-hidden="true" />}
        </div>

        <div className="slot-plate" aria-live="polite">
          {done ? (
            <>
              {headline && (
                <span className="slot-headline" aria-label={headline}>
                  {[...headline].map((ch, i) => (
                    <span key={i} style={{ '--i': i } as React.CSSProperties} aria-hidden="true">
                      {ch === ' ' ? ' ' : ch}
                    </span>
                  ))}
                </span>
              )}
              <span className="slot-total">
                {shown}
                {r.modifier !== 0 && <small> ({formatMod(r.modifier)})</small>}
              </span>
              <span className="slot-quip">{quip}</span>
            </>
          ) : (
            <span className="slot-spinning">Spinning…</span>
          )}
        </div>

        <div className={`slot-lever${reduced ? '' : ' pulled'}`} aria-hidden="true">
          <span className="slot-knob" />
        </div>

        {done && big && !reduced && (
          <div className="slot-coins" aria-hidden="true">
            {Array.from({ length: 40 }, (_, i) => (
              <span
                key={i}
                className={i % 3 === 0 ? 'confetti' : undefined}
                style={
                  {
                    '--x': `${Math.random() * 100}%`,
                    '--d': `${Math.random() * 1.1}s`,
                    '--r': `${Math.random() * 1080 - 540}deg`,
                    '--c': CONFETTI[i % CONFETTI.length],
                    '--drift': `${Math.random() * 120 - 60}px`,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        )}
        {done && outcome === 'high' && !reduced && (
          <div className="slot-sparkles" aria-hidden="true">
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} style={{ '--x': `${8 + Math.random() * 84}%`, '--y': `${8 + Math.random() * 70}%`, '--d': `${Math.random() * 0.6}s` } as React.CSSProperties}>
                ✦
              </span>
            ))}
          </div>
        )}
        {done && outcome === 'bust' && (
          <>
            <span className="slot-tilt">TILT</span>
            {!reduced && (
              <div className="slot-smoke" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            )}
          </>
        )}
        <span className="slot-skip">click to skip</span>
      </div>
    </div>
  );
}
