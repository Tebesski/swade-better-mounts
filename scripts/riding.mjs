import { dialogStyle, ID, flag, isCreature, warn, guarded, ask, escape } from "./common.mjs";
import { EFFECTS, PACK, hasMountEffect, isMountEffect, riderEffects } from "./content.mjs";
import { isChaseToken, chaseMount, chaseGroup, chaseRiderCandidates } from "./chases.mjs";
import { installRiderOrder } from "./rider-order.mjs";
import { actorTokens, riderCandidates } from "./relationships.mjs";
import { installRidingDeletion } from "./riding-deletion.mjs";
import { dragMovement, mountMovement, movementPoint } from "./movement.mjs";

const QUERY = ID + ".riding";
let queue = Promise.resolve();
export function rideOf(rider) {
  const ride = flag(rider, "ride");
  if (!ride || ride.rider !== rider.uuid || ride.scene !== rider.parent?.id) return null;
  const mount = rider.parent.tokens.get(ride.mount);
  if (
    !mount?.actor ||
    mount.uuid !== ride.mountUuid ||
    (ride.mountActor && mount.actor.uuid !== ride.mountActor) ||
    !riderEffects(rider.actor, rider).some(
      (e) => !e.disabled && !e.isSuppressed && flag(e, "binding")?.key === ride.key
    )
  )
    return null;
  if (ride.mode !== "climb" && !hasMountEffect(mount.actor)) return null;
  return { ...ride, mount };
}
export function sourceToken(actor, options) {
  if (!actor) return null;
  const exact = options?.bmvStayMounted?.rider ?? options?.sbeRequest?.tokenUuid ??
    options?.sbeResponse?.defenderUuid ?? options?.bmvSource;
  if (exact) {
    const token = fromUuidSync(exact);
    if (token?.actor === actor) return token;
  }
  if (actor.isToken)
    return actor.token?.parent === canvas.scene && actor.token.parent.tokens.has(actor.token.id)
      ? actor.token
      : null;
  const tokens = actorTokens(actor, canvas.scene);
  if (tokens.length < 2) return tokens[0] ?? null;
  const selected = tokens.filter((t) => t.object?.controlled);
  if (selected.length === 1) return selected[0];
  const mounted = tokens.filter((t) => rideOf(t));
  if (mounted.length === 1) return mounted[0];
  return null;
}
export async function chooseSource(actor) {
  if (actor.isToken) return sourceToken(actor);
  const scene = canvas.scene;
  const tokens = actorTokens(actor, scene).filter((t) => t.actor.isOwner);
  if (!tokens.length) return null;
  if (tokens.length === 1) return tokens[0];
  const selected = tokens.filter((t) => t.object?.controlled);
  if (selected.length === 1) return selected[0];
  const id = await ask(
    "Choose rider token",
    `<select name="token" aria-label="Rider token">${tokens.map((t) => `<option value="${t.id}">${escape(t.name)} (${t._source.x}, ${t._source.y})</option>`).join("")}</select>`,
    "Use token",
    (form) => form.token.value
  );
  return canvas.scene === scene ? scene?.tokens.get(id) : null;
}
function permission(token, user, level) {
  return token?.actor?.testUserPermission(user, level);
}
function serial(task) {
  const operation = queue.catch(() => {}).then(task);
  queue = operation.catch(() => {});
  return operation;
}
async function execute(data, user) {
  const rider = fromUuidSync(data.rider);
  if (rider?.documentName !== "Token" || !permission(rider, user, "OWNER"))
    throw new Error("You must own the rider.");
  if (data.command === "mount") {
    const mount = fromUuidSync(data.mount);
    if (Hooks.call("swadeBetterMountsCanMount", rider, mount) === false)
      throw new Error("Release the conflicting token interaction before mounting.");
    const current = rideOf(rider);
    if (data.switchFrom) {
      if (current?.mode !== "ride" || current.key !== data.switchFrom)
        throw new Error("The rider's mount changed before the switch was confirmed.");
    } else if (current) throw new Error("Remove Rider before mounting again.");
    if (
      !isCreature(rider.actor) ||
      !mount?.actor ||
      mount.parent !== rider.parent ||
      mount === rider ||
      mount.actor === rider.actor
    )
      throw new Error("Choose another token on the rider's scene.");
    if (
      !user.isGM &&
      (!user.active ||
        user.viewedScene !== rider.parent.id ||
        rider.isSecret ||
        mount.isSecret ||
        mount.hidden)
    )
      throw new Error("Choose a visible mount on the viewed scene.");
    const climb = data.mode === "climb";
    if (climb && !user.isGM) throw new Error("A GM resolves climbing a giant foe.");
    if (!climb && (!hasMountEffect(mount.actor) || !permission(mount, user, "OBSERVER")))
      throw new Error("The target needs Mount and Observer or Owner access.");
    let ancestor = mount;
    const visited = new Set([rider]);
    while (ancestor) {
      if (visited.has(ancestor)) throw new Error("Riding links cannot form a cycle.");
      visited.add(ancestor);
      ancestor = rideOf(ancestor)?.mount;
    }
    if (riderCandidates(rider).some((t) => rideOf(t)?.mount === rider))
      throw new Error("A token carrying riders cannot itself mount another token.");
    const binding = {
      rider: rider.uuid,
      scene: rider.parent.id,
      mount: mount.id,
      mountUuid: mount.uuid,
      mountActor: mount.actor.uuid,
      key: foundry.utils.randomID(),
      mode: climb ? "climb" : "ride",
    };
    const oldChase = current && chaseGroup(rider);
    let effect =
      current &&
      riderEffects(rider.actor, rider).find(
        (e) => flag(e, "binding")?.key === current.key && !e.disabled && !e.isSuppressed
      );
    const previous = effect && {
      ["flags." + ID + ".binding"]: flag(effect, "binding"),
      description: effect.description,
    };
    if (!effect) {
      const template = await game.packs.get(PACK)?.getDocument("BMVRiderEffect01");
      if (!template)
        throw new Error(
          "The Rider template is unavailable. Load the Mounts and Mounted Combat compendium."
        );
      [effect] = await game.modules.get(EFFECTS).api.applyEffectTemplate(template, rider.actor);
      if (!effect) throw new Error("Better Effects could not apply Rider.");
    }
    try {
      await effect.update({
        [`flags.${ID}.binding`]: binding,
        description: `<p>${climb ? "Climbing" : "Riding"} ${escape(mount.name)} on ${escape(rider.parent.name)}.</p><p>Remove Rider to detach this token.</p>`,
      });
      await rider.update(
        {
          [`flags.${ID}.ride`]: binding,
          ...(climb && data.climbSpot === true ? { [`flags.${ID}.climbSpot`]: true } : {}),
          ...(oldChase
            ? { [`flags.${ID}.dismountedGroup`]: oldChase.group.id }
            : { [`flags.${ID}.-=dismountedGroup`]: null }),
          ...(isChaseToken(rider)
            ? { elevation: mount.elevation, level: mount.level }
            : movementPoint(mount, rider, mount._source)),
        },
        { bmvMovement: true }
      );
    } catch (error) {
      if (previous) await effect.update(previous);
      else await effect.delete();
      throw error;
    }
    await syncSceneInitiative(rider.parent);
    return binding.key;
  }
  if (data.command === "dismount") {
    const ride = rideOf(rider);
    if (data.key && ride?.key !== data.key) return;
    const effects = riderEffects(rider.actor, rider);
    if (effects.length)
      await rider.actor.deleteEmbeddedDocuments(
        "ActiveEffect",
        effects.map((e) => e.id)
      );
    await clearLink(rider);
    return;
  }
  if (data.command === "move") {
    const ride = rideOf(rider);
    if (
      !ride ||
      ride.key !== data.key ||
      ride.mode === "climb" ||
      !permission(ride.mount, user, "OBSERVER")
    )
      throw new Error("This riding link is unavailable.");
    const destination = data.destination;
    if (!destination || !["x", "y"].every((k) => Number.isFinite(destination[k])))
      throw new Error("Invalid movement.");
    if (destination.elevation !== undefined && !Number.isFinite(destination.elevation))
      throw new Error("Invalid elevation.");
    if (destination.level !== undefined && !rider.parent.levels.has(destination.level))
      throw new Error("Invalid scene level.");
    const mount = ride.mount;
    const horizontal = destination.x !== mount._source.x || destination.y !== mount._source.y;
    if (
      !user.isGM &&
      (!user.active ||
        user.viewedScene !== rider.parent.id ||
        game.paused ||
        rider.isSecret ||
        mount.isSecret ||
        mount.hidden)
    )
      throw new Error("Your mounted pair must be visible on the viewed scene in an unpaused game.");
    if (horizontal && (isChaseToken(rider) || isChaseToken(mount)))
      throw new Error("Move this pair with the Chase board.");
    const vertical = {
      ...(destination.elevation !== undefined ? { elevation: destination.elevation } : {}),
      ...(destination.level !== undefined ? { level: destination.level } : {}),
    };
    if (horizontal) {
      if (!mount.object || mount.parent !== canvas.scene)
        throw new Error("The active GM must view this scene to validate mount movement.");
      const next = { x: destination.x, y: destination.y, ...vertical };
      if (data.path && (!Array.isArray(data.path) || data.path.length > 64))
        throw new Error("Invalid mount route.");
      const route = [...(data.path ?? []), next];
      for (const entry of route) {
        if (!Number.isFinite(entry?.x) || !Number.isFinite(entry?.y))
          throw new Error("Invalid mount route.");
        const point = mount.getCenterPoint(entry);
        if (!mount.parent.dimensions.sceneRect.contains(point.x, point.y))
          throw new Error("The destination is outside the scene.");
      }
      return mount.move(
        route.map(({ x, y, elevation, level, checkpoint }, index) => ({
          x, y,
          ...(Number.isFinite(elevation) ? { elevation } : {}),
          ...(mount.parent.levels.has(level) ? { level } : {}),
          ...(checkpoint === true ? { checkpoint } : {}),
          ...(index === route.length - 1 ? vertical : {}),
        })),
        { constrainOptions: { ignoreWalls: false } }
      );
    }
    if (Object.keys(vertical).length) await mount.update(vertical, { bmvMovement: false });
    return;
  }
  throw new Error("Unknown riding action.");
}
export function requestRide(data) {
  const gm = game.users.activeGM;
  if (game.user.isGM)
    return data.command === "move" ? execute(data, game.user) : serial(() => execute(data, game.user));
  if (!gm) throw new Error("A GM must be connected to manage riding.");
  return gm.query(QUERY, data, data.command === "move" ? { timeout: 300000 } : undefined);
}
export async function mountAction(actor) {
  if (!actor?.isOwner) return;
  const rider = await chooseSource(actor);
  if (!rider)
    return warn(
      "Place this actor on the viewed scene. If it has multiple tokens, open the intended token's sheet."
    );
  const current = rideOf(rider);
  const target = [...game.user.targets]
    .map((t) => t.document)
    .find(
      (t) =>
        t.parent === rider.parent &&
        t !== rider &&
        t.actor !== rider.actor &&
        ((current?.mode === "ride" && current.mount === t) ||
          (hasMountEffect(t.actor) && permission(t, game.user, "OBSERVER")))
    );
  if (!target) return warn("Target a Mount you can Observe or Own.");
  if (current?.mode === "climb") return warn("Remove Rider before mounting.");
  if (current?.mount === target) return dismount(rider);
  if (current) {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      ...dialogStyle(),
      window: { title: "Change mount?" },
      content:
        "<p>Dismount " + escape(current.mount.name) + " and mount " + escape(target.name) + "?</p>",
      yes: { label: "Change mount" },
      no: { label: "Cancel" },
      rejectClose: false,
    });
    if (!confirmed) return;
  }
  return requestRide({
    command: "mount",
    rider: rider.uuid,
    mount: target.uuid,
    ...(current ? { switchFrom: current.key } : {}),
  });
}
export async function dismount(rider) {
  return requestRide({
    command: "dismount",
    rider: rider.uuid,
    key: rideOf(rider)?.key,
  });
}
export function resolveFall(rider, key) {
  return serial(async () => {
    if (rideOf(rider)?.key !== key) return false;
    await execute({ command: "dismount", rider: rider.uuid, key }, game.user);
    if (!rider.actor.statuses.has("prone"))
      await rider.actor.toggleActiveEffect("prone", { active: true });
    return true;
  });
}
async function clearLink(rider) {
  const chase = chaseGroup(rider);
  const changes = {};
  if (chase && flag(rider, "dismountedGroup") !== chase.group.id)
    changes[`flags.${ID}.dismountedGroup`] = chase.group.id;
  for (const key of ["ride", "climbSpot"]) if (flag(rider, key)) changes[`flags.${ID}.-=${key}`] = null;
  if (Object.keys(changes).length) await rider.update(changes);
  await syncSceneInitiative(rider.parent);
}
const moved = (changes) => ["x", "y", "elevation", "level"].some((key) => key in changes);

async function followMovement(token, changes, userId) {
  const chase = isChaseToken(token);
  const vertical = Object.fromEntries(
    ["elevation", "level"].filter((key) => key in changes).map((key) => [key, token._source[key]])
  );
  // Chase cards own horizontal placement, but mounted actors still share height.
  if (chase && !Object.keys(vertical).length) return;
  const ride = rideOf(token);
  if (ride?.mode === "ride" && !permission(ride.mount, game.users.get(userId), "OBSERVER")) {
    await execute({ command: "dismount", rider: token.uuid }, game.user);
    return;
  }
  if (ride?.mode === "climb") {
    // A climber may reposition on the foe but cannot move it.
    return;
  }
  const mount = ride?.mount ?? token;
  const peers = riderCandidates(mount).filter((t) => t !== token && rideOf(t)?.mount === mount);
  if (ride) peers.push(mount);
  const mountPosition = token === mount ? mount._source : movementPoint(token, mount, token._source);
  const updates = peers.flatMap((peer) => {
    const destination = chase || isChaseToken(peer)
      ? vertical
      : movementPoint(mount, peer, mountPosition);
    const changed = Object.fromEntries(
      Object.entries(destination).filter(([key, value]) => peer._source[key] !== value)
    );
    return Object.keys(changed).length ? [{ ...changed, _id: peer.id }] : [];
  });
  if (updates.length)
    await token.parent.updateEmbeddedDocuments("Token", updates, {
      bmvMovement: true,
      animate: false,
      pan: false,
      constrainOptions: { ignoreWalls: true, ignoreCost: true },
    });
}
let syncing = false;
async function syncSceneInitiative(scene) {
  for (const combat of game.combats)
    if (combat.scene === scene || combat.combatants.some((member) => member.token?.parent === scene))
      await syncInitiative(combat);
}
export async function syncInitiative(encounter) {
  if (game.users.activeGM !== game.user || syncing) return;
  syncing = true;
  try {
    for (const combat of encounter ? [encounter] : game.combats) {
      const present = new Map(combat.combatants.filter((c) => c.token).map((c) => [c.token.uuid, c]));
      const missing = new Map();
      const add = (token) => {
        if (!present.has(token.uuid))
          missing.set(token.uuid, {
            name: token.name,
            tokenId: token.id,
            actorId: token.actorId,
            sceneId: token.parent.id,
          });
      };
      for (const { token } of present.values()) {
        if (isChaseToken(token)) continue;
        const ride = rideOf(token);
        if (ride?.mode === "ride") add(ride.mount);
        for (const rider of riderCandidates(ride?.mode === "ride" ? ride.mount : token))
          if (!isChaseToken(rider) && rideOf(rider)?.mode === "ride") add(rider);
      }
      if (missing.size) await combat.createEmbeddedDocuments("Combatant", [...missing.values()]);
      for (const member of combat.combatants) if (member.token) present.set(member.token.uuid, member);
      const pairs = new Map();
      for (const rider of combat.combatants) {
        const ride = rideOf(rider.token);
        if (ride?.mode !== "ride" || isChaseToken(rider.token)) continue;
        if (!pairs.has(ride.mount.uuid)) pairs.set(ride.mount.uuid, []);
        pairs.get(ride.mount.uuid).push(rider);
      }
      const groups = combat.groups.filter((g) => flag(g, "mountToken"));
      for (const group of groups) {
        const mountUuid = flag(group, "mountToken");
        const riders = pairs.get(mountUuid) ?? [];
        const eligible = new Set([...riders, present.get(mountUuid)]);
        for (const member of [...group.members]) if (!eligible.has(member)) await releaseMember(member);
        if (!riders.length) {
          for (const member of [...group.members]) await releaseMember(member);
          if (combat.groups.has(group.id)) await group.delete();
        }
      }
      for (const [mountUuid, riders] of pairs) {
        const mount = present.get(mountUuid);
        if (!mount) continue;
        let group = combat.groups.find((g) => flag(g, "mountToken") === mountUuid);
        if (!group) {
          const leader = riders[0];
          [group] = await combat.createEmbeddedDocuments("CombatantGroup", [
            {
              name: leader.actor.name,
              img: leader.actor.img,
              flags: { [ID]: { mountToken: mountUuid } },
            },
          ]);
        }
        for (const member of [...riders, mount])
          if (member.group?.id !== group.id) {
            if (!flag(member, "priorRidingGroup"))
              await member.setFlag(ID, "priorRidingGroup", {
                id: member.group?.id ?? null,
              });
            await member.setGroup(group.id);
          }
        const leader = riders.find((r) => r.group?.id === group.id);
        if (leader && group.system.leader !== leader.id) await leader.setIsGroupLeader(true);
        if (leader && (group.name !== leader.actor.name || group.img !== leader.actor.img))
          await group.update({
            name: leader.actor.name,
            img: leader.actor.img,
          });
      }
    }
  } finally {
    syncing = false;
  }
}
async function releaseMember(member) {
  const previous = flag(member, "priorRidingGroup")?.id;
  await member.removeFromGroup();
  if (previous && member.parent.groups.has(previous)) await member.setGroup(previous);
  if (flag(member, "priorRidingGroup")) await member.unsetFlag(ID, "priorRidingGroup");
}
async function clearIneligibleMount(actor) {
  if (!actor || hasMountEffect(actor)) return;
  for (const scene of actor.isToken ? [actor.token?.parent] : game.scenes)
    for (const mount of actorTokens(actor, scene))
      for (const rider of riderCandidates(mount))
        if (flag(rider, "ride")?.mode === "ride")
          await execute({ command: "dismount", rider: rider.uuid }, game.user);
}
function observerRider(mount) {
  return riderCandidates(mount).find((token) => {
    if (!token.actor?.isOwner) return false;
    const ride = rideOf(token);
    return ride?.mount === mount && ride.mode === "ride";
  });
}

export function installRiderControl() {
  const Token = CONFIG.Token.objectClass;
  const canControl = Token.prototype._canControl;
  Token.prototype._canControl = function (user, event) {
    return (
      canControl.call(this, user, event) ||
      (user === game.user &&
        this.layer.active &&
        game.activeTool === "select" &&
        !game.paused &&
        !this.layer._draggedToken &&
        !canvas.regions._placementContext &&
        !canvas.controls.ruler.active &&
        !this.document.isSecret &&
        !this.document.hidden &&
        permission(this.document, user, "OBSERVER") &&
        !!observerRider(this.document))
    );
  };
}

export function installRiding() {
  installRiderOrder(rideOf, isChaseToken);
  installRidingDeletion(rideOf, riderCandidates, isChaseToken);
  const checkMountEligibility = (document) => {
    if (game.users.activeGM !== game.user) return;
    const actor = document.actor ?? document.parent?.actor ?? document.parent;
    if (actor?.documentName !== "Actor" || hasMountEffect(actor)) return;
    void guarded(() => serial(() => clearIneligibleMount(actor)));
  };
  // Transferred Mount effects can also disappear when their item is removed
  // or unequipped, without deleting an Actor-owned ActiveEffect.
  const removedMount = (doc) => doc.effects.some(isMountEffect);
  Hooks.on("preUpdateItem", (item, changes, options) => {
    if (("effects" in changes || "system" in changes) && removedMount(item))
      (options.bmvMountItems ??= []).push(item.uuid);
  });
  Hooks.on("updateItem", (item, _changes, options) => {
    if (options.bmvMountItems?.includes(item.uuid)) checkMountEligibility(item);
  });
  Hooks.on("deleteItem", (item) => {
    if (removedMount(item)) checkMountEligibility(item);
  });
  CONFIG.queries[QUERY] = (data, { user }) => {
    if (game.users.activeGM !== game.user) throw new Error("An active GM is required.");
    return data.command === "move" ? execute(data, user) : serial(() => execute(data, user));
  };
  Hooks.on("preCreateToken", (token) => {
    // Never inherit relationships when pasting, duplicating, or changing scenes.
    if (token.flags?.[ID]?.ride) token.updateSource({ [`flags.${ID}.-=ride`]: null });
    const effects = token._source.delta?.effects;
    if (Array.isArray(effects))
      token.updateSource({
        "delta.effects": effects.filter((e) => e.flags?.[ID]?.kind !== "rider"),
      });
  });
  Hooks.on("preUpdateToken", (token, changes, options) => {
    if ("actorId" in changes || "actorLink" in changes) options.bmvOldActor = token.actor?.uuid;
  });
  Hooks.on("updateToken", (token, changes, options, userId) => {
    if (game.users.activeGM !== game.user) return;
    if (
      !options.bmvOldActor &&
      (options.bmvMovement ||
        !moved(changes) ||
        (!flag(token, "ride") && !riderCandidates(token).length))
    )
      return;
    void guarded(() =>
      serial(async () => {
        if (options.bmvOldActor) {
          const actor = fromUuidSync(options.bmvOldActor);
          const effects = riderEffects(actor, token);
          if (effects.length)
            await actor.deleteEmbeddedDocuments(
              "ActiveEffect",
              effects.map((e) => e.id)
            );
          await clearLink(token);
          for (const rider of riderCandidates(token))
            await execute({ command: "dismount", rider: rider.uuid }, game.user);
        } else await followMovement(token, changes, userId);
      })
    );
  });
  Hooks.on("deleteActiveEffect", (effect) => {
    const binding = flag(effect, "binding");
    if (isMountEffect(effect)) checkMountEligibility(effect);
    if (flag(effect, "kind") !== "rider" || !binding || game.users.activeGM !== game.user) return;
    const token = fromUuidSync(binding.rider);
    if (token && flag(token, "ride")?.key === binding.key)
      void guarded(() =>
        serial(() => {
          if (flag(token, "ride")?.key === binding.key && !rideOf(token)) return clearLink(token);
        })
      );
  });
  Hooks.on("preUpdateActiveEffect", (effect, changes, options) => {
    if (isMountEffect(effect) && (changes.disabled === true || changes.transfer === false || changes.flags))
      (options.bmvMountEffects ??= []).push(effect.uuid);
  });
  Hooks.on("updateActiveEffect", (effect, changes, options) => {
    if (options.bmvMountEffects?.includes(effect.uuid)) checkMountEligibility(effect);
    if (
      changes.disabled === true &&
      flag(effect, "kind") === "rider" &&
      game.users.activeGM === game.user
    ) {
      const binding = flag(effect, "binding");
      const token = binding && fromUuidSync(binding.rider);
      if (token)
        void guarded(() =>
          serial(() => {
            if (flag(token, "ride")?.key === binding.key && !rideOf(token)) return clearLink(token);
          })
        );
    }
  });
  Hooks.on("deleteToken", (token) => {
    if (game.users.activeGM !== game.user || (!flag(token, "ride") && !riderCandidates(token).length))
      return;
    void guarded(() =>
      serial(async () => {
        for (const rider of riderCandidates(token)) {
          await execute({ command: "dismount", rider: rider.uuid }, game.user);
        }
        const effects = riderEffects(token.actor, token);
        if (effects.length)
          await token.actor.deleteEmbeddedDocuments(
            "ActiveEffect",
            effects.map((e) => e.id)
          );
        await syncSceneInitiative(token.parent);
      })
    );
  });
  for (const hook of ["createCombatant", "deleteCombatant"])
    Hooks.on(hook, (member) => {
      if (
        game.users.activeGM === game.user &&
        member.token &&
        (rideOf(member.token) ||
          riderCandidates(member.token).length ||
          flag(member, "priorRidingGroup"))
      )
        void guarded(() => serial(() => syncInitiative(member.parent)));
    });
  const changedChases = new Set();
  const syncChaseRiders = foundry.utils.debounce(() => {
    const scenes = [...changedChases];
    changedChases.clear();
    if (game.users.activeGM !== game.user) return;
    void guarded(() =>
      serial(async () => {
        for (const scene of scenes)
          for (const rider of chaseRiderCandidates(scene)) {
            if (rideOf(rider)) continue;
            const inferred = chaseMount(rider);
            if (inferred && hasMountEffect(inferred.mount.actor))
              await execute(
                { command: "mount", rider: rider.uuid, mount: inferred.mount.uuid },
                game.user
              );
          }
      })
    );
  }, 100);
  function queueChase(scene) {
    if (game.users.activeGM === game.user && scene?.flags?.["swade-better-subsystems"]?.chase) {
      changedChases.add(scene);
      syncChaseRiders();
    }
  }
  Hooks.on("createToken", (token) => {
    if (isChaseToken(token)) queueChase(token.parent);
  });
  Hooks.on("updateScene", (scene, changes) => {
    if (changes.flags?.["swade-better-subsystems"]?.chase) queueChase(scene);
  });
  Hooks.on("canvasReady", () => queueChase(canvas.scene));
  queueChase(canvas.scene);
  const Scene = CONFIG.Scene.documentClass;
  const movementApi = {
    rideOf, observerRider, isChaseToken, requestRide,
    canObserve: (mount) => permission(mount, game.user, "OBSERVER"),
  };
  const updateEmbedded = Scene.prototype.updateEmbeddedDocuments;
  Scene.prototype.updateEmbeddedDocuments = async function (type, updates, options = {}) {
    if (type !== "Token") return updateEmbedded.call(this, type, updates, options);
    if (options.method === "dragging" && !options._returnMovementPromise &&
      updates.some(({ _id }) => {
        const token = this.tokens.get(_id);
        return token && (flag(token, "ride") || (!token.isOwner && observerRider(token)));
      })) {
      const move = dragMovement(this, updates, options, {
        ...movementApi,
        updateTokens: (local, opts) => updateEmbedded.call(this, type, local, opts),
      });
      if (move) return move;
    }
    const local = [],
      delegated = [];
    for (const data of updates) {
      const mount = this.tokens.get(data._id),
        rider = !mount?.isOwner && observerRider(mount);
      if (
        !rider ||
        !Object.keys(data).every((key) => ["_id", "x", "y", "elevation", "level"].includes(key))
      ) {
        local.push(data);
        continue;
      }
      const destination = options.movement?.[mount.id]?.waypoints?.at(-1) ?? data;
      await requestRide({
        command: "move",
        rider: rider.uuid,
        key: rideOf(rider).key,
        path: options.movement?.[mount.id]?.waypoints?.slice(0, -1).map(({ x, y }) => ({ x, y })),
        destination: {
          x: destination.x ?? mount._source.x,
          y: destination.y ?? mount._source.y,
          elevation: destination.elevation,
          level: destination.level,
        },
      });
      delegated.push(mount);
    }
    const result = local.length ? await updateEmbedded.call(this, type, local, options) : [];
    return [...result, ...delegated];
  };
  const moveTokens = Scene.prototype.moveTokens;
  Scene.prototype.moveTokens = async function (instructions, options) {
    return mountMovement(this, instructions, options, {
      ...movementApi,
      moveTokens: (updates) => moveTokens.call(this, updates, options),
    });
  };
  const update = CONFIG.Token.documentClass.prototype.update;
  CONFIG.Token.documentClass.prototype.update = function (data, options) {
    const rider = !this.isOwner && observerRider(this);
    if (
      rider &&
      Object.keys(data).every((key) => ["x", "y", "elevation", "level", "_id"].includes(key))
    ) {
      return requestRide({
        command: "move",
        rider: rider.uuid,
        key: rideOf(rider).key,
        destination: {
          x: data.x ?? this._source.x,
          y: data.y ?? this._source.y,
          elevation: data.elevation,
          level: data.level,
        },
      }).then(() => this);
    }
    return update.call(this, data, options);
  };
  void guarded(() => serial(syncInitiative));
}
