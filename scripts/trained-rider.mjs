import { ID, dialogStyle, findSkill, nativeButton, guarded, ask, flag, escape } from "./common.mjs";
import { rideOf, sourceToken } from "./riding.mjs";
import { setRollContext } from "../../swade-better-effects/scripts/roll-context.mjs";
import { riderCandidates } from "./relationships.mjs";
import { ridingCap } from "./rules.mjs";
export const trainedRider = (actor) =>
  actor?.itemTypes.edge?.some(
    (item) =>
      item.system.swid === "trained-rider" ||
      item.getFlag(ID, "trainedRider") ||
      item.name.toLowerCase() === "trained rider"
  );
export function ridingSkill(actor) {
  return findSkill(actor, game.settings.get(ID, "ridingSkill"));
}
export function fightingSkill(actor) {
  return findSkill(actor, game.settings.get(ID, "fightingSkill"));
}
function replaceDice(roll, sides) {
  const pool = roll.terms[0];
  if (!pool?.rolls) return;
  for (let i = 0; i < pool.rolls.length; i++) {
    const die = pool.rolls[i].terms[0];
    if (die.constructor !== foundry.dice.terms.Die) continue;
    pool.rolls[i] = Roll.fromTerms([new foundry.dice.terms.Die({ ...die.toJSON(), faces: sides })]);
    pool.terms[i] = pool.rolls[i].formula;
  }
  roll.resetFormula();
}
export function mountedAttack(actor, skill, roll, mods, options) {
  if (!skill || options.bmvStayMounted || options.bmvRidingCheck ||
    rideOf(sourceToken(actor, options))?.mode !== "ride") return;
  const fighting = fightingSkill(actor);
  const attack =
    options.item?.type === "weapon" ||
    skill === fighting ||
    skill.system.swid === "shooting" ||
    options.effectFlags?.includes("attack");
  if (!attack) return;
  const riding = ridingSkill(actor);
  const fight = fighting?.system.die ?? { sides: 4, modifier: -2 },
    ride = riding?.system.die ?? { sides: 4, modifier: -2 };
  const melee = options.item
    ? options.item.system.isMelee && (!options.item.system.isRanged || skill === fighting)
    : skill === fighting;
  const chooseFight = (trainedRider(actor) && melee) || !ridingCap(fight, ride);
  const selected = chooseFight ? fight : ride,
    chosenSkill = chooseFight ? fighting : riding;
  options.bmvAttackSkill = chosenSkill?.id;
  replaceDice(roll, selected.sides);
  const old = skill.system.swid === "unskilled-attempt" ? -2 : Number(skill.system.die.modifier ?? 0);
  const adjustment = Number(selected.modifier) - old;
  if (adjustment)
    mods.push({
      label: "Mounted attack skill",
      value: adjustment > 0 ? "+" + adjustment : String(adjustment),
    });
}
export async function soakForMount(rider, mount, wounds) {
  const ride = rideOf(rider);
  if (!trainedRider(rider?.actor) || ride?.mount !== mount || ride.mode !== "ride") return 0;
  const pool =
    game.user.isGM && rider.actor.type === "npc" && !rider.actor.bennies ? game.user : rider.actor;
  if (!pool.bennies) throw new Error("No Bennies available for the rider.");
  await pool.spendBenny();
  let best = 0;
  while (true) {
    const roll = await rider.actor.rollSkill(ridingSkill(rider.actor)?.id, {
      title: "Soak for " + mount.name,
      flavour: "Trained Rider · Soak for mount",
      effectFlags: ["mount", "soak"],
      bmvRidingCheck: true,
    });
    if (!roll) return best;
    best = Math.max(best, roll.isCritfail ? 0 : Math.max(0, roll.successes));
    if (best >= wounds || roll.isCritfail) return best;
    const decision = await foundry.applications.api.DialogV2.wait({
      ...dialogStyle(),
      window: { title: "Mount Soak" },
      rejectClose: false,
      content: `<p>${best} of ${wounds} Wounds Soaked.</p>`,
      buttons: [
        { action: "accept", label: "Accept", callback: () => false },
        {
          action: "benny",
          label: "Benny",
          disabled: !pool.bennies,
          callback: () => true,
        },
      ],
    });
    if (!decision || !pool.bennies) return best;
    await pool.spendBenny();
  }
}
export function registerSkillSettings() {
  for (const [key, name, defaultValue] of [
    ["ridingSkill", "Riding skill name or SWID", "Riding"],
    ["fightingSkill", "Fighting skill name or SWID", "Fighting"],
  ]) {
    game.settings.register(ID, key, {
      name,
      scope: "world",
      config: true,
      type: String,
      default: defaultValue,
    });
  }
}

export function installTrainedRider() {
  const suppressedBases = new WeakMap();
  const fromTerms = CONFIG.Dice.TraitRoll.fromTerms;
  CONFIG.Dice.TraitRoll.fromTerms = function (terms, ...args) {
    const length = suppressedBases.get(terms[0]);
    if (length && terms.length > length && !(terms[length] instanceof foundry.dice.terms.OperatorTerm)) {
      // SWADE parses suppressed modifiers separately and drops a leading unary +.
      terms = [
        ...terms.slice(0, length),
        new foundry.dice.terms.OperatorTerm({ operator: "+" }),
        ...terms.slice(length),
      ];
    }
    return fromTerms.call(this, terms, ...args);
  };
  Hooks.on("swadePreRollSkill", (actor, _skill, roll, _mods, options) => {
    if (options.suppressChat && (trainedRider(actor) || rideOf(sourceToken(actor, options))))
      suppressedBases.set(roll.terms[0], roll.terms.length);
  });
  Hooks.on("swadePreRollSkill", mountedAttack);
  Hooks.on("swadePreRollSkill", (actor, skill, _roll, mods, options) => {
    if (!skill || !trainedRider(actor)) return;
    const riding = ridingSkill(actor);
    if (
      (!options.item && (skill === riding || skill.system.swid === riding?.system.swid)) ||
      (!riding && options.bmvRidingCheck && skill.system.swid === "unskilled-attempt") ||
      (riding && options.bmvAttackSkill === riding.id)
    )
      mods.push({ label: "Trained Rider", value: "+2" });
    else if (
      options.effectFlags?.includes("mount") &&
      /knowledge/i.test(skill.name + " " + skill.system.swid)
    )
      mods.push({ label: "Trained Rider", value: "+2" });
  });
  Hooks.on("swadePreRollAttribute", (actor, attribute, _roll, mods, options) => {
    if (trainedRider(actor) && attribute === "smarts" && options.effectFlags?.includes("mount"))
      mods.push({ label: "Trained Rider", value: "+2" });
  });

  const soakQuery = ID + ".trainedSoak";
  CONFIG.queries[soakQuery] = async (data, { user }) => {
    const rider = fromUuidSync(data.rider),
      mount = fromUuidSync(data.mount);
    if (
      !rider?.actor?.isOwner ||
      !mount?.actor?.testUserPermission(user, "OWNER") ||
      !Number.isSafeInteger(data.wounds) ||
      data.wounds < 1
    )
      throw new Error("This mount Soak is unavailable.");
    return soakForMount(rider, mount, data.wounds);
  };
  Hooks.on("renderApplicationV2", (app, root) => {
    const mount = app.token ?? app.options?.token;
    const wounds = app.result?.wounds ?? app.object?.wounds;
    if (!mount?.actor || !wounds || root.querySelector(".bmv-trained-soak")) return;
    if (!app.sbeKey && !app.sbeMessage) return;
    const riders = riderCandidates(mount).filter((t) => {
      const ride = rideOf(t);
      return ride?.mode === "ride" && ride.mount === mount && trainedRider(t.actor);
    });
    if (!riders.length) return;
    const button = nativeButton("Trained Rider Soak", "horse", async () => {
      const choice = await ask(
        "Soak for " + mount.name,
        '<select name="rider" aria-label="Rider">' +
          riders.map((r) => '<option value="' + r.id + '">' + escape(r.name) + "</option>").join("") +
          "</select>",
        "Spend rider Benny",
        (form) => form.rider.value
      );
      const rider = mount.parent.tokens.get(choice);
      if (!rider || rideOf(rider)?.mount !== mount) return;
      let soaked;
      if (rider.actor.isOwner) soaked = await soakForMount(rider, mount, wounds);
      else {
        const owner = game.users.find(
          (u) => u.active && !u.isGM && rider.actor.testUserPermission(u, "OWNER")
        );
        if (!owner) throw new Error("The rider's owner must be connected.");
        soaked = await owner.query(
          soakQuery,
          {
            rider: rider.uuid,
            mount: mount.uuid,
            wounds,
          },
          { timeout: 300000 }
        );
      }
      if (!Number.isInteger(soaked) || soaked < 0) return;
      if (app.result) {
        app.attemptedSoak = true;
        app.bestSoak = Math.max(app.bestSoak, soaked);
      } else {
        const prior = app.object.bestSoakAttempt ?? 0;
        app.object.wounds += prior;
        app.object.bestSoakAttempt = Math.max(prior, soaked);
        app.object.wounds = Math.max(0, app.object.wounds - app.object.bestSoakAttempt);
      }
      await app.render();
    });
    button.classList.add("bmv-trained-soak");
    (root.querySelector("footer") ?? root.querySelector(".window-content")).append(button);
  });
  Hooks.on("renderApplicationV2", (app, root) => {
    if (!app.isTraitRoll || !trainedRider(app.ctx?.actor) || root.querySelector(".bmt-knowledge"))
      return;
    const skill = app.ctx.roll.options?.["swade-better-effects"]?.skill;
    const context = app.ctx.roll.options?.["swade-better-effects"];
    if (!/knowledge/i.test(skill?.name ?? app.ctx.title ?? "") && context?.attribute !== "smarts")
      return;
    if (app.ctx.mods.some((m) => m.label === "Trained Rider" && !m.bmvKnowledge)) return;
    const label = document.createElement("label"),
      input = document.createElement("input");
    label.className = "bmt-knowledge";
    input.type = "checkbox";
    input.checked = app.ctx.mods.some((m) => m.bmvKnowledge && !m.ignore);
    label.append(input, "Mount-related Knowledge (+2)");
    input.addEventListener("change", () => {
      const current = app.ctx.mods.find((m) => m.bmvKnowledge);
      if (current) current.ignore = !input.checked;
      else
        app.ctx.mods.push({
          label: "Trained Rider",
          value: "+2",
          bmvKnowledge: true,
        });
      if (context) {
        const flags = new Set(context.roll);
        if (input.checked) flags.add("mount");
        else flags.delete("mount");
        setRollContext(app.ctx.roll, { ...context, roll: [...flags] });
      }
      void app.render();
    });
    root.querySelector(".presets")?.before(label);
  });
}
