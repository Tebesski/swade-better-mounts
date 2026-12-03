import { isCreature, nativeButton } from "./common.mjs";
import { addToChase, boardParticipant, chaseEnabled, chaseGroup, chaseMount } from "./chases.mjs";
import { drawCargo } from "./cargo.mjs";
import { rideOf, stayMounted } from "./mounts.mjs";
import { hasMountEffect } from "./content.mjs";
import { sourceToken } from "./riding.mjs";
function node(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text) element.textContent = text;
  return element;
}

function openSheetSection(actor, tab) {
  return actor.sheet.render({ force: true }).then(() => {
    const link = actor.sheet.element.querySelector(`[data-action="tab"][data-tab="${tab}"]`);
    if (link) actor.sheet.changeTab(tab, "primary");
    else actor.sheet.element.querySelector(".bmv-grid-settings")?.scrollIntoView({ block: "nearest" });
  });
}

function mountedSheet(app, root) {
  const actor = app.document;
  return (
    root &&
    actor?.documentName === "Actor" &&
    isCreature(actor) &&
    !actor.limited &&
    root.classList.contains("swade")
  );
}
export function refreshChaseButton(app, root = app.element) {
  if (!mountedSheet(app, root) || !game.user.isGM || !chaseEnabled()) return;
  const actor = app.document;
  const controls = root.querySelector(".window-header");
  if (!controls) return;
  const rider = sourceToken(actor),
    ride = rideOf(rider);
  const prior = controls.querySelector(".bmv-chase-pair");
  if (ride?.mode !== "ride" || chaseGroup(rider)) {
    prior?.remove();
    return;
  }
  if (prior?.dataset.rideKey === ride.key) return;
  const button = nativeButton(
    "Add mounted pair to Chase",
    "route",
    () => {
      if (rideOf(rider)?.key === ride.key) return addToChase(ride.mount.actor, ride.mount, actor);
    },
    { compact: true }
  );
  button.dataset.rideKey = ride.key;
  button.classList.add("header-control", "bmv-chase-pair");
  if (prior) prior.replaceWith(button);
  else controls.querySelector('[data-action="close"]')?.before(button);
}

export function renderSheet(app, root) {
  if (!mountedSheet(app, root)) return;
  refreshChaseButton(app, root);
  drawCargo(app, root, app.document);
}

export function renderBoard(app, root) {
  const seat = boardParticipant(app, root);
  if (!isCreature(seat?.primary?.actor) || seat.tools.querySelector(".bmt-board-actions")) return;
  const actor = seat.primary.actor;
  const ride = rideOf(seat.rider);
  if (
    !hasMountEffect(actor) &&
    ride?.mount !== seat.primary &&
    chaseMount(seat.rider)?.mount !== seat.primary
  )
    return;
  const controls = node("div", "bmt-board-actions");
  if (seat.rider?.isOwner && ride?.mount === seat.primary)
    controls.append(
      nativeButton("Stay mounted", "horse", () => stayMounted(seat.rider), { compact: true })
    );
  if (actor.isOwner)
    controls.append(
      nativeButton("Open mount sheet", "horse", () => openSheetSection(actor, "inventory"), {
        compact: true,
      })
    );
  if (controls.children.length) seat.tools.append(controls);
}
