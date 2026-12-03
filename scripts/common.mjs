export const ID = "swade-better-mounts";
export const flag = (doc, key) => doc?.getFlag(ID, key);
export const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
export const isCreature = actor => ["character", "npc"].includes(actor?.type);
export const warn = message => ui.notifications.warn(message);
export const dialogStyle = () => ({ classes: ["bmv-dialog"], position: { width: Math.min(500, globalThis.innerWidth - 24) } });

export function findSkill(actor, id) {
  const query = String(id ?? "").trim();
  if (!actor || !query) return;
  return actor.getSingleItemBySwid(query, "skill") ??
    actor.itemTypes.skill?.find(item => item.name?.toLowerCase() === query.toLowerCase());
}

export function guarded(task) {
  return Promise.resolve().then(task).catch(error => {
    console.error(ID, error);
    ui.notifications.error(error.message ?? String(error));
  });
}

export function ask(title, content, label, read) {
  return foundry.applications.api.DialogV2.prompt({
    ...dialogStyle(),
    window: { title }, content, rejectClose: false,
    ok: { label, callback: (_event, button) => read ? read(button.form) : true }
  });
}

export function report(actor, title, body, rolls = [], visibility) {
  const data = {
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<strong>${escape(title)}</strong><p>${escape(body)}</p>`,
    rolls
  };
  const message = visibility?.messageId && game.messages.get(visibility.messageId);
  if (message) {
    data.whisper = message.whisper.map(user => user.id ?? user);
    data.blind = message.blind;
  } else {
    ChatMessage.applyMode(data);
  }
  return ChatMessage.create(data);
}

export function actorToken(actor, sheetToken) {
  if (sheetToken?.parent?.id === canvas.scene?.id) return sheetToken;
  if (actor.isToken) return actor.token?.parent?.id === canvas.scene?.id ? actor.token : null;
  const candidates = canvas.tokens?.placeables.filter(t => t.actor === actor && (t.isVisible || t.isOwner)) ?? [];
  const selected = candidates.filter(t => t.controlled);
  if (selected.length === 1) return selected[0].document;
  return candidates.length === 1 ? candidates[0].document : null;
}

export function nativeButton(label, icon, action, { disabled = false, compact = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.disabled = disabled;
  button.title = label;
  button.setAttribute("aria-label", label);
  const glyph = document.createElement("i");
  glyph.className = `fa-solid fa-${icon}`;
  glyph.setAttribute("aria-hidden", "true");
  button.append(glyph);
  if (!compact) button.append(" ", label);
  else button.classList.add("bmv-icon");
  let busy = false;
  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    if (busy || disabled) return;
    busy = button.disabled = true;
    guarded(() => action(event)).finally(() => { busy = button.disabled = false; });
  });
  return button;
}
