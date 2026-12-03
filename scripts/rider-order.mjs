import { actorTokens, boundRiders, changesRide } from "./relationships.mjs";
import { movementPoint } from "./movement.mjs";
// Rendering only: physical elevation and saved token sorting stay unchanged.
export function orderRiders(tokens, rideOf, previous = new Set()) {
  const next = new Set();
  const ranks = new Map();
  const visiting = new Set();
  function rank(token) {
    if (!token?.mesh || token.destroyed) return null;
    if (ranks.has(token)) return ranks.get(token);
    const base = {
      sort: previous.has(token) ? token.document.sort : token.mesh.sort,
      elevation: previous.has(token) ? token.document.elevation : token.mesh.elevation,
    };
    if (visiting.has(token)) return base;
    visiting.add(token);
    const mount = rideOf(token.document)?.mount.object;
    const below = mount && rank(mount);
    if (below) {
      base.sort = Math.max(token.document.sort, below.sort + 1);
      base.elevation = Math.max(token.document.elevation, below.elevation);
      next.add(token);
    }
    visiting.delete(token);
    ranks.set(token, base);
    return base;
  }
  for (const token of new Set([...tokens, ...previous])) rank(token);
  for (const [token, order] of ranks) {
    if (!next.has(token) && !previous.has(token)) continue;
    token.mesh.sort = order.sort;
    token.mesh.elevation = order.elevation;
  }
  return next;
}

export function installRiderOrder(rideOf, isChaseToken) {
  let mounts = new Map();
  let riders = new Map();
  let previous = new Set();
  const fade = new Map();
  const motion = new Map();
  const installed = new WeakSet();

  function sortTargets() {
    const objects = canvas.tokens?.objects;
    if (!objects) return;
    objects.sortDirty = true;
    if (installed.has(objects)) return;
    installed.add(objects);
    const sortChildren = objects.sortChildren;
    objects.sortChildren = function () {
      sortChildren.call(this);
      if (!riders.size) return;
      const order = new Map(this.children.map((token, index) => [token, index]));
      // Foundry sorts hit targets separately from token artwork.
      for (const [id, initial] of riders) {
        const token = canvas.scene?.tokens.get(id)?.object;
        if (!order.has(token)) continue;
        let mount = initial;
        const seen = new Set([token.id]);
        while (mount && !seen.has(mount.id)) {
          seen.add(mount.id);
          const object = mount.object;
          if (order.has(object)) order.set(token, Math.max(order.get(token), order.get(object) + 0.5));
          mount = riders.get(mount.id);
        }
      }
      // An unowned passenger can otherwise cover the player's rider completely.
      if (!game.user.isGM) {
        for (const group of mounts.values()) {
          const objects = group.map((rider) => rider.object).filter((object) => order.has(object));
          const unowned = objects.filter((object) => !object.isOwner);
          if (!unowned.length) continue;
          const top = Math.max(...unowned.map((object) => order.get(object)));
          for (const object of objects)
            if (object.isOwner) order.set(object, Math.max(order.get(object), top + 0.25));
        }
      }
      this.children.sort((a, b) => order.get(a) - order.get(b));
    };
  }

  function refreshOrder({ hitTargets = true } = {}) {
    const tokens = new Set();
    for (const [id, group] of mounts) {
      tokens.add(canvas.scene?.tokens.get(id)?.object);
      for (const token of group) tokens.add(token.object);
    }
    previous = orderRiders(
      tokens,
      (token) => {
        const mount = riders.get(token.id);
        return mount && { mount };
      },
      previous
    );
    if (!hitTargets) return;
    const meshes = new Set([...tokens].map((token) => token?.mesh).filter(Boolean));
    for (const [mesh, original] of fade) {
      if (meshes.has(mesh)) continue;
      if (!mesh.destroyed) mesh.hoverFade = original;
      fade.delete(mesh);
    }
    for (const mesh of meshes) {
      if (!fade.has(mesh)) fade.set(mesh, mesh.hoverFade);
      mesh.hoverFade = false;
    }
    sortTargets();
  }

  function rebuild() {
    mounts = new Map();
    riders = new Map();
    for (const token of boundRiders(canvas.scene)) {
      const mount = rideOf(token)?.mount;
      if (!mount) continue;
      riders.set(token.id, mount);
      if (!mounts.has(mount.id)) mounts.set(mount.id, []);
      mounts.get(mount.id).push(token);
    }
    for (const [id, move] of motion) {
      const mount = canvas.scene?.tokens.get(id);
      if (!mount || (move.driver.document !== mount && riders.get(move.driver.id) !== mount)) {
        stop(id, move);
        continue;
      }
      const peers = (mounts.get(id) ?? []).filter(
        (rider) => rider !== move.driver.document && move.peers.includes(rider)
      );
      if (
        mount !== move.driver.document &&
        move.peers.includes(mount) &&
        riders.get(move.driver.id) === mount
      )
        peers.push(mount);
      for (const token of move.peers)
        if (!peers.includes(token)) token.object?.renderFlags.set({ refreshPosition: true });
      if (peers.length) move.peers = peers;
      else stop(id, move);
    }
    refreshOrder();
  }

  function stop(id, move) {
    clearTimeout(move.timer);
    if (motion.get(id) !== move) return;
    motion.delete(id);
    for (const token of move.peers) token.object?.renderFlags.set({ refreshPosition: true });
  }

  function follow(move) {
    const { driver, peers } = move;
    for (const token of peers) {
      const object = token.object;
      if (!object?.mesh || object.destroyed) continue;
      const offset = move.offsets.get(token);
      object.position.set(Math.round(driver.position.x + offset.x), Math.round(driver.position.y + offset.y));
      object.mesh.position.copyFrom(driver.mesh.position);
    }
  }

  function finish(id, move) {
    if (motion.get(id) !== move || !move.finished) return;
    const leader = move.driver.document._source;
    if (move.peers.some((token) => {
      const offset = move.offsets.get(token);
      return token._source.x !== leader.x + offset.x || token._source.y !== leader.y + offset.y;
    }))
      return;
    stop(id, move);
  }

  Hooks.on("updateToken", (token, changes, options) => {
    if (token.parent !== canvas.scene) return;
    if (changesRide(changes)) rebuild();
    if (!("x" in changes || "y" in changes)) return;
    const mount = riders.get(token.id) ?? token;
    const group = mounts.get(mount.id);
    const driver = token.object;
    if (!driver?.mesh || !group || isChaseToken(token)) return;
    if (options.bmvMovement) {
      const move = motion.get(mount.id);
      if (move) finish(mount.id, move);
      return;
    }
    if (rideOf(token)?.mode === "climb") return;
    const peers = [mount, ...group].filter((peer) => peer !== token && !isChaseToken(peer));
    if (!peers.length) return;
    const offsets = new Map(peers.map((peer) => [peer, movementPoint(token, peer, { x: 0, y: 0 })]));
    const move = { driver, peers, offsets, finished: false };
    clearTimeout(motion.get(mount.id)?.timer);
    motion.set(mount.id, move);
    const complete = () => {
      if (motion.get(mount.id) !== move) return;
      move.finished = true;
      follow(move);
      finish(mount.id, move);
      if (motion.get(mount.id) !== move) return;
      // Release visual following if a document update was rejected.
      move.timer = setTimeout(() => stop(mount.id, move), 2000);
    };
    const animation = driver.movementAnimationPromise;
    if (animation) void animation.then(complete, complete);
    else queueMicrotask(complete);
  });
  Hooks.on("refreshToken", (token, flags) => {
    const mount = riders.get(token.id);
    if (!mount && !mounts.has(token.id)) return;
    if (flags.refreshState || flags.refreshElevation) refreshOrder({ hitTargets: !!flags.refreshState });
    if (flags.refreshPosition) {
      const move = motion.get(mount?.id ?? token.id);
      if (move) follow(move);
    }
  });
  Hooks.on("drawToken", (token) => {
    if (riders.has(token.id) || mounts.has(token.id)) refreshOrder();
  });
  const sceneChange = (token) => {
    if (token.parent === canvas.scene) rebuild();
  };
  Hooks.on("canvasReady", rebuild);
  const changed = (document, changes) => {
    if (changes && !("disabled" in changes || "flags" in changes ||
      "system" in changes || "effects" in changes || "transfer" in changes)) return;
    const actor = document.actor ?? document.parent?.actor ?? document.parent;
    if (actor?.documentName !== "Actor") return;
    if (
      actorTokens(actor, canvas.scene).some(
        (token) =>
          riders.has(token.id) || mounts.has(token.id) || token.flags?.["swade-better-mounts"]?.ride
      )
    )
      rebuild();
  };
  for (const hook of ["updateActiveEffect", "updateItem"]) Hooks.on(hook, changed);
  for (const hook of ["createActiveEffect", "deleteActiveEffect", "deleteItem"])
    Hooks.on(hook, (document) => changed(document));
  for (const hook of ["createToken", "deleteToken"]) Hooks.on(hook, sceneChange);
  Hooks.on("canvasTearDown", () => {
    previous.clear();
    riders.clear();
    mounts.clear();
    fade.clear();
    for (const move of motion.values()) clearTimeout(move.timer);
    motion.clear();
  });
  rebuild();
}
