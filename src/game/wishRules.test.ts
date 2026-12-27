import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SUBMISSIONS_PER_VISITOR,
  MAX_WISH_LENGTH,
  MIN_FLOWER_GAP,
  POND_CENTER,
  STARTER_WISHES,
  WORLD_HALF_EXTENT,
  canPlaceFlowerAt,
  checkVisitorQuota,
  containsAbusiveText,
  findNearestFlower,
  getPlantPosition,
  groundHeightAt,
  groundStepAt,
  isPointInPond,
  makeVisitorId,
  sanitizeText,
  validateWishInput,
} from './wishRules';
import { MEADOW_INTERACTABLES, findNearestInteractable } from './interactions';

test('sanitizeText trims whitespace and strips angle brackets and control chars', () => {
  assert.equal(sanitizeText('  <b>Hello</b>\n\t2027!  '), 'bHello/b 2027!');
  assert.equal(sanitizeText('Peace\u0000and   joy'), 'Peace and joy');
});

test('containsAbusiveText detects direct and obfuscated slurs or profanity while sparing normal words', () => {
  assert.equal(containsAbusiveText('May 2027 be peaceful and bright'), false);
  assert.equal(containsAbusiveText('Good luck with your classic class project'), false);
  assert.equal(containsAbusiveText('fuck this year'), true);
  assert.equal(containsAbusiveText('sh1t happens'), true);
  assert.equal(containsAbusiveText('you are a b1tch'), true);
});

test('validateWishInput enforces flower enum, non-empty wish, max lengths, and abuse filter', () => {
  assert.equal(validateWishInput('bad_flower', 'Happy 2027', '').ok, false);
  assert.equal(validateWishInput('moon_lily', '   ', '').ok, false);
  assert.equal(validateWishInput('ember_rose', 'x'.repeat(MAX_WISH_LENGTH + 1), '').ok, false);
  assert.equal(validateWishInput('sunbloom', 'Happy 2027', 'a'.repeat(33)).ok, false);
  assert.equal(validateWishInput('starbell', 'bullshit wish', '').ok, false);

  const valid = validateWishInput('sakura_sprite', '  May kindness bloom in 2027  ', '  Mei  ');
  assert.equal(valid.ok, true);
  assert.equal(valid.wishText, 'May kindness bloom in 2027');
  assert.equal(valid.authorName, 'Mei');
  assert.equal(valid.flowerType, 'sakura_sprite');
});

test('canPlaceFlowerAt enforces world bounds, pond clearance, and minimum gap between blooms', () => {
  const existing = [{ x: 0, z: 0 }];
  assert.equal(canPlaceFlowerAt(0.5, 0.5, existing).ok, false);
  assert.equal(canPlaceFlowerAt(MIN_FLOWER_GAP, 0, existing).ok, true);
  assert.equal(canPlaceFlowerAt(WORLD_HALF_EXTENT + 1, 0, existing).ok, false);
  assert.equal(canPlaceFlowerAt(0, -WORLD_HALF_EXTENT - 0.5, existing).ok, false);
  assert.equal(canPlaceFlowerAt(Number.NaN, 0, existing).ok, false);
  assert.equal(isPointInPond(POND_CENTER.x, POND_CENTER.z), true);
  assert.equal(canPlaceFlowerAt(POND_CENTER.x, POND_CENTER.z, existing).ok, false);
});

test('checkVisitorQuota blocks submissions beyond visitor limit and invalid visitor IDs', () => {
  const id = makeVisitorId();
  assert.equal(checkVisitorQuota(id, 0).ok, true);
  assert.equal(checkVisitorQuota(id, MAX_SUBMISSIONS_PER_VISITOR - 1).ok, true);
  assert.equal(checkVisitorQuota(id, MAX_SUBMISSIONS_PER_VISITOR).ok, false);
  assert.equal(checkVisitorQuota('bad id!', 0).ok, false);
});

test('getPlantPosition projects ahead of mage facing angle and clamps to meadow bounds', () => {
  const pos = getPlantPosition(0, 0, 0, 2);
  assert.equal(pos.x, 0);
  assert.equal(pos.z, 2);

  const clamped = getPlantPosition(WORLD_HALF_EXTENT, 0, Math.PI / 2, 3);
  assert.equal(clamped.x, WORLD_HALF_EXTENT);
});

test('findNearestFlower returns closest bloom within radius or null when far', () => {
  assert.equal(findNearestFlower(0, 0, STARTER_WISHES, 2), null);
  const first = STARTER_WISHES[0];
  const near = findNearestFlower(first.x + 0.4, first.z - 0.3, STARTER_WISHES, 3.2);
  assert.equal(near?.id, first.id);
});

test('groundStepAt and groundHeightAt produce flat center and stepped outer hills', () => {
  assert.equal(groundStepAt(0, 0), 0);
  assert.equal(groundHeightAt(1, -1), 0);
  const outer = groundStepAt(20, 20);
  assert.ok(outer >= 0 && outer <= 3);
  assert.equal(groundHeightAt(20, 20), outer * 0.42);
});

test('findNearestInteractable returns closest sanctuary landmark inside radius or null when far', () => {
  assert.equal(findNearestInteractable(0, 2.2), null);
  const well = findNearestInteractable(10.5, -3.1);
  assert.equal(well?.kind, 'well');
  const pier = findNearestInteractable(-7.0, -2.0);
  assert.equal(pier?.kind, 'pier');
  const shrine = findNearestInteractable(0, -12.2);
  assert.equal(shrine?.kind, 'shrine');
  assert.equal(MEADOW_INTERACTABLES.length, 14);
});
