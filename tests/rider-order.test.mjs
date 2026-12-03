import test from "node:test";
import assert from "node:assert/strict";
import { orderRiders } from "../scripts/rider-order.mjs";

function token(sort = 0, elevation = 0) {
  const object = { document: { sort, elevation }, mesh: { sort, elevation } };
  object.document.object = object;
  return object;
}
const rideOf = (document) =>
  document.mount ? { mount: document.mount.document } : null;

test("all riders stay above a selected mount with a higher saved sort", () => {
  const mount = token(100),
    first = token(),
    second = token(50);
  mount.mesh.zIndex = 2;
  first.document.mount = second.document.mount = mount;
  orderRiders([first, second, mount], rideOf);
  assert.equal(first.mesh.sort, 101);
  assert.equal(second.mesh.sort, 101);
  assert.equal(first.document.sort, 0);
});

test("changing mount order and animated elevation keeps riders visually above it", () => {
  const mount = token(),
    rider = token();
  rider.document.mount = mount;
  let previous = orderRiders([mount, rider], rideOf);
  mount.mesh.sort = 900;
  mount.mesh.elevation = 20;
  previous = orderRiders([mount, rider], rideOf, previous);
  assert.equal(rider.mesh.sort, 901);
  assert.equal(rider.mesh.elevation, 20);
  assert.equal(rider.document.elevation, 0);
  assert.equal(previous.size, 1);
});

test("dismounting restores native render order and elevation", () => {
  const mount = token(99, 10),
    rider = token(5, 0);
  rider.document.mount = mount;
  const previous = orderRiders([mount, rider], rideOf);
  delete rider.document.mount;
  assert.equal(orderRiders([mount, rider], rideOf, previous).size, 0);
  assert.deepEqual(rider.mesh, { sort: 5, elevation: 0 });
});

test("fresh scene objects and nested riding resolve independently of input order", () => {
  const mount = token(20),
    rider = token(),
    passenger = token();
  rider.document.mount = mount;
  passenger.document.mount = rider;
  orderRiders([passenger, rider, mount], rideOf);
  assert.equal(rider.mesh.sort, 21);
  assert.equal(passenger.mesh.sort, 22);
});

test("unrelated and destroyed tokens are left alone", () => {
  const normal = token(8),
    destroyed = token(7);
  destroyed.destroyed = true;
  normal.mesh.sort = 12;
  orderRiders([normal, destroyed], rideOf);
  assert.equal(normal.mesh.sort, 12);
  assert.equal(destroyed.mesh.sort, 7);
});
