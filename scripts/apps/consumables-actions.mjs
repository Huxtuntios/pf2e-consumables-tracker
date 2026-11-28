import { MODULE_ID } from "../constants.mjs";
import { createRequest } from "../requests.mjs";
import { useConsumable } from "../use-consumable.mjs";
import { isRevealed } from "../combat-consumables.mjs";

export async function resolveItemDocument(uuid, documents) {
  const entry = documents.get(uuid);
  if (entry && entry.actor.items.get(entry.item.id) === entry.item &&
      (game.user.isGM || entry.actor.testUserPermission(game.user, "OBSERVER"))) return entry.item;
  return await fromUuid(uuid);
}

export async function openItem(event, target, {resolveItem}) {
  event.preventDefault();
  const uuid = target.dataset.uuid;
  if (!uuid) return;
  const item = await resolveItem(uuid);
  if (!item?.sheet) return ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.OpenUnavailable`));
  await item.sheet.render(true);
}

export async function requestItem(event, target, {recipientId}) {
  event.preventDefault();
  event.stopPropagation();
  try { await createRequest(target.dataset.uuid, recipientId); }
  catch (error) { console.error(`${MODULE_ID} | Request failed`, error); ui.notifications.error(game.i18n.localize(`${MODULE_ID}.RequestError`)); }
}

export async function useItem(event, target, {resolveItem}) {
  event.preventDefault();
  event.stopPropagation();
  if (target.disabled) return;
  target.disabled = true;
  try {
    const item = await resolveItem(target.dataset.uuid ?? "");
    await useConsumable(item, {event});
  } catch (error) {
    console.error(`${MODULE_ID} | Use failed`, error);
    ui.notifications.error(game.i18n.localize(`${MODULE_ID}.UseError`));
  } finally {
    if (target.isConnected) target.disabled = false;
  }
}

export async function toggleReveal(event, target, {resolveItem}) {
  event.preventDefault();
  event.stopPropagation();
  if (!game.user.isGM || target.disabled) return;
  target.disabled = true;
  try {
    const item = await resolveItem(target.dataset.uuid ?? "");
    const actor = item?.actor ?? item?.parent;
    if (!item || actor?.type !== "npc") return ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.OpenUnavailable`));
    const reveal = !isRevealed(item);
    if (reveal) await item.setFlag(MODULE_ID, "revealed", true);
    else await item.unsetFlag(MODULE_ID, "revealed");
    ui.notifications.info(game.i18n.format(`${MODULE_ID}.${reveal ? "RevealedNotice" : "HiddenNotice"}`, {item:item.name}));
  } catch (error) {
    console.error(`${MODULE_ID} | Reveal failed`, error);
    ui.notifications.error(game.i18n.localize(`${MODULE_ID}.RevealError`));
  } finally {
    if (target.isConnected) target.disabled = false;
  }
}
