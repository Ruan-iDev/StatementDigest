const app = document.querySelector("#app");

const money = new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" });

function route() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const [path, query] = hash.split("?");
  const params = new URLSearchParams(query || "");
  return { path, params };
}

async function api(path, options) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    ...options,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Something went wrong");
  return body;
}

function h(html) {
  app.innerHTML = html;
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function amount(value) {
  const number = Number(value || 0);
  return money.format(Number.isFinite(number) ? number : 0);
}

async function claimLink() {
  const params = new URLSearchParams(location.search);
  const watch = params.get("watch");
  if (!watch) return;
  await api("/api/hosted/invite/opened", { method: "POST", body: JSON.stringify({ watch }) });
  history.replaceState(null, "", location.pathname);
}

async function draw() {
  await claimLink();
  const { path, params } = route();
  if (path === "/login") return signIn();
  let me;
  try {
    me = await api("/api/me");
  } catch {
    location.hash = "/login";
    return;
  }
  if (!me.profile && path !== "/profiles") {
    location.hash = "/profiles";
    return;
  }
  if (path === "/profiles") return profiles();
  if (path === "/clients") return clients();
  if (path === "/new") return newDocument(params.get("kind") === "invoice" ? "invoice" : "quote");
  if (path === "/clients/new") return newClient();
  if (path === "/quotes") return documents("quote");
  if (path === "/invoices") return documents("invoice");
  if (path === "/doc") return documentView(params.get("id"));
  if (path === "/projects") return projects();
  if (path === "/project") return projectView(params.get("id"));
  return menu();
}

function signIn() {
  h(`
    <h1>Flow</h1>
    <p class="muted">Sign in with the same username and password as the computer.</p>
    <form id="login" class="stack">
      <label>Username<input name="username" autocomplete="username" required /></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required /></label>
      <button class="primary" type="submit">Sign in</button>
      <p id="err" class="error"></p>
    </form>
  `);
  app.querySelector("#login").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    try {
      await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
      });
      location.hash = "/";
    } catch (error) {
      app.querySelector("#err").textContent = error.message;
    }
  });
}

async function profiles() {
  const { profiles: rows } = await api("/api/profiles");
  h(`
    <h1>Choose a profile</h1>
    <p class="muted">The first profile opens with the sign-in you just used. Any other profile asks for that profile’s username and password.</p>
    <div class="stack" id="profiles">${rows.map((row) => `
      <button class="card" type="button" data-id="${row.id}" data-locked="${row.has_password ? "1" : "0"}" data-user="${esc(row.workspace_username || "")}" data-name="${esc(row.business_name || row.name)}">
        <strong>${esc(row.business_name || row.name)}</strong>
        <span class="muted">${row.has_password ? "Needs this profile’s username and password" : "Opens with your Flow sign-in"}</span>
      </button>`).join("")}</div>
    <form id="lock" class="stack" hidden>
      <h2 id="lock-name"></h2>
      <label>Profile username<input name="username" autocomplete="username" required /></label>
      <label>Profile password<input name="password" type="password" autocomplete="current-password" required /></label>
      <button class="primary" type="submit">Open profile</button>
      <p id="err" class="error"></p>
    </form>
  `);
  let selected = 0;
  for (const button of app.querySelectorAll("[data-id]")) {
    button.addEventListener("click", async () => {
      selected = Number(button.dataset.id);
      if (button.dataset.locked !== "1") {
        await api("/api/profiles/switch", { method: "POST", body: JSON.stringify({ profile_id: selected }) });
        location.hash = "/";
        return;
      }
      app.querySelector("#lock").hidden = false;
      app.querySelector("#lock-name").textContent = button.dataset.name;
      app.querySelector("[name=username]").value = button.dataset.user || "";
    });
  }
  app.querySelector("#lock").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    try {
      await api("/api/profiles/switch", {
        method: "POST",
        body: JSON.stringify({ profile_id: selected, username: data.get("username"), password: data.get("password") }),
      });
      location.hash = "/";
    } catch (error) {
      app.querySelector("#err").textContent = error.message;
    }
  });
}

function menu() {
  h(`
    <div class="top"><h1>Main menu</h1><button id="out" class="link" type="button">Sign out</button></div>
    <p class="muted"><a href="#/profiles">Switch profile</a></p>
    <div class="grid">
      <a class="tile lime" href="#/quotes">Quotes</a>
      <a class="tile magenta" href="#/invoices">Invoices</a>
      <a class="tile cyan" href="#/projects">Projects</a>
      <a class="tile amber" href="#/clients">Clients</a>
    </div>
  `);
  app.querySelector("#out").addEventListener("click", async () => {
    await api("/api/logout", { method: "POST", body: "{}" });
    location.hash = "/login";
  });
}

async function clients() {
  const { clients: rows } = await api("/api/clients");
  h(`
    <div class="top"><a class="link" href="#/">Menu</a><a href="#/clients/new">Add client</a></div>
    <h1>Clients</h1>
    <div class="stack">${rows.map((row) => `<div class="card"><strong>${esc(row.name)}</strong><span class="muted">${esc([row.phone, row.email, row.city].filter(Boolean).join(" · "))}</span></div>`).join("") || `<p class="muted">No clients yet.</p>`}</div>
  `);
}

function newClient() {
  h(`
    <a class="link" href="#/clients">Clients</a>
    <h1>New client</h1>
    <form id="client" class="stack">
      <label>Name<input name="name" required /></label>
      <label>Phone<input name="phone" /></label>
      <label>Email<input name="email" type="email" /></label>
      <button class="primary" type="submit">Save client</button>
      <p id="err" class="error"></p>
    </form>
  `);
  app.querySelector("#client").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    try {
      await api("/api/clients", {
        method: "POST",
        body: JSON.stringify({ name: data.get("name"), phone: data.get("phone"), email: data.get("email") }),
      });
      location.hash = "/clients";
    } catch (error) {
      app.querySelector("#err").textContent = error.message;
    }
  });
}

async function newDocument(kind) {
  const { clients: rows } = await api("/api/clients");
  const title = kind === "invoice" ? "New invoice" : "New quote";
  h(`
    <a class="link" href="#/${kind === "invoice" ? "invoices" : "quotes"}">Back</a>
    <h1>${title}</h1>
    <form id="doc" class="stack">
      <label>Client<select name="party_id" required>${rows.map((row) => `<option value="${row.id}">${esc(row.name)}</option>`).join("")}</select></label>
      <label>Title<input name="title" required /></label>
      <label>Item<input name="item" required /></label>
      <label>Quantity<input name="quantity" type="number" min="0.01" step="0.01" value="1" required /></label>
      <label>Price<input name="unit_price" type="number" min="0" step="0.01" required /></label>
      <button class="primary" type="submit">Save</button>
      <p id="err" class="error"></p>
    </form>
  `);
  app.querySelector("#doc").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    try {
      const created = await api("/api/documents", {
        method: "POST",
        body: JSON.stringify({
          kind,
          party_id: Number(data.get("party_id")),
          title: data.get("title"),
          item: data.get("item"),
          quantity: Number(data.get("quantity")),
          unit_price: Number(data.get("unit_price")),
        }),
      });
      location.hash = `/doc?id=${created.id}`;
    } catch (error) {
      app.querySelector("#err").textContent = error.message;
    }
  });
}

async function documents(kind) {
  const { documents: rows } = await api(`/api/documents?kind=${kind}`);
  const title = kind === "invoice" ? "Invoices" : "Quotes";
  h(`
    <div class="top"><a class="link" href="#/">Menu</a><a href="#/new?kind=${kind}">New</a></div>
    <h1>${title}</h1>
    <div class="stack">${rows.map((row) => `
      <a class="card" href="#/doc?id=${row.id}">
        <span class="row"><strong>${esc(row.number || "")}</strong><span>${esc(amount(row.amount))}</span></span>
        <span>${esc(row.title || "")}</span>
        <span class="muted">${esc([row.party_name, row.status].filter(Boolean).join(" · "))}</span>
      </a>`).join("") || `<p class="muted">None yet.</p>`}</div>
  `);
}

async function documentView(id) {
  const { document: doc, lines } = await api(`/api/documents/${id}`);
  h(`
    <a class="link" href="#/${doc.kind === "invoice" ? "invoices" : "quotes"}">Back</a>
    <h1>${esc(doc.number || "")}</h1>
    <p>${esc(doc.title || "")}</p>
    <p class="muted">${esc([doc.party_name, doc.status, doc.issued_on].filter(Boolean).join(" · "))}</p>
    <div class="stack">${lines.map((line) => `<div class="card"><span class="row"><strong>${esc(line.item || line.description || "Line")}</strong><span>${esc(amount(line.amount))}</span></span></div>`).join("")}</div>
    <p class="row"><strong>Total</strong><strong>${esc(amount(doc.amount))}</strong></p>
  `);
}

async function projects() {
  const { projects: rows } = await api("/api/projects");
  h(`
    <a class="link" href="#/">Menu</a>
    <h1>Projects</h1>
    <div class="stack">${rows.map((row) => `
      <a class="card" href="#/project?id=${row.id}">
        <strong>${esc(row.name)}</strong>
        <span class="muted">${esc([row.client_name, row.reference, row.status].filter(Boolean).join(" · "))}</span>
      </a>`).join("") || `<p class="muted">No projects yet.</p>`}</div>
  `);
}

async function projectView(id) {
  const { project, entries } = await api(`/api/projects/${id}`);
  h(`
    <a class="link" href="#/projects">Projects</a>
    <h1>${esc(project.name)}</h1>
    <p class="muted">${esc([project.client_name, project.status].filter(Boolean).join(" · "))}</p>
    <form id="note" class="stack">
      <label>Add a note<input name="title" required /></label>
      <button class="primary" type="submit">Save note</button>
      <p id="err" class="error"></p>
    </form>
    <div class="stack">${entries.map((entry) => `<div class="card"><strong>${esc(entry.title)}</strong><span class="muted">${esc([entry.entry_type, entry.occurred_on].filter(Boolean).join(" · "))}</span></div>`).join("")}</div>
  `);
  app.querySelector("#note").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.target);
    try {
      await api(`/api/projects/${id}/notes`, { method: "POST", body: JSON.stringify({ title: data.get("title") }) });
      draw();
    } catch (error) {
      app.querySelector("#err").textContent = error.message;
    }
  });
}

window.addEventListener("hashchange", () => { draw().catch(showError); });
draw().catch(showError);

function showError(error) {
  h(`<h1>Flow</h1><p class="error">${esc(error.message)}</p>`);
}
