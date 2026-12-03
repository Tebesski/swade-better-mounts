import { ask, escape, flag, isCreature, warn } from "./common.mjs";

const SUBSYSTEMS = "swade-better-subsystems";
let chase, actors;

export async function connectChases() {
  if (!game.modules.get(SUBSYSTEMS)?.active) return;
  try {
    const base = `../../${SUBSYSTEMS}/scripts/`;
    [chase, actors] = await Promise.all([import(base + "foundry.mjs"), import(base + "actors.mjs")]);
  } catch (error) {
    console.warn("Better Mounts could not load the optional Chase integration.", error);
  }
}

export const chaseEnabled = () => Boolean(chase?.dispatch && actors?.sceneToken);
export const isChaseToken = (token) => chaseEnabled() && !!actors.tokenInfo(token);

const cache = new WeakMap();
function chaseState(scene) {
  const raw = scene?.flags?.[SUBSYSTEMS]?.chase;
  if (!chaseEnabled() || !raw) return null;
  const prior = cache.get(scene);
  if (typeof raw === "string" && prior?.raw === raw) return prior.state;
  const state = chase.getChase(scene);
  if (typeof raw === "string") cache.set(scene, { raw, state });
  return state;
}

export function chaseRiderCandidates(scene) {
  if (!chaseState(scene)) return [];
  return scene.tokens.filter((token) => !!actors.tokenInfo(token));
}

export function chaseGroup(token) {
  if (!token || !isChaseToken(token)) return null;
  const state = chaseState(token.parent);
  const group = state?.groups.find(
    (g) => g.id === actors.tokenInfo(token).group && g.status === "chasing"
  );
  return group && state.phase !== "ended" ? { group, state, scene: token.parent } : null;
}

export function chaseMount(rider) {
  const context = chaseGroup(rider);
  if (!context) return null;
  const { scene, group, state } = context;
  if (
    ![game.settings.get("swade-better-mounts", "ridingSkill")?.toLowerCase(), "riding"].includes(
      chase.skillFor(state, group)?.toLowerCase()
    )
  )
    return null;
  const mount = actors.sceneToken(scene, group);
  const operator = actors.operatorFor(group, scene);
  if (
    !mount ||
    !isCreature(mount.actor) ||
    mount === rider ||
    !operator ||
    actors.tokenInfo(rider)?.role !== operator.uuid
  )
    return null;
  if (flag(rider, "dismountedGroup") === group.id) return null;
  return { mount, key: group.id, running: false };
}

export async function addToChase(primary, token, rider) {
  if (!game.user.isGM || !rider || !chaseEnabled()) return;
  const scenes = game.scenes.filter((scene) => {
    const state = chase.getChase(scene);
    return state?.cards?.length && state.phase !== "ended";
  });
  if (!scenes.length) return warn("Create a Chase in Better Subsystems first.");
  const options = scenes
    .map((scene) => `<option value="${escape(scene.id)}">${escape(scene.name)}</option>`)
    .join("");
  const id = await ask(
    "Add to Chase",
    `<div class="form-group"><label>Chase</label><select name="scene">${options}</select></div><p>Place ${escape(token?.name ?? primary.name)} on the first Chase Card${rider ? " with " + escape(rider.name) + " as rider" : ""}.</p>`,
    "Add participant",
    (form) => form.elements.scene.value
  );
  if (!id) return;
  const scene = game.scenes.get(id);
  const state = chase.getChase(scene);
  if (!state || state.phase === "ended") return warn("This Chase has ended.");
  const source = token && !token.actorLink ? token : primary;
  if (
    state.groups.some(
      (g) => g.actor === source.uuid || actors.participantActor(g, scene)?.uuid === primary.uuid
    )
  ) {
    return warn("This participant is already on the Chase board.");
  }
  await chase.dispatch(scene, state, "addGroup", {
    ...chase.actorDefaults(primary),
    name: token?.name ?? primary.name,
    actor: source.uuid,
    operator: rider.uuid,
    skill: "Riding",
    card: state.cards[0].id,
  });
}

export function boardParticipant(app, root) {
  if (!chaseEnabled()) return null;
  const tools = root.querySelector(".sbs-participant-tools");
  const id = tools?.querySelector("[data-id]")?.dataset.id;
  const group = chaseState(app.scene)?.groups.find((g) => g.id === id && g.status === "chasing");
  if (!group) return null;
  return {
    tools,
    primary: actors.sceneToken(app.scene, group),
    rider: actors.sceneToken(app.scene, group, group.operator),
  };
}
