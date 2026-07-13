const availabilityByTextControl = new WeakMap();
const AVAILABILITY_SELECTOR = '[data-calendar-time-share="availability"]';

function findComposeTarget() {
  const selectors = [
    // Gmail message body.
    'div[role="textbox"][contenteditable="true"][aria-label*="Message Body"]',
    'div[role="textbox"][contenteditable="true"][aria-label*="Message body"]',
    // Outlook message body.
    'div[contenteditable="true"][aria-label*="Message body"]',
    'div[contenteditable="true"][data-lexical-editor="true"]',
    // Safe fallback for other compose implementations on supported hosts.
    'div[contenteditable="true"][role="textbox"]',
    'textarea',
  ];

  const candidates = selectors.flatMap((selector) => [...document.querySelectorAll(selector)]);
  return candidates.filter((element) => element.offsetParent !== null).at(-1) || null;
}

function dispatchInput(target, text) {
  target.dispatchEvent(new InputEvent("input", {
    bubbles: true,
    inputType: text ? "insertText" : "deleteContentBackward",
    data: text || null,
  }));
}

function textSessions(target) {
  let sessions = availabilityByTextControl.get(target);
  if (!sessions) {
    sessions = new Map();
    availabilityByTextControl.set(target, sessions);
  }
  return sessions;
}

function syncTextControl(target, text, sessionId, slots, timezoneKey, replaceAll) {
  const sessions = textSessions(target);
  if (replaceAll) {
    for (const entry of sessions.values()) {
      const existingText = typeof entry === "string" ? entry : entry.text;
      const index = existingText ? target.value.indexOf(existingText) : -1;
      if (index >= 0) target.setRangeText("", index, index + existingText.length, "end");
    }
    sessions.clear();
  }

  const previousEntry = sessions.get(sessionId);
  const previous = typeof previousEntry === "string" ? previousEntry : previousEntry?.text;
  const previousIndex = previous ? target.value.indexOf(previous) : -1;

  if (!text) {
    if (previousIndex >= 0) target.setRangeText("", previousIndex, previousIndex + previous.length, "end");
    sessions.delete(sessionId);
    dispatchInput(target, "");
    return;
  }

  if (previousIndex >= 0) {
    target.setRangeText(text, previousIndex, previousIndex + previous.length, "end");
  } else {
    const start = target.selectionStart ?? target.value.length;
    const prefix = target.value && start > 0 && target.value[start - 1] !== "\n" ? "\n" : "";
    target.setRangeText(`${prefix}${text}`, start, target.selectionEnd ?? start, "end");
  }
  sessions.set(sessionId, { text, slots, timezoneKey });
  dispatchInput(target, text);
}

function fillAvailabilityBlock(block, text) {
  const nodes = [];
  text.split("\n").forEach((line, index) => {
    if (index) nodes.push(document.createElement("br"));
    nodes.push(document.createTextNode(line));
  });
  block.replaceChildren(...nodes);
}

function findAvailabilityBlock(target, sessionId) {
  return [...target.querySelectorAll(AVAILABILITY_SELECTOR)]
    .find((candidate) => candidate.dataset.calendarTimeShareSession === sessionId) || null;
}

function syncContentEditable(target, text, sessionId, slots, timezoneKey, replaceAll) {
  if (replaceAll) target.querySelectorAll(AVAILABILITY_SELECTOR).forEach((candidate) => candidate.remove());
  let block = findAvailabilityBlock(target, sessionId);

  if (!text) {
    block?.remove();
    dispatchInput(target, "");
    return;
  }

  if (!block) {
    block = document.createElement("div");
    block.dataset.calendarTimeShare = "availability";
    block.dataset.calendarTimeShareSession = sessionId;

    const selection = window.getSelection();
    if (selection?.rangeCount && target.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(block);
      range.setStartAfter(block);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    } else {
      target.append(block);
    }
  }

  block.dataset.calendarTimeShareSlots = JSON.stringify(slots || []);
  block.dataset.calendarTimeShareTimezone = timezoneKey || "PT";
  fillAvailabilityBlock(block, text);
  dispatchInput(target, text);
}

function syncAvailability(target, text, sessionId, slots, timezoneKey, replaceAll) {
  target.focus();
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    syncTextControl(target, text, sessionId, slots, timezoneKey, replaceAll);
  } else {
    syncContentEditable(target, text, sessionId, slots, timezoneKey, replaceAll);
  }
}

function readAvailability(target) {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const sessions = textSessions(target);
    return [...sessions.values()].map((entry) => (
      typeof entry === "string" ? { text: entry, slots: [] } : entry
    ));
  }

  return [...target.querySelectorAll(AVAILABILITY_SELECTOR)].map((block) => {
    let slots = [];
    try {
      slots = JSON.parse(block.dataset.calendarTimeShareSlots || "[]");
    } catch {
      slots = [];
    }
    return {
      text: block.innerText || block.textContent || "",
      slots,
      timezoneKey: block.dataset.calendarTimeShareTimezone || null,
    };
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== "SYNC_AVAILABILITY" && message.type !== "GET_AVAILABILITY") return;
  const target = findComposeTarget();
  if (!target) {
    sendResponse({ ok: false, error: "Open an email draft before selecting times." });
    return;
  }
  if (message.type === "GET_AVAILABILITY") {
    sendResponse({ ok: true, entries: readAvailability(target) });
    return;
  }
  syncAvailability(
    target,
    message.text,
    message.sessionId || "legacy",
    message.slots || [],
    message.timezoneKey,
    Boolean(message.replaceAll)
  );
  sendResponse({ ok: true });
});
