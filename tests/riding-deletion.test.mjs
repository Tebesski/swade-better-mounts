import test from "node:test";
import assert from "node:assert/strict";
import { affectedRiders } from "../scripts/riding-deletion.mjs";

test("batch deletion lists each affected rider once, including all mount passengers", () => {
  const scene = { tokens: [] };
  const mount = { uuid: "mount", parent: scene };
  const first = { uuid: "rider-1", parent: scene, mount };
  const second = { uuid: "rider-2", parent: scene, mount };
  scene.tokens.push(mount, first, second);
  const rideOf = (token) => (token.mount ? { mount: token.mount } : null);
  assert.deepEqual(affectedRiders([mount, first], rideOf), [first, second]);
  assert.deepEqual(affectedRiders([first], rideOf), [first]);
  assert.deepEqual(
    affectedRiders([mount], () => null),
    [],
  );
});
