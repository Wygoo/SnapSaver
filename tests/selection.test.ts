import { expect, it } from 'vitest';
import { addRange } from '../web/useSelection.ts';

const order = [1, 2, 3, 4, 5, 6];
it('selects a range in the direction of the gesture, after what was already selected', () => {
  expect(addRange([], order, 2, 5)).toEqual([2, 3, 4, 5]);
  expect(addRange([], order, 5, 2)).toEqual([5, 4, 3, 2]);
  expect(addRange([6, 3], order, 2, 4)).toEqual([6, 3, 2, 4]);
});
it('gives back what was selected before when the gesture returns', () => {
  expect(addRange([6], order, 2, 2)).toEqual([6, 2]);
  expect(addRange([6], order, 2, 99)).toEqual([6]);
});
