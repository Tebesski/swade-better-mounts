import { ID, findSkill, warn, ask, escape, guarded } from "./common.mjs";
import { mountAction, sourceToken, rideOf, requestRide } from "./riding.mjs";
import { showFallDamage } from "./falling.mjs";
import { effectData, EFFECTS } from "./content.mjs";
const COMBAT = "swade-better-combat";
const CALLED_SHOTS = "swade-better-called-shots";
const QUERY = ID + ".giant";
const kind = (item) =>
  item?.getFlag(ID, "action") ??
  item?.flags?.["swade-hud"]?.actionKind ??
  item?.flags?.["swade-better-setting"]?.actionKind ??
  item?.system?.swid;
export function handlesAction(item) {
  return ["mount", "setting-weapons", "climb-giant-foe"].includes(kind(item));
}
export async function useMountAction(actor, item) {
  if (!actor?.isOwner) return;
  const action = kind(item);
  if (action === "mount") return mountAction(actor);
  if (action === "setting-weapons") {
    const source = sourceToken(actor),
      target = [...game.user.targets][0]?.document;
    if (!source || !target?.actor || source === target) return warn("Target the charging foe.");
    const weapons = actor.itemTypes.weapon.filter(
      (w) => w.isReadied && Number(w.system.reach) >= 1,
    );
    if (!weapons.length) return warn("Ready a weapon with Reach 1 or greater.");
    const combatant = source.combatant;
    if (!combatant?.roundHeld) {
      const ready = await ask(
        "Setting Weapons",
        "<p>This action requires being on Hold. Confirm the defender is on Hold and the target is charging.</p>",
        "Continue",
      );
      if (!ready) return;
    }
    const reach = Math.max(...weapons.map((w) => Number(w.system.reach) || 0));
    return opposed(source, target, "setting-weapons", reach);
  }
  if (action === "climb-giant-foe") {
    const source = sourceToken(actor),
      target = [...game.user.targets][0]?.document;
    if (!source || !target?.actor || source === target || source.actor === target.actor)
      return warn("Target a giant foe on the same scene.");
    if (rideOf(source))
      return warn("Remove Rider before climbing another foe.");
    const scale = (a) => Number(a.system.stats?.scale ?? a.system.scale ?? 0);
    if (scale(target.actor) - scale(actor) < 4)
      return warn("The foe must be at least two Scales larger.");
    return opposed(source, target, "climb", 0);
  }
}
async function opposed(source, target, mode, reach) {
  const actor = source.actor;
  const freeRunner =
    mode === "climb" && actor.getSingleItemBySwid("free-runner", "edge");
  const foeReach = Math.max(
    0,
    ...target.actor.itemTypes.weapon
      .filter((w) => w.isReadied)
      .map((w) => Number(w.system.reach) || 0),
  );
  const mods = freeRunner ? [{ label: freeRunner.name, value: "+2" }] : [];
  if (mode === "setting-weapons" && reach > foeReach)
    mods.push({ label: "Greater Reach", value: "+2" });
  const action = { mode, rider: source.uuid, target: target.uuid, reach };
  const roll = await actor.rollSkill(findSkill(actor, "athletics")?.id, {
    title: mode === "climb" ? "Climb Giant Foe" : "Setting Weapons",
    flavour: mode === "climb" ? "Climb Giant Foe" : "Setting Weapons",
    effectFlags: ["mount"],
    additionalMods: mods,
    bmvOpposed: action,
    bmvSource: source.uuid,
  });
  if (!roll) return;
  const data = { ...action, message: roll.messageId };
  if (game.user.isGM) return resolveOpposed(data, game.user);
  if (!game.users.activeGM)
    return warn("A GM must be connected to resolve the opposed roll.");
  return game.users.activeGM.query(QUERY, data, { timeout: 300000 });
}
async function resolveOpposed(data, user) {
  const rider = fromUuidSync(data.rider),
    target = fromUuidSync(data.target),
    message = game.messages.get(data.message);
  const action = message?.getFlag(ID, "opposed");
  if (
    !rider?.actor.testUserPermission(user, "OWNER") ||
    !target?.actor ||
    target.parent !== rider.parent ||
    message?.author.id !== user.id ||
    message.speaker.actor !== rider.actor.id ||
    message.speaker.token !== rider.id ||
    !["climb", "setting-weapons"].includes(data.mode) ||
    action?.mode !== data.mode || action.rider !== data.rider ||
    action.target !== data.target || action.reach !== data.reach
  )
    throw new Error("The opposed action is unavailable.");
  const attack = message.significantRoll;
  if (
    data.mode === "climb" &&
    Number(target.actor.system.stats?.scale ?? target.actor.system.scale ?? 0) -
      Number(rider.actor.system.stats?.scale ?? 0) <
      4
  )
    throw new Error("The foe is no longer two Scales larger.");
  if (!attack) return;
  const fall = async (critical) => {
    if (!rider.actor.statuses.has("prone"))
      await rider.actor.toggleActiveEffect("prone", { active: true });
    void guarded(() => showFallDamage(rider, { mode: "climb", critical, checkId: message.id }));
  };
  if (data.mode === "climb" && (attack.isCritfail || attack.total < 4)) {
    return fall(attack.isCritfail);
  }
  const targetReach = Math.max(
    0,
    ...target.actor.itemTypes.weapon
      .filter((w) => w.isReadied)
      .map((w) => Number(w.system.reach) || 0),
  );
  const defense = await target.actor.rollSkill(
    findSkill(target.actor, "athletics")?.id,
    {
      title: data.mode === "climb" ? "Resist climber" : "Interrupt charge",
      flavour: "Opposed Athletics",
      effectFlags: ["mount"],
      bmvSource: target.uuid,
      additionalMods:
        data.mode === "setting-weapons" && targetReach > data.reach
          ? [{ label: "Greater Reach", value: "+2" }]
          : [],
    },
  );
  if (!defense) return;
  if (data.mode === "climb") {
    if (!defense.isCritfail && attack.total <= defense.total) {
      return fall(false);
    }
    const spot = await ask(
      "Climber position",
      "<label><input name='spot' type='checkbox'> Suitable position to ignore up to 2 points of melee Called Shot penalties</label>",
      "Attach",
      (form) => ({ spot: form.spot.checked }),
    );
    if (!spot) return;
    await requestRide({
      command: "mount",
      mode: "climb",
      rider: rider.uuid,
      mount: target.uuid,
      climbSpot: spot.spot,
    });
  } else {
    const attackTotal = attack.total,
      defenseTotal = defense.total;
    const winner =
      !attack.isCritfail &&
      attackTotal >= 4 &&
      (defense.isCritfail || attackTotal > defenseTotal)
        ? rider
        : target;
    const effect = effectData("Set Weapon");
    effect.duration = { value: 1, units: "rounds", expiry: "turnEnd" };
    effect.start = CONFIG.ActiveEffect.documentClass.getEffectStart();
    effect.flags[ID] = {
      kind: "set-weapon",
      source: winner.uuid,
      target: winner === rider ? target.uuid : rider.uuid,
    };
    await winner.actor.createEmbeddedDocuments("ActiveEffect", [effect]);
    await ChatMessage.create({
      content: `<p>${escape(winner.name)} attacks first and adds +4 damage on a hit.</p>`,
      speaker: ChatMessage.getSpeaker({ token: winner }),
    });
  }
}
export function installActions() {
  CONFIG.queries[QUERY] = (data, { user }) => {
    if (game.users.activeGM !== game.user)
      throw new Error("An active GM is required.");
    return resolveOpposed(data, user);
  };
  const helper = game.swade.itemChatCardHelper,
    original = helper.handleAction;
  helper.handleAction = function (item, actor, action, ...args) {
    if (action === "formula" && handlesAction(item))
      return useMountAction(actor, item);
    return original.call(this, item, actor, action, ...args);
  };
  CONFIG.SWADE.rollModifiers.damage.modifiers.bmvCharge = {
    label: "Charge",
    value: 4,
  };
  Hooks.on("swadeRollDamage", (actor, item, _roll, mods, options) => {
    if (!item?.system.isMelee) return;
    const ready = actor?.effects.filter((effect) => effect.active && effect.flags?.[ID]?.kind === "set-weapon");
    if (!ready?.length) return;
    const source = sourceToken(actor, options);
    const targets = options?.betterCombatTargets?.map((target) => target.uuid) ??
      [...game.user.targets].map((target) => target.document.uuid);
    const effect = ready.find(
      (e) =>
        (!e.getFlag(ID, "source") || e.getFlag(ID, "source") === source?.uuid) &&
        targets.includes(e.getFlag(ID, "target")),
    );
    if (effect && !mods.some((m) => /charge|setting weapons/i.test(m.label)))
      mods.push({ label: "Setting Weapons", value: 4 });
  });
  const prepare = game.swade.RollDialog.prototype._prepareContext;
  const adjusted = new WeakMap();
  game.swade.RollDialog.prototype._prepareContext = async function (...args) {
    let context = await prepare.apply(this, args);
    const source = sourceToken(this.ctx.actor),
      ride = rideOf(source);
    if (
      !this.isTraitRoll ||
      ride?.mode !== "climb" ||
      !source.getFlag(ID, "climbSpot") ||
      !this.ctx.item?.system.isMelee
    )
      return context;
    let allowance =
        2 -
        this.ctx.mods.reduce(
          (sum, mod) => sum + (mod.ignore ? 0 : (adjusted.get(mod) ?? 0)),
          0,
        ),
      changed = false;
    for (const mod of this.ctx.mods) {
      if (!allowance) break;
      if (adjusted.has(mod)) continue;
      if (
        /called.?shot|called/i.test(mod.label) &&
        Number(mod.value) < 0 &&
        !mod.ignore
      ) {
        const reduction = Math.min(allowance, -Number(mod.value));
        mod.value = String(Number(mod.value) + reduction);
        allowance -= reduction;
        adjusted.set(mod, reduction);
        changed = true;
      }
    }
    if (changed) context = await prepare.apply(this, args);
    return context;
  };
  Hooks.on("preCreateChatMessage", (message) => {
    const roll = message.significantRoll;
    const opposed = roll?.terms[0]?.options?.[ID]?.opposed;
    if (opposed) {
      const token = fromUuidSync(opposed.rider);
      if (token) message.updateSource({
        [`flags.${ID}.opposed`]: opposed,
        speaker: ChatMessage.getSpeaker({ token }),
      });
      return;
    }
    const context = message.getFlag(EFFECTS, "context") ?? roll?.options?.[EFFECTS];
    const attack = message.flags?.[COMBAT]?.attack;
    const shot = message.flags?.[CALLED_SHOTS]?.shot;
    const itemUuid = attack?.itemUuid ?? context?.itemUuid;
    const item = itemUuid && fromUuidSync(itemUuid);
    if (
      !item?.system.isRanged ||
      (attack?.kind && attack.kind !== "ranged") ||
      attack?.suppression || attack?.reactionOnly ||
      (!attack?.kind && item.system.isMelee && context?.skill?.id ===
        findSkill(item.actor, game.settings.get(ID, "fightingSkill"))?.id) ||
      !roll?.terms[0]?.rolls ||
      !Array.isArray(message.flags?.swade?.targets)
    )
      return;
    const pool = roll.terms[0],
      traits = pool.rolls.filter(
        (die) => die.dice[0]?.constructor.name !== "WildDie",
      );
    if (!traits.some((die) => die.dice[0]?.total === 1)) return;
    const redirects = new Map();
    const combat = game.modules.get(COMBAT)?.api;
    for (const target of message.flags.swade.targets) {
      const rider = fromUuidSync(target.uuid),
        ride = rideOf(rider);
      if (ride?.mode !== "ride") continue;
      const tn = shot?.targetNumber ?? attack?.targets?.find((entry) => entry.uuid === target.uuid)?.tn ??
        roll.targetNumber;
      const hit = combat?.attackOutcome(message, rider, 0, tn)?.hit ??
        (!roll.isCritfail && roll.total >= tn);
      if (!hit) redirects.set(target.uuid, { uuid: ride.mount.uuid, name: ride.mount.name });
    }
    if (!redirects.size) return;
    const retarget = (targets) => {
      const unique = new Map();
      for (const target of targets) {
        const moved = redirects.get(target.uuid);
        const next = moved ? { ...target, ...moved } : target;
        if (!moved || !unique.has(next.uuid)) unique.set(next.uuid, next);
      }
      return [...unique.values()];
    };
    const targets = retarget(message.flags.swade.targets);
    if (context) {
      const next = { ...context, targetUuids: targets.map((t) => t.uuid) };
      message.updateSource({ [`flags.${EFFECTS}.context`]: next });
    }
    if (attack?.targets)
      message.updateSource({ [`flags.${COMBAT}.attack`]: { ...attack, targets: retarget(attack.targets) } });
    if (shot && redirects.has(shot.tokenUuid))
      message.updateSource({ [`flags.${ID}.redirectedShot`]: true });
    message.updateSource({ "flags.swade.targets": targets });
  });
  Hooks.on("swadePreRollSkill", (_actor, _skill, roll, _mods, options) => {
    if (options.bmvOpposed && roll.terms[0])
      roll.terms[0].options[ID] = { opposed: options.bmvOpposed };
  });
}
