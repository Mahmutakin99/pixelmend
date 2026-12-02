import {expect, it} from 'vitest';
import {strokeGroups} from './brush';
import type {Stroke} from '../document';

const stroke = (id: string, extra: Partial<Stroke> = {}): Stroke => ({id, mode: 'draw', points: [{x: 1, y: 1}], color: '#000000', opacity: .5, size: 4, hardness: 1, ...extra});

it('groups brush-2 continuation chunks into one stroke and keeps legacy strokes separate', () => {
  const groups = strokeGroups([stroke('a', {brush: 2}), stroke('a:8191', {brush: 2, continuation: true}), stroke('b'), stroke('b:8191', {continuation: true})]);
  expect(groups.map(g => g.map(s => s.id))).toEqual([['a', 'a:8191'], ['b'], ['b:8191']]);
});
