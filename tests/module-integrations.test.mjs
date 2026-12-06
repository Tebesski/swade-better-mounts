import assert from "node:assert/strict";
import test from "node:test";
import {chaseEnabled, chaseGroup, connectChases} from "../scripts/chases.mjs";
import {cargoEnabled, connectGrid} from "../scripts/cargo.mjs";

test("optional integrations use the active modules' APIs and tolerate older versions", async t => {
  const registrations = [];
  const grid = {active: true, api: {containerStorage: {registerStorageType: (...args) => registrations.push(args)}}};
  const group = {id: "riders", status: "chasing"};
  const state = {phase: "running", groups: [group]};
  const chase = {active: true, api: {chase: {
    dispatch() {}, sceneToken() {}, getChase: () => state, tokenInfo: () => ({group: group.id})
  }}};
  const scene = {flags: {"swade-better-subsystems": {chase: "saved"}}};
  const previousGame = globalThis.game;
  t.after(() => { globalThis.game = previousGame; });
  globalThis.game = {
    modules: new Map([["swade-better-subsystems", chase], ["swade-grid-inventory", grid]]), users: {}, user: {}
  };

  connectChases();
  assert.equal(chaseEnabled(), true);
  assert.deepEqual(chaseGroup({parent: scene}), {group, state, scene});
  await connectGrid();
  assert.deepEqual(registrations, [["npc", cargoEnabled]]);

  delete chase.api.chase;
  delete grid.api.containerStorage;
  connectChases();
  await connectGrid();
  assert.equal(chaseEnabled(), false);
  assert.equal(registrations.length, 1);
});
