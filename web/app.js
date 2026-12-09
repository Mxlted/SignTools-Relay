import { drawTerrain } from "./terrain.js";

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

const names = {
  overview: "Overview",
  builders: "Builder pool",
  activity: "Activity",
  connection: "Connection",
};
const descriptions = {
  overview: "Live routing and builder health across your local network.",
  builders: "Pair the signing workers available to this relay.",
  activity: "Recent dispatches, builder changes, and relay events.",
  connection: "Connect your SignTools service to this relay endpoint.",
};
const statuses = {
  idle: "Idle",
  busy: "Busy",
  offline: "Offline",
  auth: "Key rejected",
  invalid: "Invalid status",
  checking: "Checking",
};
const isOnline = (b) => b.status === "idle" || b.status === "busy";
const cmd = "docker compose exec relay /makerelay admin-key";
let data = null,
  page = "",
  relayKey = "",
  showKey = false,
  search = "",
  filter = "all";
let activityFilter = "all",
  scanController,
  editing,
  discovered = [],
  timer,
  toastTimer;
let authenticated = false,
  refreshVersion = 0;
const dialog = $("#dialog");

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
async function api(path, method = "GET", body, signal) {
  const opts = { method, credentials: "same-origin", signal };
  if (body !== undefined) {
    opts.headers = { "Content-Type": "application/json" };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch("/api/" + path, opts);
  if (!res.ok) {
    if (res.status === 401 && path !== "login") lockConsole();
    throw Error(
      (await res.text()).trim() || "The relay could not complete this request.",
    );
  }
  return res.status === 204 ? null : res.json();
}
function lockConsole() {
  clearInterval(timer);
  refreshVersion++;
  authenticated = false;
  data = null;
  page = "";
  relayKey = "";
  showKey = false;
  if (dialog.open) dialog.close();
  $("#workspace").hidden = true;
  $("#page").replaceChildren();
  $("#login").hidden = false;
  $("#console-key").value = "";
  drawMap();
}
function drawMap() {
  document
    .querySelectorAll("canvas.terrain")
    .forEach((canvas) =>
      drawTerrain(
        canvas,
        canvas.closest("#workspace") ? data?.builders || [] : [],
      ),
    );
}
const resize = new ResizeObserver((entries) =>
  entries.forEach(({ target }) =>
    drawTerrain(
      target,
      target.closest("#workspace") ? data?.builders || [] : [],
    ),
  ),
);
resize.observe($(".login-art canvas"));
async function refresh() {
  const version = ++refreshVersion;
  try {
    const next = await api("state");
    if (version !== refreshVersion) return;
    data = next;
    $("#live-label").classList.remove("stale");
    $("#live-label").innerHTML = '<span class="tiny-led"></span> Live updates';
    if (!authenticated) {
      authenticated = true;
      $("#login").hidden = true;
      $("#workspace").hidden = false;
      clearInterval(timer);
      timer = setInterval(() => {
        if (!document.hidden) refresh();
      }, 5000);
      navigate();
    } else {
      updateData();
    }
  } catch (err) {
    if (!authenticated) {
      $("#login").hidden = false;
      drawMap();
    } else if (version === refreshVersion) {
      $("#live-label").classList.add("stale");
      $("#live-label").innerHTML =
        '<span class="tiny-led"></span> Reconnecting';
    }
  }
}
function endpoint() {
  return data?.publicURL || location.origin;
}
function actions() {
  return `<div class="actions"><button class="btn" data-action="scan">${icon("radar")} Scan network</button><button class="btn primary" data-action="add">${icon("plus")} Add builder</button></div>`;
}
function panelHead(title, count, href = "", label = "View all") {
  return `<header class="panel-head"><div class="section-title"><h2>${title}</h2>${count ? '<span id="pool-count" class="count"></span>' : ""}</div>${href ? `<a class="section-link" href="#${href}">${label} ${icon("chevron")}</a>` : ""}</header>`;
}
function poolPanel(full) {
  return `<section class="panel">${panelHead(full ? "Paired builders" : "Builder pool", true, full ? "" : "builders")}
    ${full ? `<div class="filter-bar"><label class="search-wrap">${icon("search")}<input type="search" id="builder-search" aria-label="Search builders" placeholder="Search builders" value="${esc(search)}"></label><select id="builder-filter" aria-label="Filter builder status"><option value="all">All statuses</option><option value="online">Online</option><option value="unavailable">Unavailable</option></select></div>` : ""}
    <div id="builder-list"></div></section>`;
}
function activityPanel(full) {
  return `<section class="panel">${panelHead(full ? "Event log" : "Recent activity", false, full ? "" : "activity")}
    ${full ? '<div class="filter-bar"><select id="activity-filter" aria-label="Filter event type"><option value="all">All events</option><option value="route">Dispatches</option><option value="builder">Builder changes</option><option value="warning">Warnings</option><option value="system">System</option></select></div>' : ""}
    <div id="event-list"></div></section>`;
}
function overview() {
  return `<section class="hero"><div class="hero-art"><canvas class="terrain" role="img" aria-label="Wireframe topology of the relay and its builders"></canvas></div>
    <div class="hero-info"><div class="eyebrow">${icon("route")} ROUTING STATUS</div><h2 id="routing-title"></h2><p id="routing-desc"></p>
    <button class="endpoint" data-action="copy-url" title="Copy relay URL">${icon("link")}<span>${esc(endpoint())}</span>${icon("copy")}</button></div>
    <div class="map-tag"><span></span> Relay node</div></section>
    <div class="metrics" id="metrics"></div>${poolPanel(false)}${activityPanel(false)}`;
}
function connection() {
  return `<div class="config-grid"><section class="panel config-card"><h2>Service configuration</h2>
    <p>Merge this block into <code>signer-cfg.yml</code> on your SignTools host.</p>
    <label for="relay-url">Relay URL</label><input type="url" id="relay-url" value="${esc(endpoint())}" required>
    <span class="hint" id="url-hint">Use an address your SignTools service can reach.</span>
    <div class="codebox"><div class="codebox-head">signer-cfg.yml<button data-action="show-key" id="key-toggle" class="text-btn">Show key</button></div><pre id="config-code"></pre></div>
    <button class="btn primary" data-action="copy-config">${icon("copy")} Copy configuration</button></section>
    <section class="panel config-card"><h2>Connect SignTools</h2><ol><li>Start a builder and pair its URL and key in the builder pool.</li><li>Save the service configuration and restart SignTools.</li><li>Set SignTools’ <code>server_url</code> to an address every builder can reach to download and return jobs.</li></ol><div class="mini-label" id="settings-status"></div></section></div>`;
}
function navigate() {
  if (!authenticated) return;
  const dest = location.hash.slice(1);
  page = Object.hasOwn(names, dest) ? dest : "overview";
  relayKey = "";
  showKey = false;
  const oldCanvas = $(".hero canvas");
  if (oldCanvas) resize.unobserve(oldCanvas);
  document.querySelectorAll("nav [data-page]").forEach((a) => {
    const current = a.dataset.page === page;
    a.classList.toggle("active", current);
    if (current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  $("#crumb").textContent = names[page];
  document.title = names[page] + " · MakeRelay";
  const head = `<div class="page-head"><div><h1>${names[page]}</h1><p>${descriptions[page]}</p></div>${page === "overview" || page === "builders" ? actions() : ""}</div>`;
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
  if (page === "overview") resize.observe($(".hero canvas"));
  updateData();
  window.scrollTo(0, 0);
}
function metric(name, iconName, tint, value, detail) {
  return `<div class="metric"><div class="metric-top"><span class="metric-icon ${tint}">${icon(iconName)}</span>${name}</div><div class="metric-val">${value}</div><div class="metric-foot">${detail}</div></div>`;
}
function empty(iconName, title, detail) {
  return `<div class="empty"><div class="empty-icon">${icon(iconName)}</div><div><b>${title}</b><p>${detail}</p></div></div>`;
}
function updatePool() {
  const all = data.builders;
  $("#pool-count").textContent = all.length;
  let rows = all;
  if (page === "builders") {
    rows = all.filter(
      (b) =>
        (b.name + " " + b.url).toLowerCase().includes(search.toLowerCase()) &&
        (filter === "all" ||
          (filter === "online" ? isOnline(b) : !isOnline(b))),
    );
  } else rows = rows.slice(0, 5);
  const contents = rows
    .map(
      (
        b,
      ) => `<tr><td><div class="builder-cell"><span class="node-icon">${icon("monitor")}</span><div><div class="cell-title">${esc(b.name)}</div><div class="cell-sub">${esc(b.url)}</div></div></div></td>
    <td><span class="pill ${esc(b.status)}">${esc(statuses[b.status])}</span></td>
    <td class="job-num">${isOnline(b) ? b.active + b.pending : "—"}</td><td class="latency latency-col">${isOnline(b) ? (b.latency || "&lt;1") + " ms" : "—"}</td>
    <td><button class="icon-button" data-action="edit" data-id="${esc(b.id)}" title="Edit builder" aria-label="Edit ${esc(b.name)}">${icon("edit")}</button></td></tr>`,
    )
    .join("");
  $("#builder-list").innerHTML = rows.length
    ? `<div class="table-wrap"><table><thead><tr><th>Builder</th><th>Status</th><th>Jobs</th><th class="latency-col">Latency</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${contents}</tbody></table></div>`
    : all.length
      ? empty(
          "search",
          "No matching builders",
          "Try a different name, address, or status.",
        )
      : empty(
          "server",
          "No builders paired",
          "Scan your network or add a builder using its URL and key.",
        );
}
function updateEvents() {
  let events = data.events || [];
  if (page === "activity" && activityFilter !== "all")
    events = events.filter((e) => e.kind === activityFilter);
  if (page !== "activity") events = events.slice(0, 3);
  const kindIcon = {
    system: "terminal",
    route: "route",
    warning: "warning",
    builder: "server",
  };
  $("#event-list").innerHTML =
    events
      .map((e) => {
        const date = new Date(e.time);
        const stamp = date.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
        return `<div class="event-row"><span class="event-icon ${esc(e.kind)}">${icon(kindIcon[e.kind] || "clock")}</span><span class="event-message">${esc(e.message)}</span><time datetime="${esc(e.time)}" title="${esc(date.toLocaleString())}">${esc(stamp)}</time></div>`;
      })
      .join("") ||
    empty("clock", "No events yet", "Events of this type will appear here.");
}
let lastMap = "";
function updateData() {
  if (!data) return;
  const n = data.builders.length,
    online = data.builders.filter(isOnline);
  $("#nav-count").textContent = n;
  if (page === "overview") {
    const active = online.reduce((sum, b) => sum + b.active, 0),
      pending = online.reduce((sum, b) => sum + b.pending, 0);
    $("#routing-title").textContent = online.length
      ? active
        ? "Routing jobs"
        : "Ready to route"
      : n
        ? "Builders unavailable"
        : "Awaiting builders";
    $("#routing-desc").textContent = online.length
      ? "New signing jobs go to the least-loaded online builder."
      : n
        ? "Start a paired builder or check its connection details."
        : "Pair a signing builder to accept jobs from SignTools.";
    $("#metrics").innerHTML =
      metric(
        "Online builders",
        "server",
        "",
        online.length + `<small>/ ${n}</small>`,
        n - online.length + " unavailable",
      ) +
      metric(
        "Active jobs",
        "activity",
        "gold",
        active,
        pending + " pending on builders",
      ) +
      metric("Jobs routed", "route", "blue", data.routed, "Since relay setup");
    const map = JSON.stringify(data.builders.map((b) => [b.id, b.status]));
    if (lastMap !== map || !$(".hero canvas").width) {
      drawMap();
      lastMap = map;
    }
  }
  if ($("#builder-list")) updatePool();
  if ($("#event-list")) updateEvents();
  if ($("#settings-status"))
    $("#settings-status").textContent = data.settingsReceived
      ? "Signing settings received from SignTools."
      : "Waiting for the first settings update from SignTools.";
}

function openDialog(title, iconName, html) {
  scanController?.abort();
  scanController = null;
  $("#dialog-title").textContent = title;
  $("#dialog-icon").innerHTML = icon(iconName);
  $("#dialog-body").innerHTML = html;
  if (!dialog.open) dialog.showModal();
  (
    dialog.querySelector("[autofocus]") || dialog.querySelector(".icon-button")
  ).focus();
}
function builderForm(b = null, found = null) {
  editing = b;
  const name = b?.name || found?.name || "",
    url = b?.url || found?.url || "";
  openDialog(
    b ? "Edit builder" : "Add builder",
    "server",
    `<p class="intro">Use the URL and key from the SignTools Builder app on the worker Mac.</p>
    <form id="builder-form"><div class="field"><label for="builder-name">Builder name</label><input id="builder-name" autofocus required maxlength="100" placeholder="Mac mini" value="${esc(name)}"></div>
    <div class="field"><label for="builder-url">Builder URL</label><input type="url" id="builder-url" required placeholder="http://192.168.1.24:8090" value="${esc(url)}"></div>
    <div class="field"><label for="builder-key">Builder key</label><input type="password" id="builder-key" autocomplete="off" ${b ? "" : "required"} minlength="8" placeholder="${b ? "Leave blank to keep the current key" : "Paste the builder’s authentication key"}"></div>
    <p class="error" role="alert" id="form-error"></p><div class="form-actions">${b ? '<button type="button" class="remove" data-action="remove">Remove builder</button>' : ""}
    <button class="btn" type="button" data-action="close">Cancel</button><button class="btn primary" type="submit">${b ? "Save changes" : "Pair builder"}</button></div></form>`,
  );
}
async function scan() {
  openDialog(
    "Scan network",
    "radar",
    `<p class="intro">Looking for SignTools builders advertised over Bonjour.</p><div class="scan-progress" role="status"><span class="spinner"></span> Discovering builders…</div>`,
  );
  const controller = new AbortController();
  scanController = controller;
  try {
    discovered = await api("discover", "POST", undefined, controller.signal);
    if (scanController !== controller || !dialog.open) return;
    const rows = discovered
      .map((b, i) => {
        const paired = data.builders.some((x) => x.url === b.url);
        return `<div class="found-row"><div><div class="cell-title">${esc(b.name)}</div><div class="cell-sub">${esc(b.url)}</div></div>${paired ? '<span class="pill">Paired</span>' : `<button class="btn" data-action="pair-found" data-index="${i}">Pair</button>`}</div>`;
      })
      .join("");
    $("#dialog-body").innerHTML =
      `<p class="intro">Builders advertising on this local network.</p>${rows || '<div class="scan-empty"><b>No builders discovered</b><p>Start the builder on its LAN address. If Docker cannot receive Bonjour multicast, add its URL manually.</p></div>'}${scanActions()}`;
  } catch (err) {
    if (controller.signal.aborted || !dialog.open) return;
    $("#dialog-body").innerHTML =
      `<div class="scan-empty"><b>Discovery unavailable</b><p>${esc(err.message)}</p></div>${scanActions()}`;
  }
}
function scanActions() {
  return '<div class="form-actions"><button class="btn" data-action="scan">Scan again</button><button class="btn primary" data-action="add">Add manually</button></div>';
}
function configText(key) {
  const quote = (v) => "'" + v.replaceAll("'", "''") + "'";
  return `builder:\n  selfhosted:\n    enable: true\n    url: ${quote($("#relay-url").value.trim())}\n    key: ${quote(key)}`;
}
function updateCode() {
  $("#config-code").textContent = configText(
    showKey && relayKey ? relayKey : "••••••••••••••••",
  );
}
async function getRelayKey() {
  if (!relayKey) relayKey = (await api("connection")).key;
  return relayKey;
}
async function builderSubmit(form) {
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  const id = editing?.id,
    name = $("#builder-name").value;
  try {
    await api(
      id ? "builders/" + encodeURIComponent(id) : "builders",
      id ? "PUT" : "POST",
      { name, url: $("#builder-url").value, key: $("#builder-key").value },
    );
    dialog.close();
    toast(id ? "Builder updated" : "Builder paired");
    await refresh();
  } catch (err) {
    if ($("#form-error")) $("#form-error").textContent = err.message;
  } finally {
    button.disabled = false;
  }
}
document.addEventListener("submit", async (ev) => {
  if (ev.target.id === "builder-form") {
    ev.preventDefault();
    await builderSubmit(ev.target);
  }
  if (ev.target.id === "login-form") {
    ev.preventDefault();
    const b = ev.target.querySelector("button");
    b.disabled = true;
    $("#login-error").textContent = "";
    try {
      await api("login", "POST", { key: $("#console-key").value.trim() });
      $("#console-key").value = "";
      await refresh();
    } catch (err) {
      $("#login-error").textContent = err.message;
    } finally {
      b.disabled = false;
    }
  }
});
document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-action]");
  if (!el || el.disabled) return;
  try {
    switch (el.dataset.action) {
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
        break;
      case "add":
        builderForm();
        break;
      case "edit":
        builderForm(data.builders.find((b) => b.id === el.dataset.id));
        break;
      case "scan":
        await scan();
        break;
      case "pair-found":
        builderForm(null, discovered[Number(el.dataset.index)]);
        break;
      case "remove":
        openDialog(
          "Remove builder?",
          "server",
          `<p class="intro">Remove ${esc(editing.name)} from this relay’s pool? Any job already running on it will continue.</p><p class="error" id="remove-error" role="alert"></p><div class="form-actions"><button class="btn" data-action="back-edit">Cancel</button><button class="btn danger" data-action="confirm-remove">Remove builder</button></div>`,
        );
        break;
      case "back-edit":
        builderForm(editing);
        break;
      case "confirm-remove":
        el.disabled = true;
        try {
          await api("builders/" + encodeURIComponent(editing.id), "DELETE");
          dialog.close();
          toast("Builder removed");
          await refresh();
        } catch (err) {
          if ($("#remove-error")) $("#remove-error").textContent = err.message;
        } finally {
          el.disabled = false;
        }
        break;
      case "show-key":
        if (!showKey) await getRelayKey();
        if (page !== "connection") break;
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
        if (page === "connection")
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
});
dialog.addEventListener("close", () => {
  scanController?.abort();
  scanController = null;
  $("#dialog-body").replaceChildren();
});
window.addEventListener("hashchange", navigate);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && authenticated) refresh();
});
refresh();
