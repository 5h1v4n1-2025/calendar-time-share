const GOOGLE_API = "https://www.googleapis.com/calendar/v3";
const EXPECTED_EXTENSION_ID = "aagldpppmkgkknjndnkkgegigmahmfbd";
const CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15 * 1000;
const AUTH_TIMEOUT_MS = 30 * 1000;
const CALENDAR_WINDOW_WIDTH = 820;
const CALENDAR_WINDOW_HEIGHT = 700;

function isSupportedEmail(url = "") {
  return url.startsWith("https://mail.google.com/")
    || url.startsWith("https://outlook.office.com/")
    || url.startsWith("https://outlook.live.com/");
}

async function openCalendarWindow(sourceTab) {
  if (sourceTab?.id && isSupportedEmail(sourceTab.url)) {
    await chrome.storage.session.set({ emailTargetTabId: sourceTab.id });
  }

  const { calendarWindowId } = await chrome.storage.session.get("calendarWindowId");
  if (calendarWindowId) {
    try {
      await chrome.windows.update(calendarWindowId, { focused: true });
      return;
    } catch {
      await chrome.storage.session.remove("calendarWindowId");
    }
  }

  const window = await chrome.windows.create({
    url: chrome.runtime.getURL("popup.html"),
    type: "popup",
    width: CALENDAR_WINDOW_WIDTH,
    height: CALENDAR_WINDOW_HEIGHT,
    focused: true,
  });
  if (window.id) await chrome.storage.session.set({ calendarWindowId: window.id });
}

chrome.action.onClicked.addListener((tab) => {
  openCalendarWindow(tab).catch((error) => console.error("Could not open Calendar Time Share", error));
});

chrome.windows.onRemoved.addListener(async (windowId) => {
  const { calendarWindowId } = await chrome.storage.session.get("calendarWindowId");
  if (calendarWindowId === windowId) await chrome.storage.session.remove("calendarWindowId");
});

class ConnectionError extends Error {
  constructor(message, stage, details = {}) {
    super(message);
    this.name = "ConnectionError";
    this.stage = stage;
    Object.assign(this, details);
  }
}

function reportProgress(stage, message) {
  chrome.runtime.sendMessage({ type: "CONNECTION_PROGRESS", stage, message }).catch(() => {});
}

function validateConfiguration() {
  const manifest = chrome.runtime.getManifest();
  const clientId = manifest.oauth2?.client_id || "";
  const scopes = manifest.oauth2?.scopes || [];

  if (chrome.runtime.id !== EXPECTED_EXTENSION_ID) {
    throw new ConnectionError(
      `Extension ID mismatch. Chrome is running ${chrome.runtime.id}, but Google Cloud is configured for ${EXPECTED_EXTENSION_ID}.`,
      "preflight",
      { code: "EXTENSION_ID_MISMATCH" }
    );
  }
  if (!clientId.endsWith(".apps.googleusercontent.com")) {
    throw new ConnectionError("The OAuth client ID in manifest.json is missing or invalid.", "preflight", { code: "INVALID_CLIENT_ID" });
  }
  if (!scopes.includes("https://www.googleapis.com/auth/calendar.readonly")) {
    throw new ConnectionError("The Calendar read-only OAuth scope is missing from manifest.json.", "preflight", { code: "MISSING_SCOPE" });
  }
  return { clientId, scopes };
}

async function getToken(interactive = false) {
  reportProgress("oauth", interactive ? "Waiting for Google sign-in…" : "Checking Google authorization…");
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback) => (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      callback(value);
    };
    const succeed = finish(resolve);
    const fail = finish(reject);
    const timeout = setTimeout(() => {
      fail(new ConnectionError(
        "Google sign-in did not respond within 30 seconds. Check whether Chrome opened an authorization window.",
        "oauth",
        { code: "AUTH_TIMEOUT" }
      ));
    }, AUTH_TIMEOUT_MS);

    chrome.identity.getAuthToken({ interactive }, (result) => {
      const lastError = chrome.runtime.lastError;
      if (lastError) {
        fail(new ConnectionError(lastError.message, "oauth", { code: interactive ? "AUTH_FAILED" : "AUTH_REQUIRED" }));
        return;
      }
      const token = typeof result === "string" ? result : result?.token;
      if (!token) {
        fail(new ConnectionError("Google did not return an access token.", "oauth", { code: interactive ? "AUTH_FAILED" : "AUTH_REQUIRED" }));
        return;
      }
      succeed(token);
    });
  });
}

function removeCachedToken(token) {
  return new Promise((resolve) => chrome.identity.removeCachedAuthToken({ token }, resolve));
}

async function googleFetch(path, token, stage, retry = true) {
  let response;
  try {
    response = await fetch(`${GOOGLE_API}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw new ConnectionError("Google Calendar took too long to respond. Check your connection and try Refresh.", stage, { code: "API_TIMEOUT" });
    }
    throw new ConnectionError(error.message || "A network error prevented access to Google Calendar.", stage, { code: "NETWORK_ERROR" });
  }

  if (response.status === 401 && retry) {
    await removeCachedToken(token);
    return googleFetch(path, await getToken(false), stage, false);
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const reason = body.error?.errors?.[0]?.reason;
    throw new ConnectionError(body.error?.message || `Google Calendar returned ${response.status}.`, stage, {
      code: "API_ERROR",
      status: response.status,
      reason,
    });
  }
  return response.json();
}

function cacheKey(timeMin, timeMax, timeZone) {
  return `calendar:${timeMin}:${timeMax}:${timeZone}`;
}

async function getEvents({ timeMin, timeMax, timeZone = "America/Los_Angeles", force = false, interactive = false }) {
  reportProgress("preflight", "Checking extension configuration…");
  const configuration = validateConfiguration();
  const key = cacheKey(timeMin, timeMax, timeZone);
  if (!force) {
    const cached = (await chrome.storage.session.get(key))[key];
    if (cached?.expiresAt > Date.now()) {
      reportProgress("complete", "Loaded cached calendar events.");
      return cached.result;
    }
  }

  const token = await getToken(interactive);
  reportProgress("calendar-list", "Loading your calendar list…");
  const calendars = await googleFetch("/users/me/calendarList?minAccessRole=reader", token, "calendar-list");
  const visible = (calendars.items || []).filter((calendar) => calendar.selected !== false && !calendar.deleted);
  reportProgress("events", `Loading events from ${visible.length} calendar${visible.length === 1 ? "" : "s"}…`);

  const eventLists = await Promise.all(
    visible.map(async (calendar) => {
      const params = new URLSearchParams({
        timeMin,
        timeMax,
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "2500",
        timeZone,
      });
      const data = await googleFetch(`/calendars/${encodeURIComponent(calendar.id)}/events?${params}`, token, "events");
      return (data.items || [])
        .filter((event) => event.status !== "cancelled")
        .map((event) => ({
          id: `${calendar.id}:${event.id}`,
          title: event.summary || "Busy",
          start: event.start?.dateTime || event.start?.date,
          end: event.end?.dateTime || event.end?.date,
          allDay: Boolean(event.start?.date),
          color: calendar.backgroundColor || "#2563eb",
          calendar: calendar.summary,
        }));
    })
  );

  const result = { events: eventLists.flat(), calendars: visible.map(({ id, summary, backgroundColor }) => ({ id, summary, backgroundColor })) };
  await chrome.storage.session.set({ [key]: { expiresAt: Date.now() + CACHE_TTL_MS, result } });
  reportProgress("complete", `Loaded ${result.events.length} events.`);
  result.diagnostics = {
    stage: "complete",
    runtimeId: chrome.runtime.id,
    expectedExtensionId: EXPECTED_EXTENSION_ID,
    clientId: configuration.clientId,
    calendarCount: visible.length,
    eventCount: result.events.length,
  };
  return result;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "GET_EVENTS") {
    getEvents(message)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) => sendResponse({
        ok: false,
        error: error.message,
        stage: error.stage || "unknown",
        code: error.code || "UNKNOWN_ERROR",
        status: error.status,
        reason: error.reason,
        runtimeId: chrome.runtime.id,
        expectedExtensionId: EXPECTED_EXTENSION_ID,
        clientId: chrome.runtime.getManifest().oauth2?.client_id,
        needsAuth: error.code === "AUTH_REQUIRED",
      }));
    return true;
  }

  if (message.type === "SIGN_OUT") {
    getToken(false)
      .then(async (token) => {
        await removeCachedToken(token);
        await fetch(`https://accounts.google.com/o/oauth2/revoke?token=${encodeURIComponent(token)}`).catch(() => {});
        sendResponse({ ok: true });
      })
      .catch(() => sendResponse({ ok: true }));
    return true;
  }
});
