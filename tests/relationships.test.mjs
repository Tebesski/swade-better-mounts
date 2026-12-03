import test from "node:test";
import assert from "node:assert/strict";
import { ID } from "../scripts/common.mjs";
import {
  actorTokens,
  boundRiders,
  changesRide,
  installRelationshipIndex,
  riderCandidates,
} from "../scripts/relationships.mjs";

test("lookups scan the scene once and invalidate only for relationship changes", () => {
  const hooks = new Map();
  globalThis.Hooks = { on: (name, callback) => hooks.set(name, callback) };
  installRelationshipIndex();
  const scene = { id: "trail" };
  const tokens = [];
  let scans = 0;
  scene.tokens = {
    *[Symbol.iterator]() {
      scans++;
      yield* tokens;
    },
    has: (id) => tokens.some((t) => t.id === id),
  };
  const doc = (id, actorId, actorLink = true) => ({
    id,
    actorId,
    actorLink,
    parent: scene,
    uuid: `Scene.trail.Token.${id}`,
    flags: {},
    getFlag(scope, key) {
      return this.flags[scope]?.[key];
    },
  });
  const mount = doc("mount", "horse");
  const rider = doc("rider", "rider");
  const copy = doc("copy", "rider");
  const linked = { uuid: "Actor.rider" };
  const binding = { rider: rider.uuid, scene: scene.id, mountUuid: mount.uuid };
  rider.flags[ID] = { ride: binding };
  copy.flags[ID] = { ride: binding };
  tokens.push(mount, rider, copy);
  for (let i = 0; i < 1000; i++) {
    assert.deepEqual(riderCandidates(mount), [rider]);
    assert.deepEqual(actorTokens(linked, scene), [rider, copy]);
  }
  assert.equal(scans, 1);
  hooks.get("updateToken")(mount, { flags: { "other-module": { marker: true } }, x: 100 });
  assert.deepEqual(boundRiders(scene), [rider]);
  assert.equal(scans, 1);
  delete rider.flags[ID].ride;
  hooks.get("updateToken")(rider, { flags: { [ID]: { "-=ride": null } } });
  assert.deepEqual(riderCandidates(mount), []);
  assert.equal(scans, 2);
  const synthetic = doc("unlinked", "rider", false);
  tokens.push(synthetic);
  hooks.get("createToken")(synthetic);
  assert.deepEqual(actorTokens(linked, scene), [rider, copy]);
  assert.deepEqual(actorTokens({ isToken: true, token: synthetic }, scene), [synthetic]);
  assert.deepEqual(actorTokens({ isToken: true, token: synthetic }, { id: "other" }), []);
});

test("relationship change detection tolerates nested and flattened Foundry updates", () => {
  assert(changesRide({ actorLink: true }));
  assert(changesRide({ [`flags.${ID}.ride`]: {} }));
  assert(changesRide({ flags: { [`-=${ID}`]: null } }));
  assert(!changesRide({ flags: { [ID]: { dismountedGroup: "x" } } }));
});
