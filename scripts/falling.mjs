import { ID, ask, dialogStyle, escape, findSkill, guarded, report } from "./common.mjs";
import { rideOf, resolveFall } from "./riding.mjs";
import { EFFECTS, isRunning } from "./content.mjs";
import { actorTokens, riderCandidates } from "./relationships.mjs";
const QUERY = ID + ".fall";
const prompts = new Map();
const damagePrompts = new Map();
const resolving = new Set();
const primary = (actor, scene) =>
  game.users
    .filter((u) => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"))
    .sort(
      (a, b) =>
        Number(b.viewedScene === scene.id) - Number(a.viewedScene === scene.id) ||
        Number(b.character?.id === actor.id) - Number(a.character?.id === actor.id) ||
        a.id.localeCompare(b.id)
    )[0] ?? game.users.activeGM;

function bennyPool(actor) {
  return game.user.isGM && actor.type === "npc" && !actor.bennies ? game.user : actor;
}
export async function stayMounted(rider, checkId = foundry.utils.randomID()) {
  if (!rider?.actor?.isOwner || !rideOf(rider)) return;
  if (prompts.has(rider.uuid)) return prompts.get(rider.uuid);
  const operation = check(rider, checkId).finally(() => prompts.delete(rider.uuid));
  prompts.set(rider.uuid, operation);
  return operation;
}
async function check(rider, checkId) {
  const ride = rideOf(rider),
    actor = rider.actor;
  const skills = [...actor.itemTypes.skill].sort((a, b) => a.name.localeCompare(b.name));
  const configured = game.settings.get(ID, "stayMountedSkill");
  const selected =
    skills.find((s) =>
      [s.name, s.system.swid].some((v) => v?.toLowerCase() === configured.toLowerCase())
    ) ?? findSkill(actor, game.settings.get(ID, "ridingSkill"));
  const choice = await ask(
    "Stay mounted · " + rider.name,
    `<p>Roll against TN 4 to keep your seat. On a failure you fall and land Prone.</p><label class="form-group"><span>Skill</span><select name="skill"><option value="">Unskilled</option>${skills.map((s) => `<option value="${s.id}" ${s === selected ? "selected" : ""}>${escape(s.name)}</option>`).join("")}</select></label>`,
    "Roll",
    (form) => ({ skill: form.skill.value || null })
  );
  if (choice === null || choice === undefined || rideOf(rider)?.key !== ride.key) return;
  const skill = choice.skill;
  let previous;
  while (rideOf(rider)?.key === ride.key) {
    const roll = await actor.rollSkill(skill, {
      title: "Stay mounted",
      flavour: "Stay mounted",
      effectFlags: ["mount"],
      bmvStayMounted: { rider: rider.uuid, key: ride.key, checkId },
      bmvRidingCheck: !skill || skill === findSkill(actor, game.settings.get(ID, "ridingSkill"))?.id,
      ...(previous ? { bmvReroll: true } : {}),
    });
    if (!roll) return;
    const message = game.messages.get(roll.messageId);
    if (message && message.getFlag(ID, "stayMounted")?.checkId !== checkId)
      await message.setFlag(ID, "stayMounted", { rider: rider.uuid, key: ride.key, checkId });
    if (rideOf(rider)?.key !== ride.key) return roll;
    if (roll.successes > 0 && !roll.isCritfail) return roll;
    const critical = !!roll.isCritfail;
    const failure = () => foundry.applications.api.DialogV2.wait({
      ...dialogStyle(),
      window: { title: "Stay mounted · " + rider.name },
      rejectClose: false,
      content: `<p><strong>${critical ? "Critical failure" : "Failure"} · ${Number(roll.total)} against TN 4</strong></p><p>${critical ? "You lose your seat. A critical failure cannot be rerolled." : "Reroll for free if an ability allows it, spend a Benny, or accept the fall."} Accepting removes Rider, applies Prone, and lets the GM resolve fall damage.</p>`,
      buttons: [
        ...(critical
          ? []
          : [
              { action: "free", label: "Free", callback: () => "free" },
              {
                action: "benny",
                label: "Benny",
                disabled: !(bennyPool(actor)?.bennies > 0),
                callback: () => "benny",
              },
            ]),
        { action: "accept", label: "Accept failure", callback: () => "accept" },
      ],
    });
    let decision = await failure();
    while (decision === "benny" && !(bennyPool(actor)?.bennies > 0) &&
      rideOf(rider)?.key === ride.key) {
      ui.notifications.warn("No Bennies remain for this reroll.");
      decision = await failure();
    }
    if (!decision || rideOf(rider)?.key !== ride.key) return;
    if (decision === "accept") {
      if (!game.user.isGM && !game.users.activeGM) {
        ui.notifications.warn("An active GM is needed to resolve the fall.");
        return;
      }
      if (game.user.isGM)
        await accepted(
          {
            rider: rider.uuid,
            key: ride.key,
            checkId,
            critical,
            message: message?.id,
          },
          game.user
        );
      else
        await game.users.activeGM?.query(QUERY, {
          command: "accepted",
          rider: rider.uuid,
          key: ride.key,
          checkId,
          critical,
          message: message?.id,
        });
      return roll;
    }
    if (decision === "benny") {
      const pool = bennyPool(actor);
      await pool.spendBenny();
    }
    previous = roll;
  }
}
async function accepted(data, user) {
  const rider = fromUuidSync(data.rider),
    ride = rideOf(rider);
  const msg = game.messages.get(data.message);
  const check = msg?.getFlag(ID, "stayMounted");
  if (
    !rider?.actor?.testUserPermission(user, "OWNER") ||
    !ride ||
    ride.key !== data.key ||
    check?.checkId !== data.checkId ||
    check?.rider !== rider.uuid ||
    check?.key !== ride.key ||
    msg?.author?.id !== user.id ||
    !(msg.significantRoll?.isCritfail || msg.significantRoll?.successes < 1)
  )
    throw new Error("The failed Riding check is unavailable.");
  if (resolving.has(rider.uuid)) return;
  resolving.add(rider.uuid);
  const running = isRunning(ride.mount);
  try {
    if (!(await resolveFall(rider, ride.key))) return;
  } finally {
    resolving.delete(rider.uuid);
  }
  void guarded(() =>
    showFallDamage(rider, {
      critical: msg.significantRoll.isCritfail,
      running,
      mode: ride.mode,
      checkId: data.checkId,
    })
  );
}
export function showFallDamage(rider, {
  critical = false, running = false, mode = "ride", checkId = foundry.utils.randomID(),
} = {}) {
  if (!game.user.isGM) return;
  const dialogs = damagePrompts.get(rider.uuid) ?? new Map();
  if (dialogs.has(checkId)) {
    dialogs.get(checkId).bringToFront();
    return;
  }
  const preset = mode === "climb" ? "custom" : running ? (critical ? "2d6x" : "2d4x") : "";
  const content = `<p>The rider has fallen Prone. Choose damage for the fall, or request a Trait roll from the rider before resolving it.</p><label class="form-group"><span>Fall damage</span><select name="fall">
    ${[
      ["", "No damage"],
      ["2d4x", "Running: 2d4"],
      ["2d6x", "Running (Crit. Fail): 2d6"],
      ["custom", "Custom"],
    ]
      .map(
        ([value, name]) =>
          `<option value="${value}" ${value === preset ? "selected" : ""}>${name}</option>`
      )
      .join("")}</select></label>
    <label class="form-group" data-custom hidden><span>Formula</span><input name="formula" placeholder="1d6x+2"></label>`;
  const app = new foundry.applications.api.DialogV2({
    ...dialogStyle(),
    window: { title: "Fall · " + rider.name },
    content,
    form: { closeOnSubmit: false },
    buttons: [
      {
        action: "damage",
        label: "Roll damage",
        close: false,
        callback: async (_event, button) => {
          const form = button.form,
            formula = form.fall.value === "custom" ? form.formula.value.trim() : form.fall.value;
          if (!formula && form.fall.value === "custom")
            return ui.notifications.warn("Enter a damage formula.");
          if (!formula) return report(rider.actor, "Fall", "No damage from this fall.");
          if (!Roll.validate(formula)) return ui.notifications.warn("Enter a valid damage formula.");
          const roll = new CONFIG.Dice.DamageRoll(formula, {}, { acing: true });
          const api = game.modules.get(EFFECTS).api;
          api.tagRoll(roll, ["mount"], {
            actor: rider.actor,
            targetUuids: [rider.uuid],
          });
          await roll.evaluate();
          await roll.toMessage({
            speaker: ChatMessage.getSpeaker({ token: rider }),
            flavor: "Fall from mount",
            flags: { swade: { targets: [{ uuid: rider.uuid, name: rider.name }] } },
          });
        },
      },
      {
        action: "request",
        label: "Request Trait roll",
        close: false,
        callback: () => {
          const riding = findSkill(rider.actor, game.settings.get(ID, "ridingSkill")),
            athletics = findSkill(rider.actor, "athletics");
          const score = (s) =>
            Number(s?.system.die.sides ?? 4) + Number(s?.system.die.modifier ?? -2) * 2;
          const skill = score(athletics) > score(riding) ? athletics : riding;
          const api = game.modules.get(EFFECTS).api;
          const recipients = game.users
            .filter((u) => !u.isGM && rider.actor.testUserPermission(u, "OWNER"))
            .sort(
              (a, b) =>
                Number(b.character?.uuid === rider.actor.uuid) -
                  Number(a.character?.uuid === rider.actor.uuid) ||
                Number(b.active) - Number(a.active) ||
                a.id.localeCompare(b.id)
            )
            .slice(0, 1)
            .map((u) => u.id);
          const request = api.buildRollRequest({
            trait: skill?.name ?? "Riding",
            tn: 4,
            flags: ["mount"],
            recipients,
            kind: "skill",
          });
          const template = { name: "Fall · " + rider.name, request };
          if (api.openBoundRollRequest)
            api.openBoundRollRequest(template, { actor: rider.actor, token: rider });
          else api.openRollRequest(template, { fresh: false });
        },
      },
      { action: "close", label: "Done", callback: () => app.close() },
    ],
  });
  app.addEventListener("render", () => {
    const form = app.element.querySelector("form");
    const update = () => {
      form.querySelector("[data-custom]").hidden = form.fall.value !== "custom";
    };
    form.fall.addEventListener("change", update);
    update();
  });
  app.addEventListener("close", () => {
    dialogs.delete(checkId);
    if (!dialogs.size) damagePrompts.delete(rider.uuid);
  });
  dialogs.set(checkId, app);
  damagePrompts.set(rider.uuid, dialogs);
  return app.render({ force: true });
}
const pending = new Map();
export function injury(actor, kind, userId) {
  if (actor?.documentName !== "Actor" || game.users.activeGM !== game.user) return;
  const better = game.settings.get(ID, "betterSaddle");
  const riderHit = (better ? ["wound"] : ["shaken", "stunned", "wound"]).includes(kind);
  const mountHit = (better ? ["shaken", "wound"] : ["shaken", "wound", "incapacitated"]).includes(kind);
  if (!riderHit && !mountHit) return;
  const user = game.users.get(userId);
  const scene = actor.isToken
    ? actor.token?.parent
    : (game.scenes.get(user?.viewedScene) ?? canvas.scene);
  const affected = new Set();
  for (const token of actorTokens(actor, scene)) {
    if (riderHit) affected.add(token);
    if (mountHit) for (const rider of riderCandidates(token)) affected.add(rider);
  }
  for (const rider of affected) {
    const ride = rideOf(rider);
    if (
      !ride ||
      ((rider.actor.uuid !== actor.uuid || !riderHit) &&
        (ride.mount.actor.uuid !== actor.uuid || !mountHit))
    )
      continue;
    clearTimeout(pending.get(rider.uuid));
    pending.set(
      rider.uuid,
      setTimeout(() => {
        pending.delete(rider.uuid);
        if (!scene.tokens.has(rider.id) || rideOf(rider)?.key !== ride.key) return;
        const receiver = primary(rider.actor, scene);
        if (!receiver) return;
        const checkId = foundry.utils.randomID();
        if (receiver === game.user) void guarded(() => stayMounted(rider, checkId));
        else
          void guarded(() => receiver.query(QUERY, { command: "prompt", rider: rider.uuid, checkId }));
      }, 300)
    );
  }
}
export function registerFallingSettings() {
  game.settings.register(ID, "stayMountedSkill", {
    name: "Default skill to stay mounted",
    hint: "Skill name or SWID preselected in the Riding check dialog.",
    scope: "world",
    config: true,
    type: String,
    default: "Riding",
  });
}

export function installFalling() {
  CONFIG.queries[QUERY] = (data, { user }) => {
    if (data.command === "prompt") {
      if (!user.isGM) throw new Error("Only the GM can request this check.");
      const rider = fromUuidSync(data.rider);
      if (rider?.actor.isOwner) void guarded(() => stayMounted(rider, data.checkId));
      return true;
    }
    if (game.users.activeGM !== game.user) throw new Error("An active GM is required.");
    if (data.command === "accepted") return accepted(data, user);
    throw new Error("Unknown fall request.");
  };
  Hooks.on("swadePreRollSkill", (_actor, _skill, roll, _mods, options) => {
    if (options.bmvStayMounted && roll.terms[0])
      roll.terms[0].options[ID] = { stayMounted: options.bmvStayMounted };
  });
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if ((changes.system?.wounds?.value ?? changes["system.wounds.value"]) > actor.system?.wounds?.value)
      (options.bmtWounded ??= []).push(actor.uuid);
  });
  Hooks.on("updateActor", (actor, _changes, options, userId) => {
    if (options.bmtWounded?.includes(actor.uuid)) injury(actor, "wound", userId);
  });
  Hooks.on("createActiveEffect", (effect, _options, userId) => {
    if (effect.parent?.documentName === "Actor" && effect.active)
      for (const id of effect.statuses) injury(effect.parent, id, userId);
  });
  Hooks.on("preUpdateActiveEffect", (effect, changes, options) => {
    if (effect.parent?.documentName !== "Actor" || changes.disabled === true) return;
    const enabled = changes.disabled === false && effect.disabled;
    if (!enabled && (effect.disabled || !Array.isArray(changes.statuses))) return;
    const statuses = (changes.statuses ?? [...effect.statuses]).filter(
      (id) => enabled || !effect.statuses.has(id)
    );
    if (statuses.length) (options.bmtNewStatuses ??= {})[effect.uuid] = statuses;
  });
  Hooks.on("updateActiveEffect", (effect, _changes, options, userId) => {
    if (!effect.active) return;
    for (const id of options.bmtNewStatuses?.[effect.uuid] ?? []) injury(effect.parent, id, userId);
  });
  Hooks.on("deleteToken", (token) => {
    clearTimeout(pending.get(token.uuid));
    pending.delete(token.uuid);
    for (const dialog of damagePrompts.get(token.uuid)?.values() ?? []) void dialog.close();
  });
  Hooks.on("preCreateChatMessage", (message) => {
    const check = message.significantRoll?.terms[0]?.options?.[ID]?.stayMounted;
    if (check) {
      const rider = fromUuidSync(check.rider);
      message.updateSource({
        [`flags.${ID}.stayMounted`]: check,
        ...(rider ? { speaker: ChatMessage.getSpeaker({ token: rider }) } : {}),
      });
    }
  });
  Hooks.on("renderChatMessageHTML", (message, root) => {
    if (!message.getFlag(ID, "stayMounted")) return;
    // This check has its own accept/reroll flow and carries the riding link forward.
    root.querySelectorAll(".free-reroll,.benny-reroll").forEach((button) => button.remove());
  });
}
