import test from "node:test";
import assert from "node:assert/strict";
import { mountedMeleePenalty, ridingCap, weaponReach } from "../scripts/rules.mjs";

test("Horsemanship handles untrained Riding and flat modifiers above d12", () => {
  assert.deepEqual(ridingCap({ sides: 8, modifier: 0 }), { sides: 4, adjustment: -2 });
  assert.deepEqual(ridingCap({ sides: 12, modifier: 2 }, { sides: 12, modifier: 1 }), { sides: 12, adjustment: -1 });
  assert.equal(ridingCap({ sides: 6, modifier: 0 }, { sides: 8, modifier: 0 }), null);
});

test("weapon Reach reduces the mount's Scale advantage by one step per point", () => {
  assert.equal(mountedMeleePenalty(2, 6, 0), 4);
  assert.equal(mountedMeleePenalty(2, 6, 1), 2);
  assert.equal(mountedMeleePenalty(2, 6, 2), 0);
  assert.equal(mountedMeleePenalty(0, 6, 2), 2);
  assert.equal(mountedMeleePenalty(6, 4, 2), 0);
});

test("Reach accepts native stats, Range text and normalized flags without stacking duplicate sources", () => {
  assert.equal(weaponReach({ range: "Reach" }), 1);
  assert.equal(weaponReach({ range: "Reach +1" }), 2);
  assert.equal(weaponReach({ range: "Reach 2" }), 2);
  assert.equal(weaponReach({ reach: 2, range: "melee" }, ["reach"]), 2);
  assert.equal(weaponReach({ reach: 1, range: "Reach" }, ["reach", "reach-2"]), 3);
  assert.equal(weaponReach({ range: "12/24/48" }, ["out-of-reach"]), 0);
});
