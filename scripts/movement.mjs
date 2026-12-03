export function movementPoint(source, target, waypoint) {
  const point = source.getCenterPoint(waypoint);
  const origin = target.getCenterPoint({ x: 0, y: 0 });
  return {
    ...(waypoint.x === undefined ? {} : { x: Math.round(point.x - origin.x) }),
    ...(waypoint.y === undefined ? {} : { y: Math.round(point.y - origin.y) }),
    ...(waypoint.elevation === undefined ? {} : { elevation: waypoint.elevation }),
    ...(waypoint.level === undefined ? {} : { level: waypoint.level }),
  };
}

const coordinates = new Set(["x", "y", "elevation", "level", "snapped", "explicit", "checkpoint", "action"]);
const waypointsFor = (instruction) => instruction.waypoints ?? [instruction.destination];

export async function mountMovement(scene, instructions, options, api) {
  if (options?.bmvMovement) return api.moveTokens(instructions);
  const local = { ...instructions };
  const grouped = new Map();
  for (const [id, instruction] of Object.entries(instructions)) {
    const token = scene.tokens.get(id);
    if (!token || instruction.planned || options?.planned || instruction.dimensions) continue;
    const ride = token.isOwner ? api.rideOf(token) : null;
    const mount = ride?.mode === "ride" ? ride.mount : token;
    if (mount !== token && !mount.isOwner && !api.canObserve(mount)) continue;
    const rider = mount !== token ? token : !token.isOwner && api.observerRider(token);
    if (mount === token && !rider) continue;
    if (api.isChaseToken(token) || api.isChaseToken(mount)) continue;
    const path = waypointsFor(instruction);
    if (!path.length || !path.every((point) => point && Object.keys(point).every((key) => coordinates.has(key))))
      continue;
    const group = grouped.get(mount.id) ?? { mount, rider, leader: token, ids: [] };
    group.ids.push(id);
    grouped.set(mount.id, group);
  }
  if (!grouped.size) return api.moveTokens(instructions);

  const pending = [];
  const aliases = [];
  for (const { mount, rider, leader, ids } of grouped.values()) {
    const direct = instructions[mount.id];
    const instruction = direct ?? instructions[leader.id];
    if (direct?.dimensions || direct?.planned) continue;
    // An explicit move of the mount has precedence over passenger movement.
    const source = direct ? mount : leader;
    const path = waypointsFor(instruction);
    for (const id of ids) delete local[id];
    if (mount.isOwner) {
      aliases.push({ id: mount.id, ids });
      if (direct) continue;
      const { destination: _destination, ...rest } = instruction;
      local[mount.id] = {
        ...rest,
        waypoints: path.map(({ snapped, ...point }) => {
          const projected = movementPoint(source, mount, point);
          return { ...point, ...projected, snapped: !!snapped && projected.x === point.x && projected.y === point.y };
        }),
      };
    } else {
      if (!path.length || !path.every((point) => point && Object.keys(point).every((key) => coordinates.has(key))))
        throw new Error("Only movement is available for an observed mount.");
      delete local[mount.id];
      const binding = api.rideOf(rider);
      let x = mount._source.x;
      let y = mount._source.y;
      const route = path.map((point) => {
        const projected = movementPoint(source, mount, point);
        x = projected.x ?? x;
        y = projected.y ?? y;
        return { ...projected, x, y, checkpoint: point.checkpoint };
      });
      pending.push(api.requestRide({
        command: "move",
        rider: rider.uuid,
        key: binding.key,
        path: route.slice(0, -1),
        destination: route.at(-1),
      }).then((result) => [mount.id, ...ids].map((id) => [id, result !== false])));
    }
  }
  const [result, ...remote] = await Promise.all([
    Object.keys(local).length ? api.moveTokens(local) : {}, ...pending,
  ]);
  for (const { id, ids } of aliases)
    for (const riderId of ids) result[riderId] = result[id] ?? false;
  for (const entries of remote)
    for (const [id, completed] of entries) result[id] = completed;
  return result;
}

export function dragMovement(scene, updates, options, api) {
  if (options.method !== "dragging" || !options.movement ||
    updates.some((update) => Object.keys(update).length !== 1 || !options.movement[update._id]?.waypoints))
    return;
  const instructions = Object.fromEntries(updates.map(({ _id }) => {
    const instruction = options.movement[_id];
    // Foundry's drag path includes size and measurement data from its preview.
    const waypoints = instruction.waypoints.map((point) =>
      Object.fromEntries(Object.entries(point).filter(([key]) => coordinates.has(key)))
    );
    return [_id, { ...instruction, waypoints }];
  }));
  let updated = [];
  return mountMovement(scene, instructions, options, {
    ...api,
    moveTokens: async (local) => {
      const movement = Object.fromEntries(Object.entries(local).map(([id, instruction]) => [
        id, instruction === instructions[id] ? options.movement[id] : instruction,
      ]));
      updated = await api.updateTokens(Object.keys(local).map((_id) => ({ _id })), { ...options, movement });
      return Object.fromEntries(updated.map((token) => [token.id, true]));
    },
  }).then((results) => {
    const documents = new Set(updated);
    for (const id of Object.keys(results)) {
      const token = scene.tokens.get(id);
      if (token) documents.add(token);
    }
    return [...documents];
  });
}
