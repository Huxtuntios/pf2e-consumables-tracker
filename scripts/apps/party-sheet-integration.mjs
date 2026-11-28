import { MODULE_ID, DISPLAY_MODE_OPTIONS, PARTY_GROUP_BY_OPTIONS, SORT_BY_OPTIONS } from "../constants.mjs";
import {
  getPartyConsumables,
  getGridItemPresentation,
  getCategoryLabel,
  groupConsumables,
  sortConsumables
} from "../data/consumables-data.mjs";
import { getUseRoute } from "../use-consumable.mjs";
import {
  resolveItemDocument,
  openItem,
  requestItem,
  useItem,
  toggleReveal
} from "./consumables-actions.mjs";

const TAB_ID = "pct-consumables";
const panels = new Map();
let openTracker = () => {};
let registered = false;

function membersOf(sheet) {
  return Array.isArray(sheet.actor?.members) ? sheet.actor.members : [];
}

function documentsFor(sheet) {
  const documents = new Map();
  for (const actor of membersOf(sheet)) {
    for (const item of actor.items) {
      const document = Array.isArray(item) ? item[1] : item;
      if (document?.uuid) documents.set(document.uuid, {actor, item:document});
    }
  }
  return documents;
}

export async function preparePartySheetContext(sheet, filters = {}) {
  const state = {
    search:"",
    category:"",
    groupBy:"category",
    sortBy:"name",
    sortDir:"asc",
    displayMode:"icons",
    ...filters
  };
  if (!DISPLAY_MODE_OPTIONS.includes(state.displayMode)) state.displayMode = "icons";
  if (!PARTY_GROUP_BY_OPTIONS.includes(state.groupBy)) state.groupBy = "category";
  if (!SORT_BY_OPTIONS.includes(state.sortBy)) state.sortBy = "name";
  if (!["asc", "desc"].includes(state.sortDir)) state.sortDir = "asc";
  state.compact = state.displayMode === "compact";

  const ignoreContainerItems = game.settings.get(MODULE_ID, "ignoreContainerItems");
  const blacklist = game.settings.get(MODULE_ID, "blacklist");
  const allItems = getPartyConsumables(sheet.actor, {ignoreContainerItems, blacklist});
  const categories = [...new Set(allItems.map(item => item.category).filter(Boolean))];
  if (state.category && !categories.includes(state.category)) state.category = "";
  const categoryChoices = categories.map(value => ({
    value,
    label:getCategoryLabel(value),
    selected:value === state.category
  })).sort((a, b) => a.label.localeCompare(b.label));
  const searchTerm = String(state.search ?? "").trim().toLowerCase();
  const items = allItems.filter(item =>
    (!state.category || item.category === state.category) &&
    (!searchTerm || item.name.toLowerCase().includes(searchTerm))
  );
  const recipients = game.actors.filter(actor => actor.type === "character" && actor.hasPlayerOwner && actor.isOwner);
  const recipientId = recipients.some(actor => actor.id === game.user.character?.id)
    ? game.user.character.id
    : recipients[0]?.id ?? null;
  const documents = documentsFor(sheet);
  const resolveItem = uuid => resolveItemDocument(uuid, documents);
  const routeLabels = {
    system: game.i18n.localize(`${MODULE_ID}.UseRoute.system`),
    toolbelt: game.i18n.localize(`${MODULE_ID}.UseRoute.toolbelt`),
    macro: game.i18n.localize(`${MODULE_ID}.UseRoute.macro`)
  };
  await Promise.all(items.filter(item => item.canUse).map(async item => {
    try { item.useTitle = routeLabels[await getUseRoute(await resolveItem(item.uuid))] ?? routeLabels.system; }
    catch { item.useTitle = routeLabels.system; }
  }));
  for (const item of items) {
    item.grid = getGridItemPresentation(item);
    if (!recipientId) item.canRequest = false;
  }
  const sorted = sortConsumables(items, state.sortBy, state.sortDir);
  const grouped = groupConsumables(sorted, state.groupBy);
  const groups = Object.entries(grouped).map(([key, groupItems]) => ({
    key,
    label:state.groupBy === "category" ? getCategoryLabel(key) : key,
    items:groupItems,
    count:groupItems.length
  })).sort((a, b) => a.label.localeCompare(b.label));
  return {
    items:sorted,
    groups,
    hasItems:sorted.length > 0,
    showGroupHeaders:state.groupBy !== "none",
    recipientId,
    filters:state,
    categoryChoices,
    groupByChoices:PARTY_GROUP_BY_OPTIONS.map(value => ({
      value,
      label:game.i18n.localize(`${MODULE_ID}.GroupBy.${value}`),
      selected:value === state.groupBy
    })),
    sortByChoices:SORT_BY_OPTIONS.map(value => ({
      value,
      label:game.i18n.localize(`${MODULE_ID}.SortBy.${value}`),
      selected:value === state.sortBy
    })),
    displayModeChoices:DISPLAY_MODE_OPTIONS.map(value => ({
      value,
      label:game.i18n.localize(`${MODULE_ID}.DisplayMode.${value}`),
      selected:value === state.displayMode
    })),
    sortDir:state.sortDir,
    totalText:game.i18n.format(`${MODULE_ID}.TotalCount`, {count:sorted.length})
  };
}

function detach(record) {
  record.nav.removeEventListener("click", record.onNavClick);
  record.nav.removeEventListener("keydown", record.onNavKeydown);
  record.panel.removeEventListener("click", record.onPanelEvent);
  record.panel.removeEventListener("change", record.onPanelEvent);
  record.panel.removeEventListener("input", record.onPanelEvent);
  record.anchor.remove();
  record.panel.remove();
}

async function renderPanel(record) {
  const revision = ++record.revision;
  const context = await preparePartySheetContext(record.sheet, record.filters);
  const html = await foundry.applications.handlebars.renderTemplate(
    `modules/${MODULE_ID}/templates/party-consumables.hbs`,
    context
  );
  if (revision !== record.revision) return;
  const active = record.panel.ownerDocument?.activeElement;
  const focusedAction = record.panel.contains(active) ? active?.dataset?.action : null;
  const focusedUuid = record.panel.contains(active) ? active?.dataset?.uuid : null;
  const focusedFilter = record.panel.contains(active) ? active?.dataset?.partyFilter : null;
  const focusedPartyAction = record.panel.contains(active) ? active?.dataset?.partyAction : null;
  const selectionStart = focusedFilter === "search" ? active?.selectionStart : null;
  const selectionEnd = focusedFilter === "search" ? active?.selectionEnd : null;
  const scrollTop = record.panel.scrollTop;
  record.documents = documentsFor(record.sheet);
  record.recipientId = context.recipientId;
  record.panel.innerHTML = html;
  record.panel.scrollTop = scrollTop;
  if (focusedPartyAction) {
    [...record.panel.querySelectorAll("[data-party-action]")]
      .find(element => element.dataset.partyAction === focusedPartyAction)?.focus();
  } else if (focusedFilter) {
    const target = record.panel.querySelector(`[data-party-filter="${focusedFilter}"]`);
    target?.focus();
    if (typeof selectionStart === "number" && typeof target?.setSelectionRange === "function") {
      try { target.setSelectionRange(selectionStart, selectionEnd); } catch {}
    }
  } else if (focusedAction && focusedUuid) {
    const target = [...record.panel.querySelectorAll("[data-action][data-uuid]")]
      .find(element => element.dataset.action === focusedAction && element.dataset.uuid === focusedUuid);
    target?.focus();
  } else if (focusedUuid) {
    [...record.panel.querySelectorAll("[data-uuid]")]
      .find(element => element.dataset.uuid === focusedUuid)?.focus();
  } else if (focusedAction) {
    [...record.panel.querySelectorAll("[data-action]")]
      .find(element => element.dataset.action === focusedAction)?.focus();
  }
}

function createRecord(sheet, root, nav, container, active, filters) {
  const anchor = document.createElement("a");
  anchor.id = `${MODULE_ID}-party-${sheet.appId}-consumables-tab`;
  anchor.dataset.tab = TAB_ID;
  anchor.textContent = game.i18n.localize(`${MODULE_ID}.PartyTab`);
  anchor.setAttribute("role", "tab");
  anchor.setAttribute("aria-selected", "false");
  anchor.setAttribute("aria-controls", `${MODULE_ID}-party-${sheet.appId}-consumables`);
  anchor.tabIndex = 0;

  const panel = document.createElement("div");
  panel.id = `${MODULE_ID}-party-${sheet.appId}-consumables`;
  panel.dataset.tab = TAB_ID;
  panel.className = "tab pct-party-consumables pf2e-consumables-tracker content";
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", anchor.id);

  const record = {
    sheet, root, nav, container, anchor, panel, active, revision:0,
    documents:new Map(), recipientId:null,
    filters:{search:"", category:"", groupBy:"category", sortBy:"name", sortDir:"asc", displayMode:"icons", ...filters}
  };
  record.onNavClick = event => {
    const tab = event.target.closest?.("[data-tab]");
    record.active = tab?.dataset.tab === TAB_ID;
    record.anchor.setAttribute("aria-selected", String(record.active));
  };
  record.onNavKeydown = event => {
    if (event.target !== record.anchor || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    record.anchor.click();
  };
  record.onPanelEvent = async event => {
    const filterTarget = event.target.closest?.("[data-party-filter]");
    const filterEvent = event.type === "input" ? filterTarget?.dataset.partyFilter === "search" : event.type === "change";
    if (filterTarget && record.panel.contains(filterTarget) && filterEvent) {
      const filter = filterTarget.dataset.partyFilter;
      record.filters[filter] = filterTarget.value;
      if (filter === "displayMode") record.filters.compact = record.filters.displayMode === "compact";
      await renderPanel(record);
      return;
    }
    const sortTarget = event.target.closest?.("[data-party-action]");
    if (sortTarget && record.panel.contains(sortTarget) && sortTarget.dataset.partyAction === "toggleSortDir") {
      record.filters.sortDir = record.filters.sortDir === "asc" ? "desc" : "asc";
      await renderPanel(record);
      return;
    }
    const target = event.target.closest?.("[data-action]");
    if (!target || !record.panel.contains(target)) return;
    const action = target.dataset.action;
    const resolveItem = uuid => resolveItemDocument(uuid, record.documents);
    if (action === "openTracker") return openTracker();
    if (action === "openItem") return openItem(event, target, {resolveItem});
    if (action === "requestItem") return requestItem(event, target, {recipientId:record.recipientId});
    if (action === "useItem") return useItem(event, target, {resolveItem});
    if (action === "toggleReveal") return toggleReveal(event, target, {resolveItem});
  };
  nav.addEventListener("click", record.onNavClick);
  nav.addEventListener("keydown", record.onNavKeydown);
  panel.addEventListener("click", record.onPanelEvent);
  panel.addEventListener("change", record.onPanelEvent);
  panel.addEventListener("input", record.onPanelEvent);
  nav.append(anchor);
  container.append(panel);
  return record;
}

export async function renderPartySheetConsumables(sheet, html) {
  if (sheet?.actor?.type !== "party") return;
  const root = html?.[0] ?? html;
  const nav = root?.querySelector?.("form > nav");
  const container = root?.querySelector?.(".container");
  if (!nav || !container) return;
  let record = panels.get(sheet);
  if (!record || record.root !== root || record.nav !== nav || record.container !== container ||
      record.anchor.parentNode !== nav || record.panel.parentNode !== container) {
    const active = record?.active === true;
    const filters = record?.filters;
    if (record) detach(record);
    record = createRecord(sheet, root, nav, container, active, filters);
    panels.set(sheet, record);
    if (active) record.anchor.click();
  }
  try { await renderPanel(record); }
  catch (error) { console.warn(`${MODULE_ID} | Could not render Party sheet consumables`, error); }
}

export function closePartySheetConsumables(sheet) {
  const record = panels.get(sheet);
  if (!record) return;
  detach(record);
  panels.delete(sheet);
}

export function refreshOpenPartySheets({actor, item} = {}) {
  for (const record of panels.values()) {
    const members = membersOf(record.sheet);
    const relevant = !actor && !item
      ? true
      : item?.parent
        ? members.some(member => member.id === item.parent.id)
        : actor && (actor === record.sheet.actor || members.some(member => member === actor || member.id === actor.id));
    if (!relevant) continue;
    renderPanel(record).catch(error => console.warn(`${MODULE_ID} | Could not refresh Party sheet consumables`, error));
  }
}

export function registerPartySheetIntegration({openTracker:open = () => {}} = {}) {
  if (registered) return;
  registered = true;
  openTracker = open;
  Hooks.on("renderActorSheet", (sheet, html) => {
    renderPartySheetConsumables(sheet, html).catch(error => console.warn(`${MODULE_ID} | Party sheet integration failed`, error));
  });
  Hooks.on("closeActorSheet", closePartySheetConsumables);
}
