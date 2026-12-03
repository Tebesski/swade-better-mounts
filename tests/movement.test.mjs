import test from "node:test";
import assert from "node:assert/strict";
import { dragMovement, mountMovement, movementPoint } from "../scripts/movement.mjs";

function fixture(mountOwner) {
  function token(id, size, x, isOwner = true) {
    return {
      id, uuid: id, isOwner, _source: { x, y: x },
      getCenterPoint: ({ x, y }) => ({ x: x + size / 2, y: y + size / 2 }),
    };
  }
  const mount = token("horse", 200, 100, mountOwner);
  const first = token("first", 100, 150);
  const second = token("second", 100, 150);
  const unrelated = token("unrelated", 100, 400);
  const scene = { tokens: new Map([mount, first, second, unrelated].map((t) => [t.id, t])) };
  const binding = { mode: "ride", mount, key: "mounted" };
  return {
    scene, mount, first,
    api: {
      rideOf: (t) => t === first || t === second ? binding : null,
      observerRider: (t) => t === mount ? first : null,
      isChaseToken: () => false,
      canObserve: () => true,
    },
  };
}

test("moving multiple owned riders validates one mount route and preserves unrelated movement", async () => {
  const { scene, api, first, mount } = fixture(true);
  assert.deepEqual(movementPoint(first, mount, { x: 250, y: 350, elevation: 5 }),
    { x: 200, y: 300, elevation: 5 });
  api.moveTokens = async (instructions) => {
    assert.deepEqual(Object.keys(instructions).sort(), ["horse", "unrelated"]);
    assert.deepEqual(instructions.horse.waypoints, [
      { x: 200, y: 300, snapped: false, checkpoint: true },
      { elevation: 5, explicit: true, snapped: false },
    ]);
    return { horse: false, unrelated: true };
  };
  const results = await mountMovement(scene, {
    first: { waypoints: [{ x: 250, y: 350, snapped: true, checkpoint: true }, { elevation: 5, explicit: true }] },
    second: { destination: { x: 400, y: 400 } },
    unrelated: { destination: { x: 500, y: 400 } },
  }, {}, api);
  assert.deepEqual(results, { horse: false, first: false, second: false, unrelated: true });
});

test("an explicitly moved observed mount overrides the rider route and reports whether it completed", async () => {
  const { scene, api } = fixture(false);
  let calls = 0;
  api.requestRide = async (data) => {
    calls++;
    assert.equal(data.key, "mounted");
    assert.deepEqual(data.path, [{ x: 200, y: 100, checkpoint: true }]);
    assert.equal(data.destination.x, 400);
    assert.equal(data.destination.y, 100);
    assert.equal(data.destination.elevation, 5);
    return true;
  };
  const results = await mountMovement(scene, {
    first: { destination: { x: 450, y: 250 } },
    horse: { waypoints: [{ x: 200, checkpoint: true }, { x: 400, elevation: 5 }] },
  }, {}, api);
  assert.deepEqual(results, { first: true, horse: true });
  assert.equal(calls, 1);
});

test("canvas drag projects the rider's native preview path and leaves other drag data intact", async () => {
  const { scene, api, mount, first } = fixture(true);
  const other = scene.tokens.get("unrelated");
  const movement = {
    first: { waypoints: [{ x: 350, y: 150, width: 1, height: 1, depth: 1, checkpoint: true }] },
    unrelated: { waypoints: [{ x: 500, y: 400, width: 1, action: "walk" }] },
  };
  api.updateTokens = async (updates, options) => {
    assert.deepEqual(updates.map((update) => update._id).sort(), ["horse", "unrelated"]);
    assert.deepEqual(options.movement.horse.waypoints, [
      { x: 300, y: 100, checkpoint: true, snapped: false },
    ]);
    assert.equal(options.movement.unrelated, movement.unrelated);
    return [mount, other];
  };
  const updated = await dragMovement(scene, [{ _id: first.id }, { _id: other.id }], {
    method: "dragging", movement,
  }, api);
  assert.deepEqual(updated, [mount, other, first]);
});
