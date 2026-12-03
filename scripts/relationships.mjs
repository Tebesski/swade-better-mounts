import { ID, flag } from "./common.mjs";

const scenes = new WeakMap();
const empty = Object.freeze([]);

export function changesRide(changes) {
  const scope = changes.flags?.[ID];
  return (
    Object.hasOwn(changes.flags ?? {}, "-=" + ID) ||
    (scope && (Object.hasOwn(scope, "ride") || Object.hasOwn(scope, "-=ride"))) ||
    Object.hasOwn(changes, `flags.${ID}.ride`) ||
    Object.hasOwn(changes, `flags.${ID}.-=ride`) ||
    "actorId" in changes ||
    "actorLink" in changes
  );
}

function append(map, key, value) {
  if (!key) return;
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function index(scene) {
  if (!scene) return;
  let data = scenes.get(scene);
  if (data) return data;
  data = { byActor: new Map(), byMount: new Map(), bound: [] };
  for (const token of scene.tokens) {
    const binding = flag(token, "ride");
    if (token.actorLink && token.actorId) append(data.byActor, "Actor." + token.actorId, token);
    if (!binding || binding.rider !== token.uuid || binding.scene !== scene.id) continue;
    data.bound.push(token);
    append(data.byMount, binding.mountUuid, token);
  }
  scenes.set(scene, data);
  return data;
}

export const boundRiders = (scene) => index(scene)?.bound ?? empty;
export const riderCandidates = (mount) => index(mount?.parent)?.byMount.get(mount?.uuid) ?? empty;
export function actorTokens(actor, scene) {
  if (!actor || !scene) return empty;
  if (actor.isToken) {
    const token = actor.token;
    return token?.parent === scene && scene.tokens.has(token.id) ? [token] : empty;
  }
  return index(scene)?.byActor.get(actor.uuid) ?? empty;
}

export function installRelationshipIndex() {
  const invalidate = (token) => scenes.delete(token.parent);
  Hooks.on("createToken", invalidate);
  Hooks.on("deleteToken", invalidate);
  Hooks.on("updateToken", (token, changes) => {
    if (changesRide(changes)) invalidate(token);
  });
  Hooks.on("canvasReady", () => {
    if (canvas.scene) scenes.delete(canvas.scene);
  });
}
