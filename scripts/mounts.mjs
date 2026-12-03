import { ID } from "./common.mjs";
import { chaseGroup } from "./chases.mjs";
import { rideOf, sourceToken, installRiding } from "./riding.mjs";
import { installFalling } from "./falling.mjs";
import { ridingSkill } from "./trained-rider.mjs";
import { isRunning } from "./content.mjs";
export { rideOf } from "./riding.mjs";
export { stayMounted } from "./falling.mjs";
function unstable(actor, skill, _roll, mods, options) {
  const weapon = options.item;
  const ranged =
    (!weapon && skill?.system?.swid === "shooting") ||
    (weapon?.type === "weapon" &&
      weapon.system.isRanged &&
      !(weapon.system.isMelee && skill?.system?.swid === "fighting"));
  const enabled = game.settings.get(ID, "unstableMount");
  if (!enabled && !ranged) return;
  const rider = sourceToken(actor, options);
  const ride = rideOf(rider);
  if (ride?.mode !== "ride") return;
  if (enabled) {
    if (options.bmvRidingCheck) return;
    const riding = skill && ridingSkill(actor);
    if (riding && (skill === riding || skill.system.swid === riding.system.swid))
      return;
    if (!mountUnstable(ride.mount)) return;
  }
  if (chaseGroup(rider)?.group.steady || actor.getSingleItemBySwid("steady-hands", "edge")) return;
  const label = game.i18n.localize("SWADE.UnstablePlatform");
  if (
    !mods.some((m) => m.label === label || m.label === "SWADE.UnstablePlatform")
  )
    mods.push({ label, value: "-2" });
}

export function mountUnstable(mount) {
  if (isRunning(mount)) return true;
  const segment = {
    width: mount.width,
    height: mount.height,
    shape: mount.shape,
    level: mount.level,
    action: mount.movementAction,
    preview: false,
  };
  for (const region of mount.regions ?? [])
    for (const behavior of region.behaviors ?? [])
      if (!behavior.disabled && behavior.type === "increaseMovementCost" &&
        behavior.system._getTerrainEffects?.(mount, segment, {})?.some(
          (effect) => effect.name === "difficulty" && effect.difficulty > 1,
        )) return true;
  return false;
}

export function installMountHooks() {
  installRiding();
  installFalling();

  Hooks.on("swadePreRollSkill", unstable);
  Hooks.on("swadePreRollAttribute", (actor, attribute, roll, mods, options) => {
    if (game.settings.get(ID, "unstableMount"))
      unstable(actor, null, roll, mods, options);
  });
}
