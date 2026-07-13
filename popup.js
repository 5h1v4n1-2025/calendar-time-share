const TIME_ZONES = {
  PT: "America/Los_Angeles",
  MT: "America/Denver",
  CT: "America/Chicago",
  ET: "America/New_York",
  AT: "America/Halifax",
  AKT: "America/Anchorage",
  HST: "Pacific/Honolulu",
  UTC: "Etc/UTC",
  UK: "Europe/London",
  CET: "Europe/Paris",
  IST: "Asia/Kolkata",
  GST: "Asia/Dubai",
  SGT: "Asia/Singapore",
  HKT: "Asia/Hong_Kong",
  JST: "Asia/Tokyo",
  KST: "Asia/Seoul",
  AET: "Australia/Sydney",
  NZT: "Pacific/Auckland",
};
const START_HOUR = 8;
const END_HOUR = 20;
const HOUR_HEIGHT = 48;
const selectionSessionId = crypto.randomUUID();

async function lockCalendarZoom() {
  const tab = await chrome.tabs.getCurrent();
  if (!tab?.id) return;
  await chrome.tabs.setZoom(tab.id, 1);
  await chrome.tabs.setZoomSettings(tab.id, { mode: "disabled" });
}

document.addEventListener("wheel", (event) => {
  if (event.ctrlKey || event.metaKey) event.preventDefault();
}, { passive: false });

document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && ["+", "=", "-", "0"].includes(event.key)) {
    event.preventDefault();
  }
});

lockCalendarZoom().catch(() => {});

const state = {
  weekStart: null,
  events: [],
  selections: [],
  dragging: null,
  snapMinutes: 15,
  timezoneKey: "PT",
  connecting: false,
  lastDiagnostic: null,
  claimExistingAvailability: false,
};

const el = Object.fromEntries(
  ["status", "calendar", "day-headings", "all-day-events", "time-labels", "days", "week-label", "previous", "next", "today", "refresh", "timezone", "slot-size", "selections", "clear", "copy", "toast"]
    .map((id) => [id, document.getElementById(id)])
);

function selectedZone() {
  return TIME_ZONES[state.timezoneKey];
}

function parts(date, timeZone = selectedZone()) {
  const entries = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(entries.map(({ type, value }) => [type, value]));
}

function zonedDate(year, month, day, hour = 0, minute = 0, timeZone = selectedZone()) {
  let guess = Date.UTC(year, month - 1, day, hour, minute);
  for (let i = 0; i < 3; i++) {
    const p = parts(new Date(guess), timeZone);
    const represented = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += Date.UTC(year, month - 1, day, hour, minute) - represented;
  }
  return new Date(guess);
}

function startOfWeek(date) {
  const p = parts(date);
  const noon = zonedDate(+p.year, +p.month, +p.day, 12);
  const dayIndex = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(new Intl.DateTimeFormat("en-US", { timeZone: selectedZone(), weekday: "short" }).format(noon));
  noon.setUTCDate(noon.getUTCDate() - dayIndex);
  const result = parts(noon);
  return zonedDate(+result.year, +result.month, +result.day);
}

function addDays(date, count) {
  const p = parts(date);
  const noon = zonedDate(+p.year, +p.month, +p.day, 12);
  noon.setUTCDate(noon.getUTCDate() + count);
  const next = parts(noon);
  return zonedDate(+next.year, +next.month, +next.day);
}

function dayKey(date) {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

function timeOnDay(day, minutes) {
  const p = parts(day);
  return zonedDate(+p.year, +p.month, +p.day, Math.floor(minutes / 60), minutes % 60);
}

function eventDate(value, allDay = false) {
  if (allDay && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return zonedDate(year, month, day);
  }
  return new Date(value);
}

function formatTime(date, timeZone) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(date);
  const hour = p.find((x) => x.type === "hour").value;
  const minute = p.find((x) => x.type === "minute").value;
  const period = p.find((x) => x.type === "dayPeriod").value;
  return minute === "00" ? `${hour} ${period}` : `${hour}:${minute} ${period}`;
}

function formatSlot({ start, end }) {
  const primaryKey = state.timezoneKey;
  const secondaryKey = primaryKey === "ET" ? "PT" : "ET";
  const primaryZone = TIME_ZONES[primaryKey];
  const secondaryZone = TIME_ZONES[secondaryKey];
  const date = new Intl.DateTimeFormat("en-US", { timeZone: primaryZone, weekday: "long", month: "long", day: "numeric" }).format(start);
  return `${date}, ${formatTime(start, primaryZone)} to ${formatTime(end, primaryZone)} ${primaryKey} (${formatTime(start, secondaryZone)}–${formatTime(end, secondaryZone)} ${secondaryKey})`;
}

function parseClock(label) {
  const match = label.match(/^(\d{1,2})(?::(\d{2}))? (AM|PM)$/i);
  if (!match) return null;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === "PM") hour += 12;
  return { hour, minute: Number(match[2] || 0) };
}

function parseSlotLine(line) {
  const match = line.trim().match(/^(?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday), ([A-Za-z]+) (\d{1,2}), (\d{1,2}(?::\d{2})? (?:AM|PM)) to (\d{1,2}(?::\d{2})? (?:AM|PM)) ([A-Z]+) \(/i);
  if (!match || !Object.hasOwn(TIME_ZONES, match[5].toUpperCase())) return null;
  const month = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    .findIndex((name) => name.toLowerCase() === match[1].toLowerCase()) + 1;
  const startClock = parseClock(match[3]);
  const endClock = parseClock(match[4]);
  if (!month || !startClock || !endClock) return null;

  const zone = TIME_ZONES[match[5].toUpperCase()];
  const referenceYear = Number(parts(state.weekStart).year);
  const candidates = [referenceYear - 1, referenceYear, referenceYear + 1].map((year) => {
    const start = zonedDate(year, month, Number(match[2]), startClock.hour, startClock.minute, zone);
    const end = zonedDate(year, month, Number(match[2]), endClock.hour, endClock.minute, zone);
    return { start, end };
  });
  const slot = candidates.sort((a, b) => Math.abs(a.start - state.weekStart) - Math.abs(b.start - state.weekStart))[0];
  return slot.end > slot.start ? slot : null;
}

function slotsFromAvailability(entries = []) {
  const slots = [];
  for (const entry of entries) {
    const stored = (entry.slots || []).map(({ start, end }) => ({ start: new Date(start), end: new Date(end) }))
      .filter(({ start, end }) => !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end > start);
    if (stored.length) slots.push(...stored);
    else slots.push(...String(entry.text || "").split("\n").map(parseSlotLine).filter(Boolean));
  }
  return [...new Map(slots.map((slot) => [`${slot.start.toISOString()}:${slot.end.toISOString()}`, slot])).values()];
}

function weekRange() {
  return { timeMin: state.weekStart.toISOString(), timeMax: addDays(state.weekStart, 7).toISOString() };
}

function showConnectCard() {
  state.connecting = false;
  el.status.hidden = false;
  el.status.className = "status";
  el.calendar.hidden = true;
  const card = document.createElement("div");
  card.className = "connect-card";
  const message = document.createElement("p");
  message.textContent = "Connect your Google account to display your calendars. Access is read-only.";
  const connect = document.createElement("button");
  connect.className = "primary";
  connect.textContent = "Connect Google Calendar";
  connect.addEventListener("click", () => loadEvents({ force: true, interactive: true }));
  card.append(message, connect);
  el.status.replaceChildren(card);
}

async function loadEvents({ force = false, interactive = false } = {}) {
  state.connecting = true;
  el.status.hidden = false;
  el.status.className = "status";
  el.status.textContent = "Connecting to Google Calendar…";
  el.calendar.hidden = true;
  const slowMessage = setTimeout(() => {
    el.status.textContent = "Still connecting… Check for a Google sign-in window, or try Refresh.";
  }, 5000);
  let response;
  try {
    response = await Promise.race([
      chrome.runtime.sendMessage({ type: "GET_EVENTS", timeZone: selectedZone(), force, interactive, ...weekRange() }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Connection timed out. Click Refresh to try again.")), 35_000)),
    ]);
  } catch (error) {
    response = { ok: false, error: error?.message || "The extension service worker did not respond." };
  } finally {
    clearTimeout(slowMessage);
  }
  state.connecting = false;
  if (response?.needsAuth) {
    await chrome.storage.local.remove("calendarAuthorized");
    showConnectCard();
    return;
  }
  if (!response?.ok) {
    el.status.className = "status error";
    const diagnostic = {
      time: new Date().toISOString(),
      extensionVersion: chrome.runtime.getManifest().version,
      stage: response?.stage || "unknown",
      code: response?.code || "UNKNOWN_ERROR",
      message: response?.error || "Could not load Google Calendar.",
      httpStatus: response?.status || null,
      apiReason: response?.reason || null,
      runtimeExtensionId: response?.runtimeId || chrome.runtime.id,
      expectedExtensionId: response?.expectedExtensionId || "aagldpppmkgkknjndnkkgegigmahmfbd",
      oauthClientId: response?.clientId || chrome.runtime.getManifest().oauth2?.client_id,
    };
    state.lastDiagnostic = diagnostic;
    const wrapper = document.createElement("div");
    wrapper.className = "error-card";
    const message = document.createElement("p");
    message.textContent = diagnostic.message;
    const stage = document.createElement("p");
    stage.className = "diagnostic-stage";
    stage.textContent = `Failed at: ${diagnostic.stage} · ${diagnostic.code}`;
    const hint = document.createElement("p");
    hint.textContent = diagnostic.stage === "oauth"
      ? "Check that the Google Cloud client type is Chrome Extension, its Application ID matches the runtime extension ID below, and your Google account is an allowed test user."
      : diagnostic.stage === "calendar-list" || diagnostic.stage === "events"
        ? "OAuth succeeded. Check that Google Calendar API is enabled in the same Cloud project and that your account is allowed to use it."
        : "Reload the extension on chrome://extensions, then try again.";
    const copy = document.createElement("button");
    copy.className = "secondary";
    copy.textContent = "Copy diagnostics";
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(JSON.stringify(diagnostic, null, 2));
      toast("Diagnostics copied");
    });
    wrapper.append(message, stage, hint, copy);
    el.status.replaceChildren(wrapper);
    return;
  }
  state.events = response.events;
  await chrome.storage.local.set({ calendarAuthorized: true });
  el.status.hidden = true;
  el.calendar.hidden = false;
  renderCalendar();
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== "CONNECTION_PROGRESS" || !state.connecting) return;
  el.status.textContent = message.message;
});

let weekSwipeDistance = 0;
let weekSwipeReset;
let lastWeekSwipeAt = 0;

el.calendar.addEventListener("wheel", (event) => {
  if (event.ctrlKey || event.metaKey) return;
  if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.2) return;

  weekSwipeDistance += event.deltaX;
  clearTimeout(weekSwipeReset);
  weekSwipeReset = setTimeout(() => { weekSwipeDistance = 0; }, 180);

  if (Math.abs(weekSwipeDistance) < 80 || Date.now() - lastWeekSwipeAt < 600) return;
  event.preventDefault();
  lastWeekSwipeAt = Date.now();
  state.weekStart = addDays(state.weekStart, weekSwipeDistance > 0 ? 7 : -7);
  weekSwipeDistance = 0;
  loadEvents();
}, { passive: false });

function renderCalendar() {
  const lastDay = addDays(state.weekStart, 6);
  el["week-label"].textContent = new Intl.DateTimeFormat("en-US", { timeZone: selectedZone(), month: "short", day: "numeric" }).format(state.weekStart)
    + " – " + new Intl.DateTimeFormat("en-US", { timeZone: selectedZone(), month: "short", day: "numeric", year: "numeric" }).format(lastDay);
  el["day-headings"].replaceChildren();
  el["all-day-events"].replaceChildren();
  el["time-labels"].replaceChildren();
  el.days.replaceChildren();

  for (let hour = START_HOUR; hour <= END_HOUR; hour++) {
    const label = document.createElement("span");
    label.className = "time-label";
    label.style.top = `${(hour - START_HOUR) * HOUR_HEIGHT}px`;
    label.textContent = formatTime(timeOnDay(state.weekStart, hour * 60), selectedZone());
    el["time-labels"].append(label);
  }

  for (let index = 0; index < 7; index++) {
    const day = addDays(state.weekStart, index);
    const heading = document.createElement("div");
    heading.className = `day-heading${dayKey(day) === dayKey(new Date()) ? " today" : ""}`;
    heading.innerHTML = `${new Intl.DateTimeFormat("en-US", { timeZone: selectedZone(), weekday: "short" }).format(day)}<b>${parts(day).day}</b>`;
    el["day-headings"].append(heading);

    const allDayCell = document.createElement("div");
    allDayCell.className = "all-day-cell";
    const dayEnd = addDays(day, 1);
    const spanningEvents = state.events.filter((event) => {
      const start = eventDate(event.start, event.allDay);
      const end = eventDate(event.end, event.allDay);
      const spansDates = event.allDay || dayKey(start) !== dayKey(new Date(end.getTime() - 1));
      return spansDates && start < dayEnd && end > day;
    });
    if (spanningEvents.length) {
      const item = document.createElement("div");
      item.className = "all-day-event";
      item.style.setProperty("--event-color", spanningEvents[0].color);
      item.textContent = spanningEvents.length === 1 ? spanningEvents[0].title : `${spanningEvents[0].title} +${spanningEvents.length - 1}`;
      item.title = spanningEvents.map((event) => `${event.title} · ${event.calendar}`).join("\n");
      allDayCell.append(item);
    }
    el["all-day-events"].append(allDayCell);

    const column = document.createElement("div");
    column.className = "day";
    column.dataset.index = index;
    column.addEventListener("pointerdown", beginSelection);
    column.addEventListener("pointermove", moveSelection);
    column.addEventListener("pointerup", endSelection);
    column.addEventListener("pointercancel", cancelSelection);
    renderDayItems(column, day);
    el.days.append(column);
  }
}

function minutesInSelectedZone(date) {
  const p = parts(date);
  return +p.hour * 60 + +p.minute;
}

function renderDayItems(column, day) {
  const key = dayKey(day);
  for (const event of state.events) {
    if (event.allDay || dayKey(new Date(event.start)) !== key) continue;
    const start = Math.max(START_HOUR * 60, minutesInSelectedZone(new Date(event.start)));
    const end = Math.min(END_HOUR * 60, minutesInSelectedZone(new Date(event.end)));
    if (end <= start) continue;
    const block = document.createElement("div");
    block.className = "event";
    block.style.cssText = `--event-color:${event.color};top:${(start - START_HOUR * 60) / 60 * HOUR_HEIGHT}px;height:${Math.max(14, (end - start) / 60 * HOUR_HEIGHT)}px`;
    block.title = `${event.title} · ${event.calendar}`;
    block.innerHTML = `<div class="event-title"></div><div>${formatTime(new Date(event.start), selectedZone())}</div>`;
    block.firstElementChild.textContent = event.title;
    column.append(block);
  }

  state.selections.filter((slot) => dayKey(slot.start) === key).forEach((slot) => column.append(makeSelectionBlock(slot)));
}

function makeSelectionBlock(slot, draft = false) {
  const start = minutesInSelectedZone(slot.start);
  const end = minutesInSelectedZone(slot.end);
  const block = document.createElement("div");
  block.className = "selection-block";
  if (draft) block.dataset.draft = "true";
  block.style.top = `${(start - START_HOUR * 60) / 60 * HOUR_HEIGHT}px`;
  block.style.height = `${Math.max(12, (end - start) / 60 * HOUR_HEIGHT)}px`;
  block.textContent = `${formatTime(slot.start, selectedZone())}–${formatTime(slot.end, selectedZone())}`;
  return block;
}

function pointerMinutes(event, column) {
  const rect = column.getBoundingClientRect();
  const raw = (event.clientY - rect.top) / HOUR_HEIGHT * 60 + START_HOUR * 60;
  return Math.min(END_HOUR * 60, Math.max(START_HOUR * 60, Math.round(raw / state.snapMinutes) * state.snapMinutes));
}

function beginSelection(event) {
  if (event.button !== 0) return;
  const day = addDays(state.weekStart, +event.currentTarget.dataset.index);
  const anchor = pointerMinutes(event, event.currentTarget);
  const replaceIndex = state.selections.findIndex((slot) => (
    dayKey(slot.start) === dayKey(day)
    && anchor >= minutesInSelectedZone(slot.start)
    && anchor < minutesInSelectedZone(slot.end)
  ));
  state.dragging = {
    column: event.currentTarget,
    day,
    anchor,
    current: Math.min(anchor + state.snapMinutes, END_HOUR * 60),
    replaceIndex,
  };
  event.currentTarget.setPointerCapture(event.pointerId);
  drawDraft();
}

function moveSelection(event) {
  if (!state.dragging || state.dragging.column !== event.currentTarget) return;
  state.dragging.current = pointerMinutes(event, event.currentTarget);
  drawDraft();
}

function drawDraft() {
  state.dragging.column.querySelector('[data-draft="true"]')?.remove();
  let start = Math.min(state.dragging.anchor, state.dragging.current);
  let end = Math.max(state.dragging.anchor, state.dragging.current);
  if (start === end) end = Math.min(end + state.snapMinutes, END_HOUR * 60);
  state.dragging.column.append(makeSelectionBlock({ start: timeOnDay(state.dragging.day, start), end: timeOnDay(state.dragging.day, end) }, true));
}

function endSelection(event) {
  if (!state.dragging) return;
  let start = Math.min(state.dragging.anchor, state.dragging.current);
  let end = Math.max(state.dragging.anchor, state.dragging.current);
  if (start === end) end = Math.min(end + state.snapMinutes, END_HOUR * 60);
  if (end > start) {
    const slot = { start: timeOnDay(state.dragging.day, start), end: timeOnDay(state.dragging.day, end) };
    if (state.dragging.replaceIndex >= 0) state.selections.splice(state.dragging.replaceIndex, 1, slot);
    else state.selections.push(slot);
  }
  state.dragging = null;
  renderCalendar();
  renderSelections();
  queueEmailSync();
}

function cancelSelection() {
  state.dragging = null;
  renderCalendar();
}

function renderSelections() {
  el.selections.replaceChildren();
  state.selections.sort((a, b) => a.start - b.start);
  if (!state.selections.length) {
    const empty = document.createElement("span");
    empty.className = "empty";
    empty.textContent = "No times selected yet";
    el.selections.append(empty);
  } else {
    state.selections.forEach((slot, index) => {
      const chip = document.createElement("span");
      chip.className = "chip";
      const label = document.createElement("span");
      label.textContent = formatSlot(slot);
      const remove = document.createElement("button");
      remove.setAttribute("aria-label", "Remove time");
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        state.selections.splice(index, 1);
        renderCalendar();
        renderSelections();
        queueEmailSync();
      });
      chip.append(label, remove);
      el.selections.append(chip);
    });
  }
  el.copy.disabled = !state.selections.length;
}

function selectedText() {
  return state.selections.map(formatSlot).join("\n");
}

function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add("show");
  setTimeout(() => el.toast.classList.remove("show"), 1800);
}

async function copyText() {
  await navigator.clipboard.writeText(selectedText());
  toast("Copied to clipboard");
}

async function emailCandidateIds() {
  const { emailTargetTabId } = await chrome.storage.session.get("emailTargetTabId");
  const activeTabs = await chrome.tabs.query({ active: true });
  return [...new Set([emailTargetTabId, ...activeTabs.map((tab) => tab.id)].filter(Boolean))];
}

async function sendEmailMessage(tabId, message) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, message);
    if (response !== undefined) return response;
  } catch {
    // Reinject below when the page has no current content-script connection.
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  return chrome.tabs.sendMessage(tabId, message);
}

async function restoreSelectionsFromEmail() {
  for (const tabId of await emailCandidateIds()) {
    try {
      const response = await sendEmailMessage(tabId, { type: "GET_AVAILABILITY" });
      if (!response?.ok) continue;
      await chrome.storage.session.set({ emailTargetTabId: tabId });
      const restored = slotsFromAvailability(response.entries);
      if (restored.length) {
        state.selections = restored;
        state.claimExistingAvailability = true;
        state.weekStart = startOfWeek(restored[0].start);
      }
      return;
    } catch {
      // Try the next active tab; non-email tabs cannot receive this message.
    }
  }
}

async function syncEmailAvailability(text, slots, timezoneKey, replaceAll) {
  const candidateIds = await emailCandidateIds();
  let lastError;

  for (const tabId of candidateIds) {
    try {
      const response = await sendEmailMessage(tabId, {
        type: "SYNC_AVAILABILITY",
        text,
        sessionId: selectionSessionId,
        slots,
        timezoneKey,
        replaceAll,
      });
      if (response?.ok) {
        await chrome.storage.session.set({ emailTargetTabId: tabId });
        state.claimExistingAvailability = false;
        return;
      }
      lastError = new Error(response?.error || "No open email draft was found in that tab.");
    } catch (error) {
      lastError = error;
    }
  }

  throw new Error(lastError?.message || "Open an email draft, then click the extension button again.");
}

let emailSyncQueue = Promise.resolve();

function queueEmailSync() {
  const text = selectedText();
  const slots = state.selections.map(({ start, end }) => ({ start: start.toISOString(), end: end.toISOString() }));
  const timezoneKey = state.timezoneKey;
  const replaceAll = state.claimExistingAvailability;
  emailSyncQueue = emailSyncQueue
    .catch(() => {})
    .then(() => syncEmailAvailability(text, slots, timezoneKey, replaceAll))
    .then(() => toast(text ? "Email updated" : "Removed from email"))
    .catch((error) => toast(error?.message || "Open an email draft before selecting times."));
}

el.previous.addEventListener("click", () => { state.weekStart = addDays(state.weekStart, -7); loadEvents(); });
el.next.addEventListener("click", () => { state.weekStart = addDays(state.weekStart, 7); loadEvents(); });
el.today.addEventListener("click", () => { state.weekStart = startOfWeek(new Date()); loadEvents(); });
el.refresh.addEventListener("click", () => loadEvents({ force: true, interactive: true }));
el.timezone.addEventListener("change", async (event) => {
  state.timezoneKey = event.target.value;
  state.weekStart = startOfWeek(new Date());
  await chrome.storage.local.set({ timezoneKey: state.timezoneKey });
  await loadEvents();
  renderSelections();
  queueEmailSync();
  toast(`Calendar now shown in ${state.timezoneKey}`);
});
el["slot-size"].addEventListener("change", async (event) => {
  state.snapMinutes = Number(event.target.value);
  await chrome.storage.local.set({ snapMinutes: state.snapMinutes });
  toast(`Dragging now snaps to ${state.snapMinutes}-minute slots`);
});
el.clear.addEventListener("click", () => { state.selections = []; renderCalendar(); renderSelections(); queueEmailSync(); });
el.copy.addEventListener("click", copyText);

async function initialize() {
  const saved = await chrome.storage.local.get(["snapMinutes", "timezoneKey", "calendarAuthorized"]);
  if (saved.snapMinutes === 15 || saved.snapMinutes === 30) state.snapMinutes = saved.snapMinutes;
  if (Object.hasOwn(TIME_ZONES, saved.timezoneKey)) state.timezoneKey = saved.timezoneKey;
  state.weekStart = startOfWeek(new Date());
  el["slot-size"].value = String(state.snapMinutes);
  el.timezone.value = state.timezoneKey;
  await restoreSelectionsFromEmail();
  if (saved.calendarAuthorized) await loadEvents();
  else showConnectCard();
  renderSelections();
}

initialize();
