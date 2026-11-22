/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FrameInput } from '../src/gesture/landmarks';
import {
  GestureEngine,
  type ControlEvent,
  type EngineOptions,
  type ValueSource,
} from '../src/gesture/engine';
import type { DeckId } from '../src/shared/protocol';

export interface Fixture {
  name: string;
  description: string;
  fps: number;
  frames: FrameInput[];
}

export function loadFixture(name: string): Fixture {
  return JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', `${name}.json`), 'utf8'),
  ) as Fixture;
}

/** A value store that applies 'set' events, like the mixer does. */
export class FakeMixer implements ValueSource {
  values: Record<string, number> = {};
  xf = 0.5;
  constructor(init: Record<string, number> = {}) {
    this.values = { ...init };
  }
  deckValue(deck: DeckId, control: string): number {
    return this.values[`${deck}.${control}`] ?? (control.startsWith('kill') ? 0 : 0.5);
  }
  crossfader(): number {
    return this.xf;
  }
  apply(ev: ControlEvent): void {
    if (ev.type !== 'set') return;
    if (ev.control === 'crossfader') this.xf = ev.value;
    else if (ev.deck) this.values[`${ev.deck}.${ev.control}`] = ev.value;
  }
}

export function run(name: string, mixer = new FakeMixer(), opts: EngineOptions = {}) {
  const engine = new GestureEngine(mixer, opts);
  const events: (ControlEvent & { t: number })[] = [];
  for (const f of loadFixture(name).frames) {
    for (const ev of engine.process(f)) {
      mixer.apply(ev);
      events.push({ ...ev, t: f.t });
    }
  }
  return { engine, events, mixer };
}
