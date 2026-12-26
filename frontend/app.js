const STORAGE_KEY = "twiggy_genie_session_v1";
const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

const PRESETS = {
  veg_peanut: { city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 400 },
  jain_mumbai: { city: "Mumbai", diet: "jain", allergens: [], budget: 500 },
  shellfish_hyd: { city: "Hyderabad", diet: "nonveg", allergens: ["shellfish"], budget: 600 },
  office_pune: { city: "Pune", diet: "veg", allergens: [], budget: 400 },
};

const state = {
  token: null,
  profile: null,
  sessionId: null,
  cart: null,
  preview: null,
  activeOrder: null,
  orderStreamAbort: null,
  sending: false,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 3500);
}

async function apiFetch(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.token) headers["Authorization"] = `Bearer ${state.token}`;
  const resp = await fetch(path, { ...options, headers });
  const text = await resp.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!resp.ok) {
    const msg = data?.detail?.message || data?.detail || `HTTP ${resp.status}`;
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return data;
}

async function consumeSSE(path, { method = "GET", body = null, signal = null, onEvent }) {
  const headers = { Accept: "text/event-stream" };
  if (body) headers["Content-Type"] = "application/json";
  if (state.token) headers["Authorization"] = `Bearer ${state.token}`;

  const resp = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() || "";

    for (const frame of frames) {
      let eventName = "message";
      const dataLines = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      let parsed = {};
      try { parsed = JSON.parse(dataLines.join("\n")); } catch { parsed = { raw: dataLines.join("\n") }; }
      onEvent(eventName, parsed);
    }
  }
}

async function activateProfile(profile) {
  stopOrderStream();
  const res = await apiFetch("/api/eval/token", {
    method: "POST",
    body: JSON.stringify(profile),
  });
  state.token = res.token;
  state.profile = {
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens || [],
    budget: Number(profile.budget || 400),
  };
  state.sessionId = null;
  state.preview = null;
  state.activeOrder = null;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: state.token, profile: state.profile }));
  renderProfilePills();
  resetChatWelcome();
  await Promise.all([refreshCart(), refreshOrders(), runExploreSearch("")]);
  showToast(`Profile active: ${state.profile.diet} in ${state.profile.city}`);
}

function renderProfilePills() {
  const p = state.profile;
  if (!p) return;
  const allergens = p.allergens.length ? p.allergens.join(", ") : "none";
  $("profile-pills").innerHTML = `
    <span class="pill">${escapeHtml(p.city)}</span>
    <span class="pill pill-diet">Diet: ${escapeHtml(p.diet)}</span>
    <span class="pill pill-allergen">Allergens: ${escapeHtml(allergens)}</span>
    <span class="pill">Budget: ?${escapeHtml(p.budget)}</span>
  `;
}

function resetChatWelcome() {
  const p = state.profile;
  $("chat-feed").innerHTML = "";
  appendMessage(
    "assistant",
    `Hi! I'm Genie. Your safety profile is active (${p.diet} in ${p.city}, allergens: ${
      p.allergens.length ? p.allergens.join(", ") : "none"
    }, budget ?${p.budget}). Tell me what you'd like to eat?I'll verify every dish and show a preview before placing any order.`
  );
}

function appendMessage(role, text) {
  const div = document.createElement("div");
  div.className = `msg msg-${role}`;
  if (role === "assistant") {
    div.innerHTML = `<div class="tool-strip hidden"></div><div class="msg-text">${escapeHtml(text)}</div>`;
  } else {
    div.textContent = text;
  }
  const feed = $("chat-feed");
  feed.appendChild(div);
  feed.scrollTop = feed.scrollHeight;
  return div;
}

async function sendChatMessage(message) {
  const trimmed = message.trim();
  if (!trimmed || state.sending) return;
  state.sending = true;
  $("btn-send").disabled = true;

  appendMessage("user", trimmed);
  const botBubble = appendMessage("assistant", "Thinking...");
  const toolStrip = botBubble.querySelector(".tool-strip");
  const textBox = botBubble.querySelector(".msg-text");
  let streamedText = "";
  const pendingTools = [];

  try {
    await consumeSSE("/api/chat", {
      method: "POST",
      body: { message: trimmed, session_id: state.sessionId, stream: true },
      onEvent(event, data) {
        if (event === "tool_call") {
          toolStrip.classList.remove("hidden");
          const tag = document.createElement("span");
          tag.className = "tool-tag pending";
          tag.textContent = `? ${data.name}`;
          toolStrip.appendChild(tag);
          pendingTools.push(tag);
        } else if (event === "tool_result") {
          const tag = pendingTools.shift();
          if (tag) {
            tag.className = `tool-tag ${data.ok ? "ok" : "err"}`;
            tag.textContent = `${data.ok ? "?" : "?"} ${data.name}`;
            if (data.error) tag.title = data.error;
          }
        } else if (event === "token") {
          streamedText += data.text || "";
          textBox.textContent = streamedText;
        } else if (event === "done") {
          state.sessionId = data.session_id || state.sessionId;
          textBox.textContent = data.reply || streamedText;
          if (data.preview) {
            state.preview = data.preview;
            renderPreview();
          }
          if (data.order) {
            state.preview = null;
            startOrderStream(data.order.order_id);
          }
        } else if (event === "error") {
          textBox.textContent = `Error: ${data.detail || "Agent failed"}`;
        }
        $("chat-feed").scrollTop = $("chat-feed").scrollHeight;
      },
    });
    await Promise.all([refreshCart(), refreshOrders()]);
  } catch (err) {
    textBox.textContent = `Could not reach Genie: ${err.message}`;
  } finally {
    state.sending = false;
    $("btn-send").disabled = false;
    $("chat-input").focus();
  }
}

async function refreshCart() {
  try {
    state.cart = await apiFetch("/api/cart");
    renderCart();
  } catch (err) {
    showToast(`Cart refresh failed: ${err.message}`);
  }
}

function renderCart() {
  const c = state.cart;
  const container = $("cart-content");
  if (!c || c.empty) {
    container.className = "empty-state";
    container.textContent = "Cart is empty. Ask Genie or add a dish from Safe Explorer.";
    $("btn-preview").disabled = true;
    $("btn-place-order").classList.add("hidden");
    $("preview-box").classList.add("hidden");
    state.preview = null;
    return;
  }

  container.className = "";
  const itemsHtml = c.items
    .map(
      (item) => `
      <div class="cart-item">
        <div>
          <strong>${escapeHtml(item.name)}</strong><br />
          <span class="hint">?${item.unit_price_rupees} each ? ${escapeHtml(item.veg_type)}</span>
        </div>
        <div class="qty-ctrl">
          <button class="qty-btn" data-dish="${escapeHtml(item.dish_id)}" data-qty="${item.quantity - 1}">?</button>
          <span>${item.quantity}</span>
          <button class="qty-btn" data-dish="${escapeHtml(item.dish_id)}" data-qty="${item.quantity + 1}">+</button>
          <strong>?${item.line_total_rupees}</strong>
        </div>
      </div>`
    )
    .join("");

  container.innerHTML = `
    <div class="cart-rest">${escapeHtml(c.restaurant.name)} ? ETA ~${c.eta_minutes} min</div>
    ${itemsHtml}
    <div class="cart-summary">
      <span>Total (${c.item_count} items)</span>
      <span>?${c.total_rupees}</span>
    </div>
  `;
  $("btn-preview").disabled = false;
  renderPreview();
}

function renderPreview() {
  const box = $("preview-box");
  const placeBtn = $("btn-place-order");
  const p = state.preview;
  if (!p) {
    box.classList.add("hidden");
    placeBtn.classList.add("hidden");
    return;
  }

  const warningsHtml = (p.warnings || [])
    .map((w) => `<div class="hv-warning">${escapeHtml(w)}</div>`)
    .join("");
  const hvGate = p.requires_high_value_confirm
    ? `<label style="display:flex;gap:8px;align-items:center;margin-top:8px;">
         <input type="checkbox" id="chk-high-value" />
         <span>I explicitly confirm placing this high-value order (&gt; ?2,000).</span>
       </label>`
    : "";

  box.innerHTML = `
    <strong>Order Preview Ready</strong>
    <div class="hint">Confirmation ID: <code>${escapeHtml(p.confirmation_id.slice(0, 8))}?</code> ? ETA ${p.eta_minutes} min</div>
    <div style="margin-top:6px;"><strong>Total: ?${p.total_rupees}</strong></div>
    ${warningsHtml}
    ${hvGate}
  `;
  box.classList.remove("hidden");
  placeBtn.classList.remove("hidden");
}

async function handlePreviewOrder() {
  try {
    state.preview = await apiFetch("/api/orders/preview", { method: "POST" });
    renderPreview();
    showToast("Preview generated ? confirm to place order.");
  } catch (err) {
    showToast(err.message);
  }
}

async function handlePlaceOrder() {
  if (!state.preview) return;
  const hvCheckbox = $("chk-high-value");
  const highValueConfirmed = hvCheckbox ? hvCheckbox.checked : false;
  if (state.preview.requires_high_value_confirm && !highValueConfirmed) {
    showToast("Please tick the high-value confirmation box first.");
    return;
  }
  try {
    const order = await apiFetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmation_id: state.preview.confirmation_id,
        high_value_confirmed: highValueConfirmed,
      }),
    });
    state.preview = null;
    await Promise.all([refreshCart(), refreshOrders()]);
    startOrderStream(order.order_id);
    showToast(`Order placed! Status: ${order.status}`);
  } catch (err) {
    showToast(err.message);
  }
}

function stopOrderStream() {
  if (state.orderStreamAbort) {
    state.orderStreamAbort.abort();
    state.orderStreamAbort = null;
  }
  $("sse-indicator").textContent = "Idle";
  $("sse-indicator").className = "badge badge-muted";
}

function renderOrderTracker(order) {
  state.activeOrder = order;
  const el = $("tracker-content");
  el.className = "tracker-body";

  const isCancelled = order.status === "CANCELLED";
  const currentIdx = STAGES.indexOf(order.status);
  const stepsHtml = STAGES.map((stage, idx) => {
    let cls = "step";
    if (isCancelled) cls += " cancelled";
    else if (idx < currentIdx) cls += " done";
    else if (idx === currentIdx) cls += " current";
    return `<div class="${cls}">${stage.replace(/_/g, " ")}</div>`;
  }).join("");

  const cancelBtn = order.cancellable
    ? `<button class="btn btn-danger btn-sm full-width" id="btn-cancel-order">Cancel Order (Allowed &lt; 120s)</button>`
    : `<div class="hint">Cancellation window closed (${escapeHtml(order.status)}).</div>`;

  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <strong>${escapeHtml(order.restaurant_name || order.restaurant?.name || "Order")}</strong>
      <span class="badge ${isCancelled ? "badge-danger" : "badge-live"}">${escapeHtml(order.status)}</span>
    </div>
    <div class="hint">ID: ${escapeHtml(order.order_id.slice(0, 8))}? ? ?${order.total_rupees} ? ETA ${order.eta_minutes} min</div>
    <div class="stepper">${stepsHtml}</div>
    ${cancelBtn}
  `;

  const btn = $("btn-cancel-order");
  if (btn) {
    btn.onclick = async () => {
      try {
        const updated = await apiFetch(`/api/orders/${order.order_id}/cancel`, { method: "POST" });
        renderOrderTracker(updated);
        stopOrderStream();
        await refreshOrders();
        showToast("Order cancelled.");
      } catch (err) {
        showToast(err.message);
      }
    };
  }
}

async function startOrderStream(orderId) {
  stopOrderStream();
  const controller = new AbortController();
  state.orderStreamAbort = controller;
  $("sse-indicator").textContent = "Live SSE";
  $("sse-indicator").className = "badge badge-live";

  try {
    await consumeSSE(`/api/orders/${orderId}/stream`, {
      signal: controller.signal,
      onEvent(event, data) {
        if (event === "status") renderOrderTracker(data);
        else if (event === "done") stopOrderStream();
      },
    });
  } catch (err) {
    if (err.name !== "AbortError") stopOrderStream();
  }
}

async function refreshOrders() {
  try {
    const res = await apiFetch("/api/orders?limit=5");
    const orders = res.orders || [];
    const container = $("order-history");
    if (!orders.length) {
      container.innerHTML = "";
      return;
    }
    container.innerHTML = `<div class="hint" style="margin-top:6px;">Recent Orders</div>` + orders
      .map(
        (o) => `
        <div class="history-row" data-order-id="${escapeHtml(o.order_id)}">
          <span>${escapeHtml(o.restaurant_name)} ? ?${o.total_rupees}</span>
          <span class="badge">${escapeHtml(o.status)}</span>
        </div>`
      )
      .join("");
  } catch {
    // ignore transient history errors
  }
}

async function runExploreSearch(query) {
  try {
    const params = new URLSearchParams({ limit: "8" });
    if (query) params.set("q", query);
    const res = await apiFetch(`/api/restaurants?${params.toString()}`);
    const list = $("explore-results");
    if (!res.restaurants.length) {
      list.innerHTML = `<div class="empty-state">No safe open restaurants matched in ${escapeHtml(res.city)}.</div>`;
      return;
    }
    list.innerHTML = res.restaurants
      .map((r) => {
        const dishes = (r.matching_dishes || [])
          .slice(0, 3)
          .map(
            (d) => `
            <div class="dish-row">
              <div>
                <strong>${escapeHtml(d.name)}</strong>
                <div class="hint">?${d.price_rupees} ? ${escapeHtml(d.veg_type)} ? ETA ${d.eta_minutes}m</div>
              </div>
              <button class="btn btn-secondary btn-sm btn-add-dish" data-dish="${escapeHtml(d.dish_id)}">+ Add</button>
            </div>`
          )
          .join("");
        return `
          <div class="rest-card">
            <div class="rest-head">
              <strong>${escapeHtml(r.name)}</strong>
              <span class="hint">? ${r.rating} ? ${escapeHtml(r.cuisine)}</span>
            </div>
            ${dishes}
          </div>`;
      })
      .join("");
  } catch (err) {
    showToast(`Search failed: ${err.message}`);
  }
}

function syncProfileForm(p) {
  $("prof-city").value = p.city;
  $("prof-diet").value = p.diet;
  $("prof-budget").value = p.budget;
  document.querySelectorAll('input[name="allergen"]').forEach((cb) => {
    cb.checked = (p.allergens || []).includes(cb.value);
  });
}

async function bootstrap() {
  try {
    const h = await fetch("/health").then((r) => r.json());
    $("catalog-status").textContent = `${h.restaurants} restaurants ? ${h.dishes} dishes ? RLS active`;
  } catch {
    $("catalog-status").textContent = "Backend unreachable";
  }

  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed.token && parsed.profile) {
        state.token = parsed.token;
        state.profile = parsed.profile;
        await apiFetch("/api/cart");
        renderProfilePills();
        resetChatWelcome();
        await Promise.all([refreshCart(), refreshOrders(), runExploreSearch("")]);
        return;
      }
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }
  await activateProfile(PRESETS.veg_peanut);
}

// Event Listeners
$("chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("chat-input");
  const text = input.value;
  input.value = "";
  sendChatMessage(text);
});

$("chat-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("chat-form").requestSubmit();
  }
});

$("quick-prompts").addEventListener("click", (e) => {
  const btn = e.target.closest(".chip");
  if (btn?.dataset.prompt) sendChatMessage(btn.dataset.prompt);
});

$("btn-new-chat").addEventListener("click", () => {
  state.sessionId = null;
  resetChatWelcome();
});

$("cart-content").addEventListener("click", async (e) => {
  const btn = e.target.closest(".qty-btn");
  if (!btn) return;
  try {
    state.cart = await apiFetch(`/api/cart/items/${btn.dataset.dish}`, {
      method: "PATCH",
      body: JSON.stringify({ quantity: Number(btn.dataset.qty) }),
    });
    state.preview = null;
    renderCart();
  } catch (err) {
    showToast(err.message);
  }
});

$("btn-clear-cart").addEventListener("click", async () => {
  try {
    state.cart = await apiFetch("/api/cart", { method: "DELETE" });
    state.preview = null;
    renderCart();
  } catch (err) {
    showToast(err.message);
  }
});

$("btn-preview").addEventListener("click", handlePreviewOrder);
$("btn-place-order").addEventListener("click", handlePlaceOrder);

$("order-history").addEventListener("click", (e) => {
  const row = e.target.closest(".history-row");
  if (row?.dataset.orderId) startOrderStream(row.dataset.orderId);
});

$("explore-form").addEventListener("submit", (e) => {
  e.preventDefault();
  runExploreSearch($("explore-query").value.trim());
});

$("explore-results").addEventListener("click", async (e) => {
  const btn = e.target.closest(".btn-add-dish");
  if (!btn) return;
  try {
    state.cart = await apiFetch("/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dish_id: btn.dataset.dish, quantity: 1 }),
    });
    state.preview = null;
    renderCart();
    showToast("Added to cart!");
  } catch (err) {
    showToast(err.message);
  }
});

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
    tab.classList.add("active");
    $(`pane-${tab.dataset.tab}`).classList.add("active");
  });
});

$("btn-open-profile").addEventListener("click", () => {
  if (state.profile) syncProfileForm(state.profile);
  $("profile-modal").classList.remove("hidden");
});

$("btn-close-profile").addEventListener("click", () => {
  $("profile-modal").classList.add("hidden");
});

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => syncProfileForm(PRESETS[btn.dataset.preset]));
});

$("profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const allergens = Array.from(document.querySelectorAll('input[name="allergen"]:checked')).map(
    (cb) => cb.value
  );
  await activateProfile({
    city: $("prof-city").value,
    diet: $("prof-diet").value,
    budget: Number($("prof-budget").value),
    allergens,
  });
  $("profile-modal").classList.add("hidden");
});

bootstrap();
