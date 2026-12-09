import { drawSignal } from "./signal.js";
import { parseServiceConfig } from "./service-config.js";

const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const paths = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M19.5 14A8.5 8.5 0 0 1 10 3.5a8.7 8.7 0 1 0 9.5 10.5Z"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  pause: '<path d="M9 5v14m6-14v14"/>',
  bars: '<path d="M4 17v-4m5 4V8m5 9V4m5 13v-7"/>',

  layout:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  server:
    '<rect x="3" y="3.5" width="18" height="7" rx="2"/><rect x="3" y="13.5" width="18" height="7" rx="2"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6"/>',
  activity: '<path d="M2 12h4l3-8 5 16 3-8h5"/>',
  plug: '<path d="M8 3v6m8-6v6M6 9h12v3a6 6 0 0 1-12 0V9Zm6 9v4"/>',
  terminal: '<path d="m5 7 5 5-5 5m8 0h6"/>',
  logout:
    '<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m4-12 4 4-4 4m-6-4h10"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  arrowRight: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  radar:
    '<path d="M20.3 9a9 9 0 1 1-5.1-5.3M16.7 10a5 5 0 1 1-3.2-2.8m-1.5 5 8-8"/><circle cx="12" cy="12" r="1"/>',
  route:
    '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h8a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h8"/>',
  network:
    '<rect x="9" y="2" width="6" height="5" rx="1"/><path d="M12 7v4M5 15v-4h14v4"/><rect x="2" y="16" width="6" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/>',
  link: '<path d="m10 13 4-4m-5 6-2 2a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 7a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-2 2"/>',
  monitor:
    '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v4m-5 0h10"/>',
  edit: '<path d="m15 5 4 4M4 20l4.8-1 11-11a2.8 2.8 0 0 0-4-4l-11 11z"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  warning: '<path d="m12 3 10 17H2zM12 9v5m0 3h.01"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  keys: '<circle cx="8" cy="9" r="5"/><path d="m12 12 8 8m-5-5 3-3m0 6 3-3"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="2.7"/>',
};
function icon(name) {
  return `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24">${paths[name] || ""}</svg>`;
}
document
  .querySelectorAll("[data-icon]")
  .forEach((el) => (el.outerHTML = icon(el.dataset.icon)));

function toast(message) {
  const t = $("#toast");
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2800);
}
async function copy(text, success) {
  try {
    if (navigator.clipboard && window.isSecureContext)
      await navigator.clipboard.writeText(text);
    else {
      const field = document.createElement("textarea");
      field.value = text;
      (dialog.open ? dialog : document.body).append(field);
      field.select();
      const ok = document.execCommand("copy");
      field.remove();
      if (!ok) throw Error();
    }
    toast(success);
  } catch {
    toast("Clipboard unavailable. Select the text and copy it manually.");
  }
}
const titles = {
  overview: "Routing desk",
  builders: "Builder pool",
  activity: "Activity log",
  connection: "Connection",
};
const statusInfo = {
  idle: ["Ready", "check"],
  busy: ["Working", "bars"],
  offline: ["Offline", "pause"],
  auth: ["Key rejected", "keys"],
  invalid: ["Invalid response", "warning"],
  checking: ["Checking", "clock"],
};
const eventTypes = {
  system: ["System", "terminal"],
  builder: ["Pairing", "plug"],
  route: ["Dispatch", "route"],
  warning: ["Warning", "warning"],
};
const cmd = "docker compose exec relay /signtools-relay admin-key";
const dialog = $("#dialog");
const isOnline = (b) => b.status === "idle" || b.status === "busy";
const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
let data = null,
  page = "",
  relayKey = "",
  showKey = false,
  search = "",
  filter = "all",
  activityFilter = "all";
let editing = null,
  discovered = [],
  stopScan,
  saveController,
  toastTimer;
let source,
  retryTimer,
  stallTimer,
  revision = 0,
  session = 0,
  lastUpdate = 0,
  link = "connecting";

async function api(path, method = "GET", body, signal) {
  const epoch = session;
  const opts = { method, credentials: "same-origin", signal };
  if (body !== undefined) {
    opts.headers = { "Content-Type": "application/json" };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch("/api/" + path, opts);
  if (!res.ok) {
    if (res.status === 401 && path !== "login" && epoch === session)
      lockConsole();
    if (res.status === 422) {
      const { status } = await res.json();
      const messages = {
        auth: "The builder rejected this key. Copy its current key and try again.",
        invalid: "This endpoint did not return a SignTools builder status.",
        offline:
          "The relay could not reach this builder. Check its listening address and port, then retry.",
      };
      const err = Error(messages[status] || "Could not verify this builder.");
      err.builderStatus = status;
      throw err;
    }
    const error = Error(
      (await res.text()).trim() || "The relay could not complete this request.",
    );
    error.status = res.status;
    throw error;
  }
  return res.status === 204 ? null : res.json();
}
function applyTheme() {
  const dark = document.documentElement.dataset.theme === "dark";
  const label = "Switch to " + (dark ? "light" : "dark") + " mode";
  const b = $("#theme-toggle");
  b.setAttribute("aria-label", label);
  b.title = label;
  b.innerHTML =
    icon(dark ? "sun" : "moon") +
    "<span>" +
    (dark ? "Light" : "Dark") +
    "</span>";
  document.querySelector('meta[name="theme-color"]').content = dark
    ? "#1c1d1b"
    : "#f5f0e3";
}
applyTheme();
function endpoint() {
  try {
    return (
      localStorage.getItem("signtools-relay.endpoint") ||
      data?.publicURL ||
      location.origin
    );
  } catch {
    return data?.publicURL || location.origin;
  }
}
function draw(canvas) {
  drawSignal(
    canvas,
    data?.builders.filter(isOnline).length || 0,
    data?.builders.length || 0,
  );
}
const resize = new ResizeObserver((entries) =>
  entries.forEach(({ target }) => draw(target)),
);
resize.observe($(".poster-art canvas"));
function lockConsole() {
  source?.close();
  source = null;
  clearTimeout(retryTimer);
  clearTimeout(stallTimer);
  retryTimer = null;
  session++;
  data = null;
  page = "";
  relayKey = "";
  showKey = false;
  link = "connecting";
  stopDialogWork();
  if (dialog.open) dialog.close();
  $("#nav").hidden = $("#lock").hidden = $("#workspace").hidden = true;
  $("#stream-notice").hidden = true;
  if ($("#dial")) resize.unobserve($("#dial"));
  $("#page").replaceChildren();
  $("#login").hidden = false;
  $("#console-key").value = "";
  $("#login-error").textContent = "";
}
function setLink(state) {
  const changed = link !== state;
  link = state;
  const notice = $("#stream-notice");
  notice.hidden = state === "live" || state === "connecting" || !data;
  if (!notice.hidden) {
    const stamp = new Date(lastUpdate).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    notice.innerHTML =
      icon(state === "lost" ? "warning" : "clock") +
      (state === "lost"
        ? "Connection interrupted. Reconnecting"
        : "Using periodic updates") +
      " · Last update " +
      esc(stamp);
  }
  if (changed && data) updateData();
}
function applySnapshot(next) {
  revision++;
  lastUpdate = Date.now();
  const first = !data;
  data = next;
  if (first) {
    $("#login").hidden = true;
    $("#workspace").hidden = $("#nav").hidden = $("#lock").hidden = false;
    navigate();
  } else updateData();
}
async function readState() {
  const epoch = session,
    received = revision;
  const snapshot = await api("state");
  if (epoch === session && received === revision) applySnapshot(snapshot);
}
function retry() {
  if (retryTimer || !data) return;
  retryTimer = setTimeout(
    async () => {
      retryTimer = null;
      const epoch = session;
      try {
        await readState();
        if (epoch !== session || link === "live") return;
        setLink("polling");
        if (!source || source.readyState === EventSource.CLOSED) startLive();
      } catch {
        if (epoch === session) setLink("lost");
      }
      if (data && link !== "live") retry();
    },
    link === "lost" ? 3000 : 8000,
  );
}
function startLive() {
  source?.close();
  source = null;
  clearTimeout(stallTimer);
  if (!("EventSource" in window)) {
    setLink("polling");
    retry();
    return;
  }
  const stream = new EventSource("/api/live");
  source = stream;
  // Some proxies buffer a healthy TCP connection without delivering events.
  function watchStream() {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (source !== stream) return;
      stream.close();
      source = null;
      setLink("lost");
      retry();
    }, 30000);
  }
  watchStream();
  stream.addEventListener("state", (ev) => {
    if (source !== stream) return;
    clearTimeout(retryTimer);
    retryTimer = null;
    watchStream();
    setLink("live");
    applySnapshot(JSON.parse(ev.data));
  });
  stream.onerror = () => {
    if (source !== stream) return;
    setLink("lost");
    retry();
  };
}
async function unlock() {
  try {
    await readState();
    if (data) startLive();
  } catch (err) {
    if (data) {
      setLink("lost");
      retry();
      return;
    }
    $("#login").hidden = false;
    if (err instanceof TypeError)
      $("#login-error").textContent =
        "The relay could not be reached. Check the connection and retry.";
    else if (err.status !== 401) $("#login-error").textContent = err.message;
  }
}
function actions() {
  return (
    '<div class="actions"><button class="btn" data-action="scan">' +
    icon("radar") +
    ' Discover builders</button><button class="btn primary" data-action="add">' +
    icon("plus") +
    " Pair builder</button></div>"
  );
}
function panelHead(title, href = "", count = false) {
  return (
    '<header class="panel-head"><h2>' +
    title +
    (count ? '<span class="count" id="pool-count"></span>' : "") +
    "</h2>" +
    (href
      ? '<a class="section-link" href="#' +
        href +
        '">View all ' +
        icon("arrowRight") +
        "</a>"
      : "") +
    "</header>"
  );
}
function poolPanel(full) {
  return `<section class="panel">${panelHead(full ? "Paired builders" : "Builder pool", full ? "" : "builders", true)}
    ${full ? `<div class="filter-bar"><label class="search-wrap">${icon("search")}<input type="search" id="builder-search" aria-label="Search builders" placeholder="Search builders" value="${esc(search)}"></label><select id="builder-filter" aria-label="Filter builder status"><option value="all">All statuses</option><option value="online">Online</option><option value="unavailable">Unavailable</option></select></div>` : ""}
    <div id="builder-list"></div><div id="check-time" class="pool-foot" hidden></div></section>`;
}
function activityPanel(full) {
  return `<section class="panel activity-panel">${panelHead(full ? "Events" : "Recent activity", full ? "" : "activity")}
    ${full ? '<div class="filter-bar"><select id="activity-filter" aria-label="Filter event type"><option value="all">All events</option><option value="route">Dispatches</option><option value="builder">Pairing</option><option value="warning">Warnings</option><option value="system">System</option></select></div>' : ""}
    <div id="event-list"></div></section>`;
}
function overview() {
  return `<section class="instrument"><div class="face paper">
    <div class="face-copy"><div class="eyebrow">${icon("route")} Relay status</div><h2 id="routing-title"></h2><p id="routing-desc"></p>
    <button class="endpoint" data-action="copy-url" title="Copy relay URL">${icon("link")}<span>${esc(endpoint())}</span>${icon("copy")}</button></div>
    <div class="face-art"><canvas id="dial" class="signal" role="img" aria-label="Builder availability dial"></canvas></div>
    </div><div class="metrics" id="metrics"></div></section>
    <div class="overview-columns">${poolPanel(false)}${activityPanel(false)}</div>`;
}
function connection() {
  return `<div class="config-grid"><section class="panel padded"><h2>Service configuration</h2><p class="intro">Merge this block into <code>signer-cfg.yml</code> on your SignTools host, then restart SignTools.</p>
    <label for="relay-url">Relay URL</label><input type="url" id="relay-url" value="${esc(endpoint())}" aria-describedby="url-hint" required>
    <p class="hint" id="url-hint">Use the relay host’s LAN address if SignTools runs on another machine.</p>
    <div class="codebox"><div class="codebox-head"><span>signer-cfg.yml</span><button data-action="show-key" id="key-toggle" class="text-btn">Show key</button></div><pre id="config-code"></pre></div>
    <button class="btn primary" data-action="copy-config">${icon("copy")} Copy configuration</button></section>
    <section class="panel padded"><h2>Signal path</h2><div id="path-list"></div><p class="hint">Each builder downloads and returns jobs directly to the SignTools <code>server_url</code>.</p></section></div>`;
}
function navigate() {
  if (!data) return;
  const dest = location.hash.slice(1);
  page = Object.hasOwn(titles, dest) ? dest : "overview";
  if (dialog.open) dialog.close();
  relayKey = "";
  showKey = false;
  if ($("#dial")) resize.unobserve($("#dial"));
  document.querySelectorAll("nav a").forEach((a) => {
    if (a.dataset.page === page) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.title = titles[page] + " · SignTools-Relay";
  const head =
    '<div class="page-head"><h1>' +
    titles[page] +
    "</h1>" +
    (["overview", "builders"].includes(page) ? actions() : "") +
    "</div>";
  $("#page").innerHTML =
    head +
    {
      overview,
      builders: () => poolPanel(true),
      activity: () => activityPanel(true),
      connection,
    }[page]();
  if (page === "builders") $("#builder-filter").value = filter;
  if (page === "activity") $("#activity-filter").value = activityFilter;
  if (page === "connection") updateCode();
  if (page === "overview") resize.observe($("#dial"));
  updateData();
  window.scrollTo(0, 0);
}
function metric(name, glyph, value, unit, detail) {
  return `<div class="metric"><div class="metric-mark">${icon(glyph)}</div><div><div class="metric-label">${name}</div><div class="metric-bottom"><strong>${value}</strong>${unit ? '<span class="metric-unit">' + unit + "</span>" : ""}<small>${detail}</small></div></div></div>`;
}
function empty(glyph, title, detail) {
  return (
    '<div class="empty"><span class="empty-icon">' +
    icon(glyph) +
    "</span><div><b>" +
    title +
    "</b><p>" +
    detail +
    "</p></div></div>"
  );
}
function replaceHTML(el, html) {
  if (el._lastHTML === html) return;
  const id = el.contains(document.activeElement)
    ? document.activeElement.dataset.id
    : null;
  el.innerHTML = html;
  el._lastHTML = html;
  if (id)
    Array.from(el.querySelectorAll("[data-id]"))
      .find((b) => b.dataset.id === id)
      ?.focus({ preventScroll: true });
}
function stamp(value, date = false) {
  const d = new Date(value);
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    ...(date ? { month: "short", day: "numeric" } : { second: "2-digit" }),
  });
}
function updatePool() {
  const all = data.builders;
  $("#pool-count").textContent = all.length;
  const latest = all.reduce(
    (time, b) => Math.max(time, Date.parse(b.checked) || 0),
    0,
  );
  const foot = $("#check-time");
  foot.hidden = !latest;
  if (latest) foot.textContent = "Last builder check · " + stamp(latest);
  const rows =
    page === "builders"
      ? all.filter(
          (b) =>
            (b.name + " " + b.url)
              .toLowerCase()
              .includes(search.toLowerCase()) &&
            (filter === "all" ||
              (filter === "online" ? isOnline(b) : !isOnline(b))),
        )
      : all.slice(0, 5);
  const contents = rows
    .map((b) => {
      const [status, glyph] = statusInfo[b.status] || statusInfo.checking;
      const checked =
        b.checked && !b.checked.startsWith("0001")
          ? "Last checked " + stamp(b.checked)
          : "Awaiting first check";
      return `<tr><td><div class="builder-cell"><span class="node">${icon("monitor")}</span><div><strong>${esc(b.name)}</strong><code>${esc(b.url)}</code></div></div></td>
      <td><span class="status ${esc(b.status)}" title="${esc(checked)}">${icon(glyph)}${esc(status)}</span></td>
      <td class="numeric jobs-col">${isOnline(b) ? b.active + b.pending : "—"}</td>
      <td class="numeric latency-col">${isOnline(b) ? (b.latency || "&lt;1") + " <small>ms</small>" : "—"}</td>
      <td><button class="row-tool" data-action="edit" data-id="${esc(b.id)}" aria-label="Edit ${esc(b.name)}" title="Edit builder">${icon("edit")}</button></td></tr>`;
    })
    .join("");
  replaceHTML(
    $("#builder-list"),
    rows.length
      ? '<table><thead><tr><th>Builder</th><th>Status</th><th class="jobs-col">Jobs</th><th class="latency-col">Latency</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
          contents +
          "</tbody></table>"
      : all.length
        ? empty(
            "search",
            "No matching builders",
            "Try a different name, address, or status.",
          )
        : empty(
            "plug",
            "No builders paired",
            "Discover a Mac on the network or paste its service configuration.",
          ),
  );
}
function updateEvents() {
  let events = data.events || [];
  if (page === "activity" && activityFilter !== "all")
    events = events.filter((e) => e.kind === activityFilter);
  if (page !== "activity") events = events.slice(0, 4);
  const html = events
    .map((e) => {
      const [type, glyph] = eventTypes[e.kind] || eventTypes.system;
      return `<div class="event-row"><span class="event-icon ${esc(e.kind)}">${icon(glyph)}</span><div class="event-body"><div class="event-meta"><span>${type}</span><time datetime="${esc(e.time)}" title="${esc(new Date(e.time).toLocaleString())}">${esc(stamp(e.time, true))}</time></div><div>${esc(e.message)}</div></div></div>`;
    })
    .join("");
  replaceHTML(
    $("#event-list"),
    html ||
      empty("clock", "No events yet", "Matching events will appear here."),
  );
}
function updateData() {
  if (!data) return;
  const all = data.builders,
    online = all.filter(isOnline);
  if (page === "overview") {
    const active = online.reduce((sum, b) => sum + b.active, 0),
      pending = online.reduce((sum, b) => sum + b.pending, 0);
    let title = "Ready to route",
      desc = "New signing jobs go to the least-loaded available builder.";
    if (link === "lost") {
      title = "Signal lost";
      desc = "Showing the last readings while the console reconnects.";
    } else if (!all.length) {
      title = "Standing by";
      desc = "Pair your first signing builder to bring the relay online.";
    } else if (!online.length) {
      const checking = all.some((b) => b.status === "checking");
      title = checking ? "Checking links" : "No route";
      desc = checking
        ? "Contacting paired builders for their first reading."
        : "Check the address, key, and availability of your paired builders.";
    } else if (active || pending) {
      title = active ? "Jobs in flight" : "Jobs queued";
      desc =
        plural(active, "active job") +
        " and " +
        plural(pending, "queued job") +
        " across the builder pool.";
    } else if (!data.settingsReceived) {
      title = "Awaiting setup";
      desc = "Builders are ready. Connect SignTools to send signing settings.";
    }
    $("#routing-title").textContent = title + ".";
    $("#routing-desc").textContent = desc;
    replaceHTML(
      $("#metrics"),
      metric(
        "Builders online",
        "server",
        online.length,
        "/ " + all.length,
        "paired",
      ) +
        metric("Active jobs", "bars", active, "", pending + " queued") +
        metric("Jobs routed", "route", data.routed, "", "since setup"),
    );
    const dial = $("#dial"),
      reading = online.length + "/" + all.length;
    if (dial.dataset.reading !== reading) {
      dial.dataset.reading = reading;
      dial.setAttribute(
        "aria-label",
        "Availability dial, " +
          online.length +
          " of " +
          all.length +
          " builders online",
      );
      draw(dial);
    }
  }
  if ($("#builder-list")) updatePool();
  if ($("#event-list")) updateEvents();
  if ($("#path-list")) {
    const pathRow = (glyph, title, detail) =>
      '<div class="path-row"><span>' +
      icon(glyph) +
      "</span><div><strong>" +
      title +
      "</strong><p>" +
      esc(detail) +
      "</p></div></div>";
    replaceHTML(
      $("#path-list"),
      pathRow(
        "keys",
        "SignTools",
        data.lastContact
          ? "Last authenticated request " + stamp(data.lastContact, true)
          : data.settingsReceived
            ? "Settings saved · Waiting for contact since restart"
            : "Waiting for the first authenticated request",
      ) +
        pathRow(
          "route",
          "SignTools-Relay",
          data.settingsReceived
            ? "Signing settings received"
            : "Waiting for signing settings",
        ) +
        pathRow(
          "server",
          "Builder pool",
          online.length + " of " + all.length + " paired builders available",
        ),
    );
  }
}
function stopDialogWork() {
  stopScan?.();
  stopScan = null;
  saveController?.abort();
  saveController = null;
}
function openDialog(title, glyph, body) {
  stopDialogWork();
  $("#dialog-title").textContent = title;
  $("#dialog-icon").innerHTML = icon(glyph);
  $("#dialog-body").innerHTML = body;
  if (!dialog.open) dialog.showModal();
  (
    dialog.querySelector("[autofocus]") || dialog.querySelector(".tool")
  ).focus();
}
function pairSwitch(paste) {
  return `<div class="pair-switch" role="group" aria-label="Pairing method"><button data-action="add" aria-pressed="${paste}">Paste config</button><button data-action="manual" aria-pressed="${!paste}">Enter manually</button></div>`;
}
function importForm() {
  editing = null;
  openDialog(
    "Pair a builder",
    "plug",
    pairSwitch(true) +
      `<p class="intro">Choose <b>Copy Service Config</b> on the builder Mac, then paste it here to review the connection.</p>
    <form id="import-form"><label for="service-config">Builder service configuration</label><textarea id="service-config" rows="6" maxlength="16384" spellcheck="false" autocomplete="off" placeholder="builder:&#10;  selfhosted:&#10;    …" required autofocus></textarea>
    <p class="error" id="form-error" role="alert"></p><div class="form-actions"><button class="btn primary" type="submit">Review connection ${icon("arrowRight")}</button></div></form>`,
  );
}
function builderForm(b = null, candidate = null) {
  editing = b;
  const name = b?.name || candidate?.name || "",
    url = b?.url || candidate?.url || "";
  const choices = candidate?.urls || [];
  openDialog(
    b ? "Edit builder" : "Pair a builder",
    "plug",
    `${!b && !candidate ? pairSwitch(false) : ""}
    <p class="intro">${b ? "Update the connection to this signing Mac." : "Verify the builder’s address and key before adding it to the pool."}</p>
    <form id="builder-form"><div class="field"><label for="builder-name">Builder name</label><input id="builder-name" required maxlength="100" placeholder="Mac Studio" value="${esc(name)}" ${candidate?.key || !name ? "autofocus" : ""}></div>
    <div class="field"><label for="builder-url">Builder URL</label><input type="url" id="builder-url" required placeholder="http://192.168.1.24:8090" value="${esc(url)}">${choices.length > 1 ? '<label class="hint" for="found-address">Advertised addresses</label><select id="found-address">' + choices.map((u) => "<option>" + esc(u) + "</option>").join("") + "</select>" : ""}</div>
    <div class="field"><label for="builder-key">Builder key</label><input type="password" id="builder-key" autocomplete="off" ${b ? "" : "required"} minlength="8" placeholder="${b ? "Leave blank to keep the current key" : "Paste the builder key"}" ${candidate && !candidate.key ? "autofocus" : ""}></div>
    <p class="error" role="alert" id="form-error"></p><div class="form-actions">${b ? '<button type="button" class="text-btn remove" data-action="remove">Remove builder</button>' : ""}
    <button class="btn primary" id="verify" type="submit">${icon("check")}${b ? "Verify & save" : "Verify & pair"}</button><button class="btn" id="save-offline" type="submit" hidden>Save offline</button></div></form>`,
  );
  if (candidate?.key) $("#builder-key").value = candidate.key;
}
function scan() {
  discovered = [];
  openDialog(
    "Discover builders",
    "radar",
    `<p class="intro">Looking for builders on the relay’s network${data.discoveryDomain ? " and in " + esc(data.discoveryDomain) : ""}. Opening this console on a builder Mac also lets the relay check that Mac directly over the LAN.</p>
    <div class="scan-readout" data-scanning="true"><span class="scan-antenna">${icon("radar")}</span><div><strong id="scan-status" role="status">Listening for builders…</strong><small id="scan-detail">Bonjour${data.discoveryDomain ? " + DNS SRV" : " service discovery"}</small></div></div>
    <div id="scan-results"></div><div id="scan-help" class="hint"></div>
    <div class="form-actions"><button class="btn" id="rescan" data-action="scan" hidden>Scan again</button><button class="btn primary" data-action="add">Paste config</button></div>`,
  );
  const results = $("#scan-results");
  function origin(address) {
    try {
      return new URL(address).origin;
    } catch {
      return address;
    }
  }
  function found(b) {
    const i = discovered.findIndex(
      (x) =>
        x.url === b.url ||
        (x.host &&
          x.host === b.host &&
          new URL(x.url).port === new URL(b.url).port),
    );
    if (i < 0) discovered.push(b);
    else discovered[i] = b;
    results.innerHTML = discovered
      .map((item, i) => {
        const addresses = item.urls || [item.url];
        const origins = addresses.map(origin);
        const paired = data.builders.some((b) =>
          origins.includes(origin(b.url)),
        );
        return `<div class="found-row"><div><strong>${esc(item.name)}</strong><code>${esc(item.url)}</code><small>${esc([item.source || "Bonjour", item.host].filter(Boolean).join(" · "))}</small></div>${paired ? '<span class="status idle">' + icon("check") + "Paired</span>" : '<button class="btn" data-action="pair-found" data-index="' + i + '">Pair</button>'}</div>`;
      })
      .join("");
    $("#scan-status").textContent =
      plural(discovered.length, "builder") + " found · Listening…";
  }
  function done(warning) {
    stopScan?.();
    stopScan = null;
    $(".scan-readout").dataset.scanning = "false";
    $("#scan-status").textContent = discovered.length
      ? plural(discovered.length, "builder") + " found"
      : warning
        ? "Scan incomplete"
        : "No builders discovered";
    $("#scan-detail").textContent = warning
      ? "Discovery ended with a warning"
      : "Scan complete";
    $("#scan-help").textContent = [
      warning,
      !discovered.length
        ? "Start the builder on its LAN address. On that Mac, open the relay’s LAN address and scan again, or use Paste config."
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    $("#rescan").hidden = false;
  }
  function batchScan() {
    stopScan?.();
    $("#scan-detail").textContent = "Waiting for the scan results";
    const controller = new AbortController();
    stopScan = () => controller.abort();
    api("discover", "POST", undefined, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        list.forEach(found);
        done("");
      })
      .catch((err) => {
        if (!controller.signal.aborted) done(err.message);
      });
  }
  if (!("EventSource" in window)) {
    batchScan();
    return;
  }
  const stream = new EventSource("/api/discovery");
  const timeout = setTimeout(batchScan, 12000);
  stopScan = () => {
    clearTimeout(timeout);
    stream.close();
  };
  stream.addEventListener("builder", (e) => {
    if (results.isConnected) found(JSON.parse(e.data));
  });
  stream.addEventListener("complete", (e) => {
    if (results.isConnected) done(JSON.parse(e.data));
  });
  stream.onerror = () => {
    if (!results.isConnected) return;
    batchScan();
  };
}
async function saveBuilder(form, offline) {
  const controller = new AbortController();
  saveController = controller;
  const id = editing?.id;
  const submit = $("#verify");
  const fields = form.querySelectorAll("input, select");
  const label = submit.innerHTML;
  $("#form-error").textContent = "";
  submit.disabled = $("#save-offline").disabled = true;
  fields.forEach((field) => {
    field.disabled = true;
  });
  submit.textContent = offline ? "Saving…" : "Verifying…";
  try {
    const result = await api(
      id ? "builders/" + encodeURIComponent(id) : "builders",
      id ? "PUT" : "POST",
      {
        name: $("#builder-name").value,
        url: $("#builder-url").value,
        key: $("#builder-key").value,
        verify: !offline,
      },
      controller.signal,
    );
    if (!form.isConnected || controller.signal.aborted) return;
    dialog.close();
    toast(
      isOnline(result)
        ? id
          ? "Connection verified and saved"
          : "Connection verified · Builder paired"
        : "Builder saved · Waiting for connection",
    );
    await readState();
  } catch (err) {
    if (!form.isConnected || controller.signal.aborted) return;
    $("#form-error").textContent = err.message;
    $("#save-offline").hidden = err.builderStatus !== "offline";
    if (
      err.builderStatus === "offline" &&
      /^(?:localhost|127\.[\d.]+|\[::1\])$/i.test(
        new URL($("#builder-url").value).hostname,
      )
    ) {
      $("#form-error").textContent +=
        " This is a loopback address. Choose the Mac’s LAN address if it runs outside the relay host or container.";
    }
  } finally {
    if (form.isConnected) {
      fields.forEach((field) => {
        field.disabled = false;
      });
      submit.disabled = $("#save-offline").disabled = false;
      submit.innerHTML = label;
    }
    if (saveController === controller) saveController = null;
  }
}
function configText(key) {
  const quote = (v) => "'" + v.replaceAll("'", "''") + "'";
  return (
    "builder:\n  selfhosted:\n    enable: true\n    url: " +
    quote($("#relay-url").value.trim()) +
    "\n    key: " +
    quote(key)
  );
}
function updateCode() {
  $("#config-code").textContent = configText(
    showKey && relayKey ? relayKey : "••••••••••••••••",
  );
}
async function getRelayKey() {
  const epoch = session;
  const key = relayKey || (await api("connection")).key;
  if (epoch !== session || page !== "connection")
    throw Error("Open Connection to access the service configuration.");
  relayKey = key;
  return key;
}
document.addEventListener("submit", async (ev) => {
  const form = ev.target;
  ev.preventDefault();
  if (form.id === "import-form") {
    try {
      builderForm(null, parseServiceConfig($("#service-config").value));
    } catch (err) {
      $("#form-error").textContent = err.message;
    }
  } else if (form.id === "builder-form") {
    await saveBuilder(form, ev.submitter?.id === "save-offline");
  } else if (form.id === "login-form") {
    const button = form.querySelector("button");
    button.disabled = true;
    $("#login-error").textContent = "";
    try {
      await api("login", "POST", { key: $("#console-key").value.trim() });
      $("#console-key").value = "";
      await unlock();
    } catch (err) {
      $("#login-error").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  }
});
document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-action]");
  if (!el || el.disabled) return;
  try {
    switch (el.dataset.action) {
      case "theme": {
        const next =
          document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem("signtools-relay.theme", next);
        } catch {}
        applyTheme();
        break;
      }
      case "close":
        dialog.close();
        break;
      case "copy-command":
        await copy(cmd, "Command copied");
        break;
      case "copy-url":
        await copy(endpoint(), "Relay URL copied");
        break;
      case "logout":
        await api("logout", "POST");
        lockConsole();
        try {
          localStorage.setItem("signtools-relay.lock", String(Date.now()));
        } catch {}
        break;
      case "add":
        importForm();
        break;
      case "manual":
        builderForm();
        break;
      case "edit":
        builderForm(data.builders.find((b) => b.id === el.dataset.id));
        break;
      case "scan":
        scan();
        break;
      case "pair-found":
        builderForm(null, discovered[Number(el.dataset.index)]);
        break;
      case "remove":
        openDialog(
          "Remove builder?",
          "server",
          `<p class="intro">Remove ${esc(editing.name)} from the pool? Any job already running on this Mac will continue.</p><p class="error" id="remove-error" role="alert"></p><div class="form-actions"><button class="btn" data-action="back-edit">Cancel</button><button class="btn danger" data-action="confirm-remove">Remove builder</button></div>`,
        );
        break;
      case "back-edit":
        builderForm(editing);
        break;
      case "confirm-remove":
        el.disabled = true;
        try {
          await api("builders/" + encodeURIComponent(editing.id), "DELETE");
          if (el.isConnected) dialog.close();
          toast("Builder removed");
          await readState();
        } catch (err) {
          if ($("#remove-error")) $("#remove-error").textContent = err.message;
        } finally {
          el.disabled = false;
        }
        break;
      case "show-key":
        if (!showKey) await getRelayKey();
        if (!el.isConnected) break;
        showKey = !showKey;
        el.textContent = showKey ? "Hide key" : "Show key";
        updateCode();
        break;
      case "copy-config": {
        const field = $("#relay-url");
        let valid = false;
        try {
          const u = new URL(field.value);
          valid =
            ["http:", "https:"].includes(u.protocol) &&
            u.pathname === "/" &&
            !u.search &&
            !u.hash &&
            !u.username &&
            !u.password;
        } catch {}
        field.setCustomValidity(
          valid ? "" : "Enter an HTTP or HTTPS relay address without a path.",
        );
        if (!field.reportValidity()) break;
        const key = await getRelayKey();
        if (!field.isConnected) break;
        try {
          localStorage.setItem("signtools-relay.endpoint", field.value.trim());
        } catch {}
        await copy(configText(key), "SignTools configuration copied");
        break;
      }
    }
  } catch (err) {
    toast(err.message);
  }
});
document.addEventListener("input", (ev) => {
  if (ev.target.id === "builder-search") {
    search = ev.target.value;
    updatePool();
  }
  if (ev.target.id === "relay-url") {
    ev.target.setCustomValidity("");
    updateCode();
  }
  if (ev.target.closest("#builder-form")) {
    $("#form-error").textContent = "";
    $("#save-offline").hidden = true;
  }
});
document.addEventListener("change", (ev) => {
  if (ev.target.id === "builder-filter") {
    filter = ev.target.value;
    updatePool();
  }
  if (ev.target.id === "activity-filter") {
    activityFilter = ev.target.value;
    updateEvents();
  }
  if (ev.target.id === "found-address")
    $("#builder-url").value = ev.target.value;
});
dialog.addEventListener("close", () => {
  if (dialog.open) return;
  stopDialogWork();
  editing = null;
  discovered = [];
  $("#dialog-body").replaceChildren();
});
window.addEventListener("hashchange", navigate);
window.addEventListener("storage", (ev) => {
  if (ev.key === "signtools-relay.lock" && data) lockConsole();
  if (ev.key === "signtools-relay.theme") {
    document.documentElement.dataset.theme =
      ev.newValue === "light" ? "light" : "dark";
    applyTheme();
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && data)
    readState().catch(() => {
      if (data) {
        setLink("lost");
        retry();
      }
    });
});
unlock();
