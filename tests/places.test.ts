import { expect, it } from 'vitest';
import { placeName } from '../server/places.ts';

it('names the nearest town, with its region and country in French', () => {
  expect(placeName(45.1885, 5.7245)).toBe('Grenoble, Auvergne-Rhône-Alpes, France');
  expect(placeName(48.8566, 2.3522)).toMatch(/^Paris.*, Île-de-France, France$/);
  expect(placeName(-33.87, 151.21)).toMatch(/^Sydney.*, New South Wales, Australie$/);
  expect(placeName(48.1173, -1.6778)).toBe('Rennes, Bretagne, France');
  expect(placeName(51.5074, -0.1278)).toMatch(/, Angleterre, Royaume-Uni$/);
});
it('says nothing in the middle of nowhere', () => {
  expect(placeName(30, -40)).toBeNull();
  expect(placeName(90, 0)).toBeNull();
});
