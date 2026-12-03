import { ID, guarded } from "./common.mjs";
import { connectChases } from "./chases.mjs";
import { clearCargo, connectGrid } from "./cargo.mjs";
import { refreshChaseButton, renderBoard, renderSheet } from "./sheets.mjs";
import { installMountHooks } from "./mounts.mjs";
import { libraryActions } from "./content.mjs";
import { mountAction, sourceToken, rideOf, requestRide, installRiderControl } from "./riding.mjs";
import { installActions, useMountAction, handlesAction } from "./actions.mjs";
import { installTrainedRider, registerSkillSettings, soakForMount } from "./trained-rider.mjs";
import { registerFallingSettings } from "./falling.mjs";
import { installOptionalRules, mountedMeleeModifier, registerOptionalSettings } from "./optional-rules.mjs";
import { changesRide, installRelationshipIndex } from "./relationships.mjs";
import { installImportMigration, migrateWorld } from "./migration.mjs";

Hooks.once("init", () => {
  if (game.system.id !== "swade") return;
  installImportMigration();
  installRelationshipIndex();
  registerFallingSettings();
  registerSkillSettings();
  registerOptionalSettings();
});
Hooks.once("setup", () => {
  if (game.system.id === "swade") installRiderControl();
});
Hooks.once("ready", async () => {
  if (game.system.id !== "swade") return;
  await guarded(migrateWorld);
  await Promise.all([guarded(connectChases), guarded(connectGrid)]);
  installMountHooks();
  installActions();
  installTrainedRider();
  installOptionalRules();
  game.modules.get(ID).api = {
    libraryActions,
    mount: mountAction,
    sourceToken,
    rideOf,
    requestRide,
    useAction: useMountAction,
    handlesAction,
    soakForMount,
    mountedMeleeModifier,
  };

  Hooks.on("renderApplicationV2", (app, root) => {
    if (app.id === "sbs-chase-board") renderBoard(app, root);
    else renderSheet(app, root);
  });
  Hooks.on("closeApplicationV2", (app) => {
    if (app.document?.type === "npc") clearCargo(app);
  });
  for (const app of foundry.applications.instances.values())
    if (app.rendered && app.document?.documentName === "Actor") renderSheet(app, app.element);
  const affected = new Set();
  let all = false;
  const refresh = foundry.utils.debounce(() => {
    for (const app of foundry.applications.instances.values())
      if (app.rendered && (all || affected.has(app.document?.uuid))) refreshChaseButton(app);
    affected.clear();
    all = false;
  }, 50);
  function tokenChanged(token, changes) {
    if (canvas.scene !== token.parent) return;
    if ("actorId" in (changes ?? {}) || "actorLink" in (changes ?? {})) all = true;
    affected.add(token.actor?.uuid);
    refresh();
  }
  Hooks.on("updateToken", (token, changes) => {
    if (changesRide(changes)) tokenChanged(token, changes);
  });
  for (const hook of ["controlToken", "createToken", "deleteToken"])
    Hooks.on(hook, (token) => {
      tokenChanged(token.document ?? token);
    });
  Hooks.on("canvasReady", () => {
    all = true;
    refresh();
  });
});
