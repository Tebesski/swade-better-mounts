import { ID, flag } from "./common.mjs";
export const EFFECTS = "swade-better-effects";
export const PACK = ID + ".mounts";
export const effectData = (name, hidden = false) => ({
  name,
  type: "base",
  img:
    name === "Mount"
      ? "icons/tools/smithing/horseshoe-steel-grey.webp"
      : "icons/svg/wingfoot.svg",
  transfer: false,
  showIcon: hidden || name === "Rider" ? 0 : 2,
  system: { changes: [] },
  flags: {
    [ID]: { kind: name.toLowerCase() },
    [EFFECTS]: { nameFlag: name.toLowerCase() },
    "swade-hud": { showInEffectPanels: !hidden },
  },
});
export const content = [
  ...["Mount", "Rider"].map((name, index) => ({
    _id: index ? "BMVRiderEffect01" : "BMVMountEffect01",
    name,
    type: EFFECTS + ".effect",
    img: index
      ? "icons/svg/wingfoot.svg"
      : "icons/tools/smithing/horseshoe-steel-grey.webp",
    system: {
      description:
        "<p>" +
        (index
          ? "Remove Rider to dismount. Riding links are specific to a pair of tokens."
          : "This actor is eligible to be ridden. This effect is hidden on tokens and the HUD.") +
        "</p>",
    },
    effects: [
      {
        _id: index ? "BMVRiderActive01" : "BMVMountActive01",
        ...effectData(name, !index),
      },
    ],
  })),
  {
    _id: "BMVTrainedRider1",
    name: "Trained Rider",
    type: "edge",
    img: "icons/tools/smithing/horseshoe-steel-grey.webp",
    system: {
      swid: "trained-rider",
      requirements: [
        { type: "rank", value: 0, selector: "", combinator: "and" },
        {
          type: "skill",
          value: 8,
          selector: "fighting",
          label: "Fighting",
          combinator: "and",
        },
        {
          type: "skill",
          value: 8,
          selector: "riding",
          label: "Riding",
          combinator: "and",
        },
      ],
      description:
        "<p>Trained Rider by Zadmar. Requirements — Novice, Fighting d8, Riding d8.</p><p>Gain +2 to Riding and mount-related Knowledge, including Common Knowledge. Use Fighting in mounted melee. Spend your Bennies to Soak for your mount using Riding.</p><p>You may also mount or dismount as a free action.</p>",
    },
    flags: { [ID]: { trainedRider: true } },
  },
  ...[
    ["Mount", "mount", "Riding"],
    ["Setting Weapons", "setting-weapons", "Athletics"],
  ].map(([name, kind, trait], index) => ({
    _id: index ? "BMVSetWeapons001" : "BMVMountAction01",
    name,
    type: "action",
    img: "systems/swade/assets/icons/action.svg",
    system: {
      swid: kind,
      description:
        "<p>" +
        (index
          ? "On Hold, set a Reach 1+ weapon against a charge. Opposed Athletics determines who attacks first. Greater Reach grants +2. The winner gains +4 damage on a hit."
          : "Mount the first eligible targeted actor. Remove Rider to dismount.") +
        "</p>",
      actions: { trait },
    },
    flags: {
      [ID]: { action: kind },
      "swade-hud": { basicAction: kind, actionKind: kind },
    },
  })),
];
export function isMountEffect(effect) {
  return effect.flags?.[ID]?.kind === "mount" || effect.flags?.[EFFECTS]?.nameFlag === "mount";
}
export function hasMountEffect(actor) {
  for (const effect of actor?.allApplicableEffects?.() ?? actor?.effects ?? []) {
    if (isMountEffect(effect) && effect.active !== false && !effect.disabled && !effect.isSuppressed) return true;
  }
  return false;
}
export function riderEffects(actor, token) {
  return (
    actor?.effects.filter(
      (effect) =>
        effect.getFlag(ID, "kind") === "rider" &&
        (!token || effect.getFlag(ID, "binding")?.rider === token.uuid),
    ) ?? []
  );
}
export function isRunning(token) {
  if (flag(token, "running")) return true;
  const label = game.i18n.localize("SWADE.Running").toLowerCase();
  for (const effect of token.actor?.allApplicableEffects?.() ?? token.actor?.effects ?? []) {
    if (effect.active === false || effect.disabled || effect.isSuppressed) continue;
    if (effect.flags?.["swade-hud"]?.running || effect.statuses.has("running") ||
      effect.flags?.[EFFECTS]?.nameFlag === "running" || effect.name.toLowerCase() === label)
      return true;
  }
  return false;
}
export async function libraryActions() {
  return ((await game.packs.get(PACK)?.getDocuments()) ?? []).filter(
    (item) => item.type === "action",
  );
}
