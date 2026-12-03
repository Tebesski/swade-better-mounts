import { ID, isCreature } from "./common.mjs";
import { rideOf, sourceToken } from "./riding.mjs";
import { actorTokens, boundRiders, changesRide } from "./relationships.mjs";
import { ridingSkill, fightingSkill } from "./trained-rider.mjs";
import { mountedMeleePenalty, weaponReach } from "./rules.mjs";

export function registerOptionalSettings() {
  game.settings.register(ID, "betterSaddle", {
    name: "Better Staying in a Saddle",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    hint: "Check only when the mount is Shaken or Wounded, or the rider takes an actual Wound. Rider Shaken and Stunned do not trigger a check.",
  });
  game.settings.register(ID, "unstableMount", {
    name: "Unstable Mount",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    hint: "Apply Unstable Platform (−2) to non-Riding rolls only while the mount is Running or in Difficult Terrain.",
  });
  game.settings.register(ID, "mountedMeleePenalty", {
    name: "Apply mount Scale penalty to melee attacks against riders",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    hint: "Apply the mount's Scale advantage over the attacker as a melee penalty against its rider. Each point of weapon Reach offsets 2 points of the penalty.",
  });
  game.settings.register(ID, "ridingParry", {
    name: "Use Riding as a Parry Bonus",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    hint: "While riding, derive Parry from the higher configured Riding or Fighting skill.",
  });
}

export function mountedMeleeModifier(source, target, item, ranged, melee) {
  if (!melee || ranged || !item?.system || !game.settings.get(ID, "mountedMeleePenalty")) return;
  const ride = rideOf(target);
  if (ride?.mode !== "ride") return;
  const effects = game.modules.get("swade-better-effects")?.api;
  const reach = weaponReach(item.system, effects?.getFlags?.(item));
  const attacker = source?.actor ?? item.actor;
  const sourceScale = Number(attacker?.system.stats?.scale ?? attacker?.system.scale ?? 0);
  const mount = ride.mount.actor;
  const mountScale = Number(mount.system.stats?.scale ?? mount.system.scale ?? 0);
  const penalty = mountedMeleePenalty(sourceScale, mountScale, reach);
  if (penalty) return { label: "Mounted rider height", value: String(-penalty) };
}

export function installOptionalRules() {
  const prepared = new Set();
  const refresh = (actors) => {
    const changed = new Set(actors.filter(isCreature));
    // Reset from source before preparation so derived changes are applied once.
    for (const actor of changed) {
      if (actor.isToken === false) prepared.add(actor);
      actor.reset();
    }
    for (const app of foundry.applications.instances.values())
      if (app.rendered && changed.has(app.document)) void app.render();
  };
  for (const type of ["character", "npc"]) {
    const prototype = CONFIG.Actor.dataModels[type].prototype;
    const original = prototype.getParryBaseSkill;
    prototype.getParryBaseSkill = function (...args) {
      if (!game.settings.get(ID, "ridingParry") || rideOf(sourceToken(this.parent))?.mode !== "ride")
        return original.apply(this, args);
      const riding = ridingSkill(this.parent),
        fighting = fightingSkill(this.parent);
      const score = (skill) =>
        Number(skill?.system.die.sides ?? 0) + Number(skill?.system.die.modifier ?? 0) * 2;
      return score(riding) > score(fighting) ? riding : fighting;
    };
  }
  Hooks.on("swadeCalculateDefaultAttackMods", (source, target, _skill, item, ranged, melee, mods) => {
    const modifier = mountedMeleeModifier(source, target, item, ranged, melee);
    if (modifier) mods.push(modifier);
  });
  Hooks.on("updateSetting", (setting) => {
    if ([ID + ".ridingParry", ID + ".ridingSkill", ID + ".fightingSkill"].includes(setting.key)) {
      refresh([...prepared, ...boundRiders(canvas.scene).map((token) => token.actor)]);
      if (!game.settings.get(ID, "ridingParry")) prepared.clear();
    }
  });
  const refreshToken = (token) => {
    const doc = token.document ?? token;
    if (game.settings.get(ID, "ridingParry") && doc.parent === canvas.scene) refresh([doc.actor]);
  };
  Hooks.on("updateToken", (token, changes) => {
    if (changesRide(changes)) refreshToken(token);
  });
  Hooks.on("controlToken", (token) => {
    if (game.settings.get(ID, "ridingParry") &&
      actorTokens(token.actor, canvas.scene).some((candidate) => rideOf(candidate)))
      refreshToken(token);
  });
  Hooks.on("canvasReady", () => {
    if (!game.settings.get(ID, "ridingParry")) return;
    const previous = [...prepared];
    const current = boundRiders(canvas.scene).map((token) => token.actor);
    refresh([...previous, ...current]);
    for (const actor of previous) if (!current.includes(actor)) prepared.delete(actor);
  });
  if (game.settings.get(ID, "ridingParry")) refresh(boundRiders(canvas.scene).map((token) => token.actor));
}
