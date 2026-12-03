import { ID } from "./common.mjs";
const LEGACY = "swade-better-mounts-and-vehicles";
const keys = new Set([
  "ride",
  "binding",
  "mountToken",
  "priorRidingGroup",
  "dismountedGroup",
  "climbSpot",
  "kind",
  "target",
  "action",
  "trainedRider",
  "stayMounted",
  "running",
  "grid",
  "containerSlots",
  "cargoRoot",
]);
function belongs(key, doc) {
  return (
    keys.has(key) &&
    (!["grid", "containerSlots", "cargoRoot"].includes(key) ||
      doc.type === "npc" ||
      doc.parent?.type === "npc")
  );
}
function remapCompendiumRefs(value) {
  if (typeof value !== "string") return value;
  for (const pack of ["mounts"]) {
    value = value.replaceAll(`Compendium.${LEGACY}.${pack}.`, `Compendium.${ID}.${pack}.`);
  }
  return value;
}
function changesFor(doc) {
  const original = doc.flags?.[LEGACY];
  const current = doc.flags?.[ID] ?? {};
  const changes = {};
  if (original && !current.splitMigrated) {
    for (const [key, value] of Object.entries(original))
      if (!(key in current) && belongs(key, doc))
        changes[`flags.${ID}.${key}`] = foundry.utils.deepClone(value);
    if (Object.keys(changes).length) changes[`flags.${ID}.splitMigrated`] = true;
  }
  for (const [path, value] of [
    ["flags.core.sourceId", doc.flags?.core?.sourceId],
    ["origin", doc.origin],
    ["system.description", doc.system?.description],
  ]) {
    const next = remapCompendiumRefs(value);
    if (next !== value) changes[path] = next;
  }
  return changes;
}
export function installImportMigration() {
  for (const key of ["splitWorldComplete", "gridUpgradeComplete"])
    game.settings.register(ID, key, { scope: "world", config: false, type: Boolean, default: false });
  function apply(doc) {
    const changes = changesFor(doc);
    if (Object.keys(changes).length) doc.updateSource(changes);
    for (const item of doc.items ?? []) apply(item);
    for (const effect of doc.effects ?? []) apply(effect);
  }
  for (const type of ["Actor", "Item", "ActiveEffect"]) Hooks.on("preCreate" + type, apply);
}
export async function migrateWorld() {
  if (game.users.activeGM !== game.user || game.settings.get(ID, "splitWorldComplete")) return;
  const storage = game.settings.storage.get("world");
  for (const key of [
    "stayMountedSkill",
    "ridingSkill",
    "fightingSkill",
    "betterSaddle",
    "unstableMount",
    "mountedMeleePenalty",
    "ridingParry",
  ]) {
    const previous = storage.getSetting(LEGACY + "." + key);
    if (previous && !storage.getSetting(ID + "." + key)) {
      await game.settings.set(ID, key, previous.value);
    }
  }
  const record = (doc) => {
    const changes = changesFor(doc);
    return Object.keys(changes).length ? { _id: doc.id, ...changes } : null;
  };
  async function migrateCollection(collection, update) {
    const changes = [...(collection ?? [])].map(record).filter(Boolean);
    if (changes.length) await update(changes);
  }
  async function children(doc) {
    for (const [type, docs] of [
      ["Item", doc.items],
      ["ActiveEffect", doc.effects],
    ]) {
      await migrateCollection(docs, (changes) => doc.updateEmbeddedDocuments(type, changes));
    }
    for (const item of doc.items ?? []) await children(item);
  }
  await migrateCollection(game.actors, (changes) => CONFIG.Actor.documentClass.updateDocuments(changes));
  await migrateCollection(game.items, (changes) => CONFIG.Item.documentClass.updateDocuments(changes));
  for (const actor of game.actors) await children(actor);
  for (const item of game.items) await children(item);
  for (const scene of game.scenes) {
    await migrateCollection(scene.tokens, (changes) => scene.updateEmbeddedDocuments("Token", changes));
    for (const token of scene.tokens) {
      const actor = !token.actorLink && token.actor;
      if (!actor) continue;
      const changes = changesFor(actor);
      if (Object.keys(changes).length) await actor.update(changes);
      await children(actor);
    }
  }
  for (const combat of game.combats) {
    for (const [type, docs] of [
      ["CombatantGroup", combat.groups],
      ["Combatant", combat.combatants],
    ]) {
      await migrateCollection(docs, (changes) => combat.updateEmbeddedDocuments(type, changes));
    }
  }
  await migrateCollection(game.messages, (changes) =>
    CONFIG.ChatMessage.documentClass.updateDocuments(changes)
  );
  await game.settings.set(ID, "splitWorldComplete", true);
}
