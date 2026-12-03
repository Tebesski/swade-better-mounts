import { ID, ask, flag, nativeButton } from "./common.mjs";
const GRID = "swade-grid-inventory";
let view, model;
export const cargoEnabled = (actor) => !!flag(actor, "grid");
const owningSheets = new WeakSet();
export const clearCargo = (app) => {
  if (owningSheets.delete(app)) view?.closeInventory(app);
};
export async function connectGrid() {
  if (!game.modules.get(GRID)?.active) return;
  [view, model] = await Promise.all([
    import("../../swade-grid-inventory/scripts/view.mjs"),
    import("../../swade-grid-inventory/scripts/model.mjs"),
  ]);
  model.registerStorageType("npc", cargoEnabled);
  if (game.users.activeGM === game.user && !game.settings.get(ID, "gridUpgradeComplete")) {
    function* candidates() {
      yield* game.actors;
      for (const scene of game.scenes)
        for (const token of scene.tokens)
          if (!token.actorLink && game.actors.get(token.actorId)?.type === "npc") yield token.actor;
    }
    for (const actor of candidates()) {
      if (actor?.type !== "npc" || !cargoEnabled(actor)) continue;
      let slots = flag(actor, "containerSlots");
      if (!slots?.length) {
        const legacy = actor.flags?.[GRID]?.slots ?? [];
        const legacySlots = legacy.filter((slot) => slot.id.startsWith("bmv-container-"));
        slots = legacySlots.length ? legacySlots : [containerSlot(0)];
        await actor.update({
          [`flags.${ID}.containerSlots`]: slots,
          ...(legacySlots.length > 0 && legacySlots.length === legacy.length
            ? { [`flags.${GRID}.-=slots`]: null }
            : {}),
        });
      }
      const legacy = actor.items.find((item) => flag(item, "cargoRoot"));
      if (legacy && !legacy.flags?.[GRID]?.placement &&
        !model.buildState(actor.items.contents, slots).occupants.has(slots[0].id))
        await legacy.update({
          [`flags.${GRID}.placement`]: { kind: "slot", slot: slots[0].id },
          "system.equipStatus": 3,
        });
    }
    await game.settings.set(ID, "gridUpgradeComplete", true);
  }
}
function containerSlot(index) {
  return {
    id: "bmv-container-" + index,
    label: "Container " + (index + 1),
    icon: "sack",
    types: ["container", "gear"],
    containerOnly: true,
    column: index + 1,
    row: 1,
  };
}
export async function configureCargo(actor) {
  const slots = flag(actor, "containerSlots") ?? [];
  const count = slots.filter((slot) => slot.id.startsWith("bmv-container-")).length || 1;
  const result = await ask(
    "Grid Inventory",
    `<label><input type="checkbox" name="enabled" ${cargoEnabled(actor) ? "checked" : ""}> Use Grid Inventory</label>
    <div class="form-group"><label>Container slots</label><input name="slots" type="number" min="1" max="50" required value="${count}"></div>`,
    "Save",
    (form) => ({
      enabled: form.enabled.checked,
      count: form.slots.valueAsNumber,
    })
  );
  if (!result || !Number.isInteger(result.count) || result.count < 1 || result.count > 50) return;
  const containers = Array.from({ length: result.count }, (_, index) => containerSlot(index));
  const state = model.buildState(actor.items.contents, slots);
  for (const slot of slots) {
    if (
      slot.id.startsWith("bmv-container-") &&
      state.occupants.has(slot.id) &&
      !containers.some((s) => s.id === slot.id)
    )
      containers.push(slot);
  }
  await actor.update({
    [`flags.${ID}.grid`]: result.enabled,
    [`flags.${ID}.containerSlots`]: containers,
  });
  const legacy = actor.items.find((item) => flag(item, "cargoRoot"));
  if (
    legacy &&
    !state.occupants.has(containers[0].id) &&
    !model.inventoryParent(state, legacy.id) &&
    !legacy.flags?.[GRID]?.placement
  ) {
    await legacy.update({
      [`flags.${GRID}.placement`]: { kind: "slot", slot: containers[0].id },
      "system.equipStatus": 3,
    });
  }
}
export function drawCargo(app, root, actor) {
  if (!view || actor.type !== "npc") return;
  let target = root.querySelector('section[data-tab="inventory"]');
  if (!target) {
    const heading = [...root.querySelectorAll("summary, header, h2, h3")].find(
      (el) => el.textContent.trim() === game.i18n.localize("SWADE.Inv")
    );
    target = heading?.closest("details, section") ?? root.querySelector(".gear-container, .gear");
  }
  if (!target) {
    clearCargo(app);
    return;
  }
  root.querySelectorAll(".bmv-grid-settings").forEach((el) => el.remove());
  const enabled = cargoEnabled(actor);
  target.classList.toggle("bmv-grid-enabled", enabled);
  if (enabled) {
    view.renderContainerInventory(app, target);
    owningSheets.add(app);
  } else {
    // The normal character inventory owns its observer and drag handlers.
    // Only dispose a compact inventory that is still present on this sheet.
    const compact = target.querySelector(".sgi-container-inventory");
    clearCargo(app);
    compact?.remove();
  }
  if (game.user.isGM && app.isEditable !== false) {
    const settings = nativeButton(
      "Grid Inventory settings",
      "boxes-stacked",
      () => configureCargo(actor),
      { compact: true }
    );
    settings.classList.add("bmv-grid-settings");
    const toolbar = target.querySelector(".sgi-toolbar-tools");
    const search = target.querySelector('input[type="search"], input[name="search"], input.search');
    const heading = target.querySelector(":scope > header, :scope > summary");
    if (toolbar) toolbar.prepend(settings);
    else if (search) search.before(settings);
    else if (heading) heading.after(settings);
    else target.prepend(settings);
  }
}
