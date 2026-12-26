(() => {
  "use strict";

  const WORKER_BASE_URL = "https://lively-violet-4277.guptagudiya080.workers.dev";
  const DEFAULT_LOGO = "./assets/logo.png";
  const DEFAULT_BANNER = "./assets/banner.png";
  const PLACEHOLDER_SVG =
    "data:image/svg+xml;charset=UTF-8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><rect width="320" height="320" fill="#eef2f8"/><rect x="88" y="108" width="144" height="104" rx="14" fill="#d9e2f2"/><path d="M112 184l34-36 26 26 18-18 28 28H112z" fill="#9fb2d4"/><circle cx="136" cy="136" r="10" fill="#c8102e"/><text x="160" y="248" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="700" fill="#0b1f4d">Vikash Traders</text></svg>`
    );

  const LS = {
    lang: "vt_lang",
    langPicked: "vt_lang_picked",
    dark: "vt_dark",
    notifs: "vt_notifs",
    deviceId: "vt_device_id",
    lastNoticeId: "vt_last_notice_id",
    lastProductIds: "vt_last_product_ids",
    cart: "vt_cart",
    list: "vt_list",
    delivery: "vt_delivery",
    user: "vt_user"
  };

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore quota errors */
    }
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(fileId) {
    const clean = String(fileId ?? "").trim();
    if (!clean) return "";
    if (clean.startsWith("http://") || clean.startsWith("https://")) return clean;
    return `${WORKER_BASE_URL}/image?id=${encodeURIComponent(clean)}`;
  }

  function formatRupee(amount) {
    const n = Number(amount);
    const clean = Number.isFinite(n) && n >= 0 ? n : 0;
    return "₹" + clean.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  }

  function sanitizePhoneForWa(raw) {
    const d = String(raw ?? "").replace(/\D/g, "");
    if (d.length === 10) return "91" + d;
    if (d.length === 11 && d.startsWith("0")) return "91" + d.slice(1);
    return d;
  }

  function shortDate() {
    return new Date().toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });
  }

  function fullDate() {
    return new Date().toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function getOrCreateDeviceId() {
    let id = localStorage.getItem(LS.deviceId);
    if (!id) {
      id = "web_" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
      localStorage.setItem(LS.deviceId, id);
    }
    return id;
  }

  function makeId(prefix = "id") {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function safePrice(val) {
    const n = Number(String(val ?? "").replace(/[₹,\s]/g, ""));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }

  // Global State
  const state = {
    lang: localStorage.getItem(LS.lang) === "hi" ? "hi" : "en",
    langPicked: localStorage.getItem(LS.langPicked) === "1",
    pickerSelection: localStorage.getItem(LS.lang) === "hi" ? "hi" : "en",
    darkMode: localStorage.getItem(LS.dark) === "1",
    notifsEnabled: localStorage.getItem(LS.notifs) !== "0",
    tab: "home",
    search: "",
    selectedCategory: "All",
    isLoading: true,
    error: null,
    shopSetup: {
      shopName: "Vikash Traders",
      ownerName: "",
      mobile: "",
      address: "Shop Smart... Live Better...",
      logoId: "",
      bannerId: ""
    },
    categories: [],
    products: [],
    questions: [],
    notice: null,
    totalUsers: 0,
    cart: Array.isArray(readJson(LS.cart, [])) ? readJson(LS.cart, []) : [],
    list: Array.isArray(readJson(LS.list, [])) ? readJson(LS.list, []) : [],
    delivery: readJson(LS.delivery, { name: "", mobile: "", address: "" }) || { name: "", mobile: "", address: "" },
    user: readJson(LS.user, null),
    authMode: "login",
    adminUnlocked: false,
    adminTab: "add_product",
    adminBusy: false,
    qaBusy: false,
    activeDetailId: null,
    activeDetailPhotoIdx: 0,
    activeModal: null, // 'detail' | 'qa' | 'edit' | 'delete'
    pendingDeleteProduct: null,
    editingProduct: null,
    editKeptImages: [],
    editNewFiles: [],
    addProductFiles: [],
    logoFile: null,
    bannerFile: null
  };

  function t() {
    return window.VT_STRINGS[state.lang] || window.VT_STRINGS.en;
  }

  let toastTimer = null;
  function showToast(msg, isError = false) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.toggle("error", Boolean(isError));
    el.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  // API helpers
  async function apiGet(path) {
    const res = await fetch(`${WORKER_BASE_URL}${path}`, { cache: "no-store" });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if (!res.ok) {
      throw new Error(
        (json && (json.error || json.message)) ||
          (text.includes("1101") ? "Server crashed (500 / 1101). Check SHOP_KV binding." : `Server error (${res.status})`)
      );
    }
    return json;
  }

  async function apiPostJson(path, body) {
    const res = await fetch(`${WORKER_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if (!res.ok) {
      throw new Error(
        (json && (json.error || json.message)) || `Server error (${res.status})`
      );
    }
    if (json && json.success === false) {
      throw new Error(json.error || json.message || "Request failed.");
    }
    return json;
  }

  async function compressImage(file) {
    if (!file || file.size <= 1_200_000) return file;
    return new Promise((resolve) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        const maxDim = 1280;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const scale = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob && blob.size < file.size) {
              resolve(new File([blob], (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }));
            } else {
              resolve(file);
            }
          },
          "image/jpeg",
          0.82
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(file);
      };
      img.src = objUrl;
    });
  }

  async function uploadPhoto(file) {
    const ready = await compressImage(file);
    const fd = new FormData();
    fd.append("photo", ready);
    const res = await fetch(`${WORKER_BASE_URL}/upload-photo`, { method: "POST", body: fd });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.success === false) {
      throw new Error((json && (json.error || json.message)) || "Photo upload failed.");
    }
    const id = json.file_id || json.fileId || json.id;
    if (!id) throw new Error("Missing photo file_id from server.");
    return id;
  }

  function normalizeCategories(raw) {
    const arr = Array.isArray(raw) ? raw : (raw && (raw.categories || raw.data)) || [];
    const out = [];
    for (const item of arr) {
      const val = (typeof item === "string" ? item : item?.name || item?.title || "").trim();
      if (val && val.toLowerCase() !== "all" && !out.some((x) => x.toLowerCase() === val.toLowerCase())) {
        out.push(val);
      }
    }
    return out;
  }

  function normalizeProducts(raw) {
    const arr = Array.isArray(raw) ? raw : (raw && (raw.products || raw.items || raw.data)) || [];
    const map = new Map();
    for (const obj of arr) {
      if (!obj || typeof obj !== "object") continue;
      const id = String(obj.id || makeId("prod")).trim();
      const rawImgs = Array.isArray(obj.images)
        ? obj.images
        : Array.isArray(obj.photos)
        ? obj.photos
        : obj.image || obj.photo || obj.imageId || obj.file_id
        ? [obj.image || obj.photo || obj.imageId || obj.file_id]
        : [];
      const images = [...new Set(rawImgs.map((x) => String(x ?? "").trim()).filter((x) => x && x !== "null"))];
      const parsed = {
        id,
        name: String(obj.name || obj.title || "Unnamed Product").trim(),
        description: String(obj.description || "").trim(),
        price: safePrice(obj.price),
        category: String(obj.category || "").trim(),
        keywords: Array.isArray(obj.keywords) ? obj.keywords.join(", ") : String(obj.keywords || "").trim(),
        images,
        outOfStock: Boolean(obj.outOfStock) || String(obj.stock || "").toLowerCase() === "out",
        createdAt: Number(obj.createdAt || 0)
      };
      const existing = map.get(id);
      if (!existing || (existing.images.length === 0 && parsed.images.length > 0)) {
        map.set(id, parsed);
      }
    }
    return Array.from(map.values());
  }

  function normalizeQuestions(raw) {
    const arr = Array.isArray(raw) ? raw : (raw && (raw.questions || raw.data)) || [];
    const map = new Map();
    for (const obj of arr) {
      if (!obj || typeof obj !== "object") continue;
      const question = String(obj.question || obj.text || "").trim();
      if (!question) continue;
      const id = String(obj.id || makeId("qa")).trim();
      const parsed = {
        id,
        productId: String(obj.productId || "").trim(),
        productName: String(obj.productName || "").trim(),
        customerName: String(obj.customerName || obj.userName || obj.user || "Customer").trim(),
        question,
        reply: String(obj.reply || obj.answer || "").trim(),
        timestamp: String(obj.timestamp || obj.createdAt || "").trim()
      };
      const existing = map.get(id);
      if (!existing || (!existing.reply && parsed.reply)) {
        map.set(id, parsed);
      }
    }
    return Array.from(map.values());
  }

  function maybeNotify(title, body) {
    if (!state.notifsEnabled) return;
    if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(title, { body, icon: DEFAULT_LOGO });
      } catch { /* ignore */ }
    }
  }

  let loadingInFlight = false;
  async function loadAllData(initial = false) {
    if (loadingInFlight) return;
    loadingInFlight = true;
    if (initial && state.products.length === 0) state.isLoading = true;
    state.error = null;
    render();

    try {
      const [setupRes, catsRes, prodsRes, qaRes, noticeRes, trackRes] = await Promise.allSettled([
        apiGet("/shop-setup"),
        apiGet("/categories"),
        apiGet("/products"),
        apiGet("/questions"),
        apiGet("/notice"),
        apiPostJson("/track-user", { deviceId: getOrCreateDeviceId() })
      ]);

      const errs = [];
      if (setupRes.status === "fulfilled" && setupRes.value) {
        const s = setupRes.value.setup || setupRes.value.data || setupRes.value;
        state.shopSetup = {
          shopName: (s.shopName || "").trim() || "Vikash Traders",
          ownerName: (s.ownerName || "").trim(),
          mobile: (s.mobile || "").trim(),
          address: (s.address || "").trim() || "Shop Smart... Live Better...",
          logoId: (s.logoId || "").trim(),
          bannerId: (s.bannerId || "").trim()
        };
      } else if (setupRes.status === "rejected") errs.push(setupRes.reason.message);

      if (catsRes.status === "fulfilled") {
        state.categories = normalizeCategories(catsRes.value);
        if (state.selectedCategory !== "All" && !state.categories.some((c) => c.toLowerCase() === state.selectedCategory.toLowerCase())) {
          state.selectedCategory = "All";
        }
      } else errs.push(catsRes.reason.message);

      if (prodsRes.status === "fulfilled") {
        const fresh = normalizeProducts(prodsRes.value);
        const prevIdsRaw = localStorage.getItem(LS.lastProductIds);
        if (prevIdsRaw) {
          const prevSet = new Set(prevIdsRaw.split(",").filter(Boolean));
          const added = fresh.filter((p) => !prevSet.has(p.id));
          if (added.length > 0) {
            maybeNotify(state.shopSetup.shopName, added.length === 1 ? `New item: ${added[0].name}` : `${added.length} new items added!`);
          }
        }
        localStorage.setItem(LS.lastProductIds, fresh.map((p) => p.id).join(","));
        state.products = fresh;
      } else errs.push(prodsRes.reason.message);

      if (qaRes.status === "fulfilled") {
        state.questions = normalizeQuestions(qaRes.value);
      }

      if (noticeRes.status === "fulfilled" && noticeRes.value) {
        const n = noticeRes.value.notice || noticeRes.value.data || noticeRes.value;
        const title = String(n.title || "").trim();
        const message = String(n.message || "").trim();
        if (title || message) {
          const id = String(n.id || `${title}:${message}`);
          state.notice = { id, title, message };
          const prevNotice = localStorage.getItem(LS.lastNoticeId);
          if (prevNotice && prevNotice !== id) {
            maybeNotify(title || state.shopSetup.shopName, message);
          }
          localStorage.setItem(LS.lastNoticeId, id);
        } else {
          state.notice = null;
        }
      }

      if (trackRes.status === "fulfilled" && trackRes.value) {
        state.totalUsers = Number(trackRes.value.totalUsers ?? trackRes.value.count ?? 0) || 0;
      }

      if (state.products.length === 0 && errs.length > 0) {
        state.error = errs[0];
      }
    } finally {
      state.isLoading = false;
      loadingInFlight = false;
      render();
    }
  }

  function filteredProducts() {
    const q = state.search.trim().toLowerCase();
    return state.products.filter((p) => {
      const catOk = state.selectedCategory === "All" || p.category.toLowerCase() === state.selectedCategory.toLowerCase();
      const qOk =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.keywords.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }

  function saveCart() {
    writeJson(LS.cart, state.cart);
  }
  function saveList() {
    writeJson(LS.list, state.list);
  }

  function addToCart(product) {
    if (product.outOfStock) return showToast(t().outOfStock, true);
    const idx = state.cart.findIndex((c) => c.productId === product.id);
    if (idx >= 0) state.cart[idx].quantity += 1;
    else {
      state.cart.push({
        productId: product.id,
        name: product.name,
        price: product.price,
        imageId: product.images[0] || "",
        quantity: 1
      });
    }
    saveCart();
    updateBadges();
    showToast(`${product.name} → ${t().cartShort}`);
  }

  function addToList(product) {
    if (product.outOfStock) return showToast(t().outOfStock, true);
    const idx = state.list.findIndex((i) => !i.isCustom && i.id === product.id);
    if (idx >= 0) state.list[idx].quantity += 1;
    else {
      state.list.push({
        id: product.id,
        name: product.name,
        price: product.price,
        quantity: 1,
        isCustom: false
      });
    }
    saveList();
    updateBadges();
    showToast(`${product.name} → ${t().listShort}`);
  }

  function updateBadges() {
    const cartCount = state.cart.reduce((s, i) => s + (i.quantity || 1), 0);
    const listCount = state.list.reduce((s, i) => s + (i.quantity || 1), 0);
    const setBadge = (id, val) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = val > 99 ? "99+" : String(val);
      el.classList.toggle("hidden", val <= 0);
    };
    setBadge("header-cart-badge", cartCount);
    setBadge("mob-cart-badge", cartCount);
    setBadge("header-list-badge", listCount);
    setBadge("mob-list-badge", listCount);
    const deskCart = document.getElementById("desktop-cart-count");
    if (deskCart) {
      deskCart.style.display = cartCount > 0 ? "inline-block" : "none";
      deskCart.textContent = String(Math.min(cartCount, 99));
    }
  }

  function applyThemeAndI18n() {
    document.body.classList.toggle("dark", state.darkMode);
    document.documentElement.lang = state.lang;
    const s = t();
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const k = el.getAttribute("data-i18n");
      if (s[k]) el.textContent = s[k];
    });
    const searchInput = document.getElementById("search-input");
    if (searchInput) searchInput.placeholder = s.searchHint;
    const footer = document.getElementById("site-footer");
    if (footer) footer.textContent = s.footerLine;

    // Language overlay
    const overlay = document.getElementById("language-overlay");
    overlay.classList.toggle("hidden", state.langPicked);
    if (!state.langPicked) {
      overlay.querySelectorAll(".lang-option").forEach((btn) => {
        const isSel = btn.getAttribute("data-pick-lang") === state.pickerSelection;
        btn.classList.toggle("selected", isSel);
        btn.querySelector(".lang-check").textContent = isSel ? "●" : "○";
      });
      document.getElementById("confirm-lang-btn").textContent =
        state.pickerSelection === "hi" ? "आगे बढ़ें →" : "Continue →";
    }
  }

  function renderHeader() {
    const logoEl = document.getElementById("header-logo");
    const remoteLogo = safeUrl(state.shopSetup.logoId);
    const desiredLogo = remoteLogo || DEFAULT_LOGO;
    if (logoEl.dataset.src !== desiredLogo) {
      logoEl.dataset.src = desiredLogo;
      logoEl.onerror = () => {
        logoEl.onerror = null;
        logoEl.src = DEFAULT_LOGO;
      };
      logoEl.src = desiredLogo;
    }
    document.getElementById("header-shop-name").textContent = state.shopSetup.shopName || "Vikash Traders";
    document.getElementById("header-shop-address").textContent = state.shopSetup.address || "Shop Smart... Live Better...";

    // Search bar only prominent on Home tab
    document.getElementById("header-search-wrap").classList.toggle("hidden", state.tab !== "home");
    document.getElementById("search-clear-btn").classList.toggle("hidden", !state.search);

    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === state.tab);
    });
    updateBadges();
  }

  function renderHome() {
    const s = t();
    // Notice
    const noticeEl = document.getElementById("notice-banner");
    if (state.notice && (state.notice.title || state.notice.message)) {
      noticeEl.classList.remove("hidden");
      document.getElementById("notice-title").textContent = state.notice.title || s.latestUpdate;
      document.getElementById("notice-msg").textContent = state.notice.message;
    } else {
      noticeEl.classList.add("hidden");
    }

    // Banner: Always prefer uploaded Vikash Traders white/red banner cleanly; load remote only if set AND valid
    const bannerEl = document.getElementById("hero-banner-img");
    const desiredBanner = DEFAULT_BANNER;
    if (bannerEl.dataset.src !== desiredBanner) {
      bannerEl.dataset.src = desiredBanner;
      bannerEl.src = desiredBanner;
    }

    // Q&A card
    document.getElementById("home-qa-title").textContent = `${s.askShopTitle} (${state.questions.length})`;
    document.getElementById("home-qa-sub").textContent = s.askShopSubtitle;
    document.getElementById("home-qa-btn").textContent = s.askShopBtn;

    // Categories
    const allCats = ["All", ...state.categories];
    const chipsEl = document.getElementById("category-chips");
    chipsEl.innerHTML = allCats
      .map((cat) => {
        const label = cat === "All" ? s.all : cat;
        const active = cat === state.selectedCategory ? "active" : "";
        return `<button type="button" class="chip ${active}" data-cat="${esc(cat)}">${esc(label)}</button>`;
      })
      .join("");
    chipsEl.querySelectorAll("[data-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedCategory = btn.getAttribute("data-cat");
        renderHome();
      });
    });

    const list = filteredProducts();
    document.getElementById("catalog-title").textContent = state.selectedCategory === "All" ? s.shopCatalog : state.selectedCategory;
    document.getElementById("catalog-count").textContent = `${list.length} ${s.itemsAvailable}`;

    const content = document.getElementById("catalog-content");
    if (state.isLoading) {
      content.innerHTML = `<div class="empty-box"><div class="spinner"></div><div>${esc(s.loadingCatalog)}</div></div>`;
      return;
    }
    if (state.error && state.products.length === 0) {
      content.innerHTML = `
        <div class="empty-box" style="border-color:var(--brand-red);">
          <div class="empty-icon">⚠️</div>
          <p style="margin:0 0 14px;color:var(--brand-red);font-weight:600;">${esc(state.error)}</p>
          <button type="button" id="retry-btn" class="btn btn-primary">${esc(s.retry)}</button>
        </div>`;
      document.getElementById("retry-btn").addEventListener("click", () => loadAllData(true));
      return;
    }
    if (list.length === 0) {
      const hasFilter = state.search.trim() || state.selectedCategory !== "All";
      content.innerHTML = `
        <div class="empty-box">
          <div class="empty-icon">🛍️</div>
          <h3 style="margin:0 0 6px;">${esc(s.noProductsTitle)}</h3>
          <p style="margin:0 0 14px;color:var(--text-muted);font-size:0.9rem;">${esc(s.noProductsHint)}</p>
          <button type="button" id="empty-action-btn" class="btn btn-navy">${esc(hasFilter ? s.clearFilters : s.refresh)}</button>
        </div>`;
      document.getElementById("empty-action-btn").addEventListener("click", () => {
        if (hasFilter) {
          state.search = "";
          state.selectedCategory = "All";
          document.getElementById("search-input").value = "";
          render();
        } else {
          loadAllData(false);
        }
      });
      return;
    }

    content.innerHTML = `<div class="product-grid">${list
      .map((p) => {
        const imgUrl = safeUrl(p.images[0]) || PLACEHOLDER_SVG;
        return `
        <article class="product-card" data-open-id="${esc(p.id)}">
          <div class="product-thumb-wrap">
            <img class="product-thumb" src="${esc(imgUrl)}" alt="${esc(p.name)}" loading="lazy" data-fallback="1" />
            ${p.outOfStock ? `<div class="oos-overlay"><span class="oos-badge">${esc(s.outOfStock)}</span></div>` : p.category ? `<span class="product-cat-tag">${esc(p.category)}</span>` : ""}
          </div>
          <div class="product-body">
            <div class="product-name">${esc(p.name)}</div>
            <div class="product-price">${esc(formatRupee(p.price))}</div>
            <div class="card-actions">
              <button type="button" class="btn btn-primary btn-sm" data-add-cart="${esc(p.id)}" ${p.outOfStock ? "disabled" : ""}>🛒 ${esc(s.cartShort)}</button>
              <button type="button" class="btn btn-outline btn-sm" data-add-list="${esc(p.id)}" ${p.outOfStock ? "disabled" : ""}>🧾 ${esc(s.listShort)}</button>
            </div>
          </div>
        </article>`;
      })
      .join("")}</div>`;

    attachImgFallbacks(content);
    content.querySelectorAll("[data-open-id]").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        openProductDetail(card.getAttribute("data-open-id"));
      });
    });
    content.querySelectorAll("[data-add-cart]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const prod = state.products.find((p) => p.id === btn.getAttribute("data-add-cart"));
        if (prod) addToCart(prod);
      });
    });
    content.querySelectorAll("[data-add-list]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const prod = state.products.find((p) => p.id === btn.getAttribute("data-add-list"));
        if (prod) addToList(prod);
      });
    });
  }

  function attachImgFallbacks(root) {
    root.querySelectorAll("img[data-fallback]").forEach((img) => {
      img.addEventListener("error", () => {
        if (img.src !== PLACEHOLDER_SVG) img.src = PLACEHOLDER_SVG;
      }, { once: true });
    });
  }

  function renderList() {
    const s = t();
    const container = document.getElementById("view-list");
    const total = state.list.reduce((sum, i) => sum + safePrice(i.price) * (i.quantity || 1), 0);

    container.innerHTML = `
      <div class="section-head">
        <div>
          <h2 class="section-title">${esc(s.parchiTitle)}</h2>
          <div class="section-sub">${esc(s.parchiSubtitle)}</div>
        </div>
        ${state.list.length ? `<button type="button" id="clear-list-btn" class="btn btn-danger btn-sm">${esc(s.clearSlip)}</button>` : ""}
      </div>

      <div class="card">
        <h3 class="card-title">➕ ${esc(s.addCustomItem)}</h3>
        <div class="field">
          <input id="custom-item-name" class="input" type="text" placeholder="${esc(s.itemNameHint)}" />
        </div>
        <div class="row">
          <input id="custom-item-price" class="input flex-1" type="number" step="0.01" min="0" placeholder="${esc(s.estPrice)}" />
          <input id="custom-item-qty" class="input" style="width:82px;" type="number" min="1" value="1" placeholder="${esc(s.qty)}" />
          <button type="button" id="add-custom-btn" class="btn btn-navy">${esc(s.add)}</button>
        </div>
      </div>

      ${
        state.list.length === 0
          ? `<div class="empty-box"><div class="empty-icon">🧾</div><h3 style="margin:0 0 6px;">${esc(s.parchiEmptyTitle)}</h3><p style="margin:0;color:var(--text-muted);font-size:0.9rem;">${esc(s.parchiEmptyHint)}</p></div>`
          : `
        <div class="row" style="max-width:560px;margin:0 auto 12px;">
          <button type="button" id="save-parchi-png" class="btn btn-primary flex-1">⬇️ ${esc(s.savePng)}</button>
          <button type="button" id="share-parchi-btn" class="btn btn-outline flex-1">📤 ${esc(s.share)}</button>
        </div>
        <div class="parchi-card">
          <div class="parchi-top-bar"></div>
          <div class="parchi-body">
            <img class="parchi-logo" src="${esc(safeUrl(state.shopSetup.logoId) || DEFAULT_LOGO)}" alt="logo" onerror="this.onerror=null;this.src='${DEFAULT_LOGO}';" />
            <div class="parchi-shop">${esc(state.shopSetup.shopName || "Vikash Traders")}</div>
            ${state.shopSetup.ownerName ? `<div class="parchi-meta">Prop: ${esc(state.shopSetup.ownerName)}</div>` : ""}
            ${state.shopSetup.mobile ? `<div class="parchi-meta">Ph: ${esc(state.shopSetup.mobile)}</div>` : ""}
            ${state.shopSetup.address ? `<div class="parchi-meta">${esc(state.shopSetup.address)}</div>` : ""}
            <div class="parchi-dash"></div>
            <div class="parchi-badge">★ SAMAN KI PARCHI ★</div>
            <div class="parchi-meta">Date: ${esc(shortDate())}</div>
            <div class="parchi-dash"></div>
            <div class="parchi-table-head">
              <div>ITEM</div><div style="text-align:center;">QTY</div><div class="amt">AMT</div>
            </div>
            <div class="parchi-dash"></div>
            ${state.list
              .map(
                (item, idx) => `
              <div class="parchi-row">
                <div>${idx + 1}. ${esc(item.name)}</div>
                <div class="stepper" style="border-color:var(--parchi-border);background:#fff;">
                  <button type="button" data-list-dec="${esc(item.id)}" style="color:#B33F14;width:28px;height:28px;">−</button>
                  <span style="min-width:22px;color:#221E18;">${item.quantity}</span>
                  <button type="button" data-list-inc="${esc(item.id)}" style="color:#221E18;width:28px;height:28px;">+</button>
                </div>
                <div class="amt">${item.price > 0 ? esc(formatRupee(item.price * item.quantity)) : "—"}</div>
              </div>`
              )
              .join("")}
            <div class="parchi-dash"></div>
            <div class="parchi-total-row">
              <span>${esc(s.totalEstimate)}</span>
              <span class="parchi-total-amt">${esc(formatRupee(total))}</span>
            </div>
            <div class="parchi-dash"></div>
            <div class="parchi-meta">${esc(s.parchiThanks)}</div>
          </div>
        </div>`
      }
    `;

    const clearBtn = document.getElementById("clear-list-btn");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        state.list = [];
        saveList();
        render();
      });
    }
    document.getElementById("add-custom-btn").addEventListener("click", () => {
      const name = document.getElementById("custom-item-name").value.trim();
      const price = safePrice(document.getElementById("custom-item-price").value);
      const qty = Math.max(1, parseInt(document.getElementById("custom-item-qty").value || "1", 10) || 1);
      if (!name) return showToast(s.itemNameHint, true);
      state.list.push({ id: makeId("custom"), name, price, quantity: qty, isCustom: true });
      saveList();
      render();
      showToast(`${name} → ${s.listShort}`);
    });
    container.querySelectorAll("[data-list-dec]").forEach((btn) => {
      btn.addEventListener("click", () => changeListQty(btn.getAttribute("data-list-dec"), -1));
    });
    container.querySelectorAll("[data-list-inc]").forEach((btn) => {
      btn.addEventListener("click", () => changeListQty(btn.getAttribute("data-list-inc"), 1));
    });
    const savePngBtn = document.getElementById("save-parchi-png");
    if (savePngBtn) savePngBtn.addEventListener("click", () => exportParchi(false));
    const shareBtn = document.getElementById("share-parchi-btn");
    if (shareBtn) shareBtn.addEventListener("click", () => exportParchi(true));
  }

  function changeListQty(id, delta) {
    const idx = state.list.findIndex((i) => i.id === id);
    if (idx < 0) return;
    const next = state.list[idx].quantity + delta;
    if (next <= 0) state.list.splice(idx, 1);
    else state.list[idx].quantity = next;
    saveList();
    render();
  }

  async function renderParchiCanvasBlob() {
    const width = 1080;
    const pad = 64;
    const cw = width - pad * 2;
    const total = state.list.reduce((s, i) => s + i.price * i.quantity, 0);
    const estHeight = 520 + state.list.length * 64 + (state.shopSetup.address ? 56 : 0);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.max(760, estHeight);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ECE5D5";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = "#FFFDF5";
    ctx.strokeStyle = "#D8CCB2";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(28, 28, width - 56, canvas.height - 56, 28);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#C8102E";
    ctx.fillRect(28, 28, width - 56, 18);

    let y = 106;
    ctx.textAlign = "center";
    ctx.fillStyle = "#0B1F4D";
    ctx.font = "800 48px sans-serif";
    ctx.fillText(state.shopSetup.shopName || "Vikash Traders", width / 2, y);
    y += 42;

    ctx.fillStyle = "#6B6254";
    ctx.font = "28px sans-serif";
    if (state.shopSetup.ownerName) {
      ctx.fillText(`Prop: ${state.shopSetup.ownerName}`, width / 2, y);
      y += 38;
    }
    if (state.shopSetup.mobile) {
      ctx.fillText(`Ph: ${state.shopSetup.mobile}`, width / 2, y);
      y += 38;
    }
    if (state.shopSetup.address) {
      ctx.fillText(state.shopSetup.address.slice(0, 62), width / 2, y);
      y += 44;
    }

    const dash = () => {
      ctx.save();
      ctx.setLineDash([14, 10]);
      ctx.strokeStyle = "#D8CCB2";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(pad, y);
      ctx.lineTo(width - pad, y);
      ctx.stroke();
      ctx.restore();
    };

    dash(); y += 44;
    ctx.fillStyle = "#B33F14";
    ctx.font = "700 28px monospace";
    ctx.fillText("★ SAMAN KI PARCHI ★", width / 2, y); y += 36;
    ctx.fillStyle = "#6B6254";
    ctx.font = "24px sans-serif";
    ctx.fillText(`Date: ${fullDate()}`, width / 2, y); y += 30;
    dash(); y += 40;

    ctx.fillStyle = "#221E18";
    ctx.font = "700 28px monospace";
    ctx.textAlign = "left";
    ctx.fillText("ITEM", pad, y);
    ctx.textAlign = "center";
    ctx.fillText("QTY", pad + cw * 0.65, y);
    ctx.textAlign = "right";
    ctx.fillText("AMT", width - pad, y);
    y += 22;
    dash(); y += 42;

    ctx.font = "28px monospace";
    state.list.forEach((item, idx) => {
      ctx.fillStyle = "#221E18";
      ctx.textAlign = "left";
      ctx.fillText(`${idx + 1}. ${item.name.slice(0, 26)}`, pad, y);
      ctx.textAlign = "center";
      ctx.fillText(`× ${item.quantity}`, pad + cw * 0.65, y);
      ctx.textAlign = "right";
      ctx.fillText(item.price > 0 ? formatRupee(item.price * item.quantity) : "—", width - pad, y);
      y += 56;
    });

    y += 8; dash(); y += 52;
    ctx.textAlign = "left";
    ctx.fillStyle = "#221E18";
    ctx.font = "700 34px monospace";
    ctx.fillText("TOTAL ESTIMATE", pad, y);
    ctx.textAlign = "right";
    ctx.fillStyle = "#B33F14";
    ctx.font = "700 38px monospace";
    ctx.fillText(formatRupee(total), width - pad, y);
    y += 40; dash(); y += 50;

    ctx.textAlign = "center";
    ctx.fillStyle = "#6B6254";
    ctx.font = "26px sans-serif";
    ctx.fillText(t().parchiThanks, width / 2, y);

    return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  }

  async function exportParchi(share) {
    try {
      const blob = await renderParchiCanvasBlob();
      const file = new File([blob], `VikashTraders_Parchi_${Date.now()}.png`, { type: "image/png" });
      if (share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: `${state.shopSetup.shopName} — Saman Ki Parchi`, files: [file] });
        return;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      showToast("Parchi PNG downloaded!");
    } catch (e) {
      if (e && e.name !== "AbortError") showToast("Could not export Parchi.", true);
    }
  }

  function renderCart() {
    const s = t();
    const container = document.getElementById("view-cart");
    const totalItems = state.cart.reduce((sum, i) => sum + i.quantity, 0);
    const totalBill = state.cart.reduce((sum, i) => sum + i.price * i.quantity, 0);

    if (state.cart.length === 0) {
      container.innerHTML = `
        <div class="section-head"><h2 class="section-title">${esc(s.cartTitle)}</h2></div>
        <div class="empty-box">
          <div class="empty-icon">🛒</div>
          <h3 style="margin:0 0 6px;">${esc(s.cartEmptyTitle)}</h3>
          <p style="margin:0 0 16px;color:var(--text-muted);font-size:0.9rem;">${esc(s.cartEmptyHint)}</p>
          <button type="button" id="browse-home-btn" class="btn btn-primary">${esc(s.browseProducts)}</button>
        </div>`;
      document.getElementById("browse-home-btn").addEventListener("click", () => switchTab("home"));
      return;
    }

    container.innerHTML = `
      <div class="section-head">
        <div>
          <h2 class="section-title">${esc(s.cartTitle)}</h2>
          <div class="section-sub">${totalItems} ${esc(s.totalItems)}</div>
        </div>
        <button type="button" id="clear-cart-btn" class="btn btn-danger btn-sm">${esc(s.clearAll)}</button>
      </div>
      <div class="two-col">
        <div>
          ${state.cart
            .map((item) => {
              const imgUrl = safeUrl(item.imageId) || PLACEHOLDER_SVG;
              return `
            <div class="cart-item">
              <img class="cart-thumb" src="${esc(imgUrl)}" alt="${esc(item.name)}" data-fallback="1" />
              <div class="flex-1">
                <div style="font-weight:700;font-size:0.94rem;">${esc(item.name)}</div>
                <div style="font-size:0.8rem;color:var(--text-muted);margin:2px 0 8px;">${esc(formatRupee(item.price))} ${esc(s.each)}</div>
                <div class="row space-between">
                  <div class="stepper">
                    <button type="button" data-cart-dec="${esc(item.productId)}">−</button>
                    <span>${item.quantity}</span>
                    <button type="button" data-cart-inc="${esc(item.productId)}">+</button>
                  </div>
                  <div style="font-weight:800;font-size:1.05rem;">${esc(formatRupee(item.price * item.quantity))}</div>
                </div>
              </div>
              <button type="button" class="btn btn-danger btn-sm" data-cart-del="${esc(item.productId)}" aria-label="Remove">🗑</button>
            </div>`;
            })
            .join("")}
        </div>
        <div>
          <div class="card">
            <h3 class="card-title">🧮 ${esc(s.billSummary)}</h3>
            <div class="row space-between" style="color:var(--text-muted);font-size:0.92rem;margin-bottom:8px;">
              <span>${esc(s.totalItems)}</span><strong>${totalItems}</strong>
            </div>
            <div style="border-top:1px solid var(--border);padding-top:10px;" class="row space-between">
              <strong style="font-size:1.1rem;">${esc(s.totalBill)}</strong>
              <strong style="font-size:1.35rem;color:var(--brand-red);">${esc(formatRupee(totalBill))}</strong>
            </div>
          </div>

          <div class="card">
            <h3 class="card-title">🚚 ${esc(s.deliveryDetails)}</h3>
            <div class="field">
              <label>${esc(s.yourName)}</label>
              <input id="del-name" class="input" type="text" value="${esc(state.delivery.name)}" />
            </div>
            <div class="field">
              <label>${esc(s.mobileNumber)}</label>
              <input id="del-mobile" class="input" type="tel" value="${esc(state.delivery.mobile)}" />
            </div>
            <div class="field">
              <label>${esc(s.deliveryAddress)}</label>
              <textarea id="del-address" class="textarea" rows="2">${esc(state.delivery.address)}</textarea>
            </div>
            <button type="button" id="wa-order-btn" class="btn btn-whatsapp">💬 ${esc(s.orderWhatsApp)}</button>
          </div>
        </div>
      </div>`;

    attachImgFallbacks(container);
    document.getElementById("clear-cart-btn").addEventListener("click", () => {
      state.cart = [];
      saveCart();
      render();
    });
    container.querySelectorAll("[data-cart-dec]").forEach((b) =>
      b.addEventListener("click", () => changeCartQty(b.getAttribute("data-cart-dec"), -1))
    );
    container.querySelectorAll("[data-cart-inc]").forEach((b) =>
      b.addEventListener("click", () => changeCartQty(b.getAttribute("data-cart-inc"), 1))
    );
    container.querySelectorAll("[data-cart-del]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.getAttribute("data-cart-del");
        state.cart = state.cart.filter((i) => i.productId !== id);
        saveCart();
        render();
      })
    );

    const syncDelivery = () => {
      state.delivery = {
        name: document.getElementById("del-name").value,
        mobile: document.getElementById("del-mobile").value,
        address: document.getElementById("del-address").value
      };
      writeJson(LS.delivery, state.delivery);
    };
    ["del-name", "del-mobile", "del-address"].forEach((id) =>
      document.getElementById(id).addEventListener("input", syncDelivery)
    );

    document.getElementById("wa-order-btn").addEventListener("click", () => {
      syncDelivery();
      const { name, mobile, address } = state.delivery;
      if (!name.trim() || mobile.replace(/\D/g, "").length < 10 || !address.trim()) {
        return showToast(s.fillDeliveryError, true);
      }
      const lines = [
        `*New Order — ${state.shopSetup.shopName}*`,
        `Date: ${fullDate()}`,
        "──────────────────",
        ...state.cart.map((it, idx) => `${idx + 1}. ${it.name} × ${it.quantity} = ${formatRupee(it.price * it.quantity)}`),
        "──────────────────",
        `*Total Bill: ${formatRupee(totalBill)}*`,
        "",
        "*Customer Details:*",
        `Name: ${name.trim()}`,
        `Mobile: ${mobile.trim()}`,
        `Address: ${address.trim()}`
      ];
      const msg = lines.join("\n");
      const phone = sanitizePhoneForWa(state.shopSetup.mobile);
      if (phone.length >= 10) {
        window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
      } else {
        window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
      }
    });
  }

  function changeCartQty(id, delta) {
    const idx = state.cart.findIndex((i) => i.productId === id);
    if (idx < 0) return;
    const next = state.cart[idx].quantity + delta;
    if (next <= 0) state.cart.splice(idx, 1);
    else state.cart[idx].quantity = next;
    saveCart();
    render();
  }

  function renderSettings() {
    const s = t();
    const container = document.getElementById("view-settings");
    container.innerHTML = `
      <div class="section-head">
        <div>
          <h2 class="section-title">${esc(s.settingsTitle)}</h2>
          <div class="section-sub">${esc(s.settingsSubtitle)}</div>
        </div>
        <button type="button" id="settings-refresh-btn" class="btn btn-outline btn-sm">⟳ ${esc(s.refresh)}</button>
      </div>

      <div class="two-col">
        <div>
          <div class="card">
            <h3 class="card-title">🎨 ${esc(s.appearance)}</h3>
            <div class="toggle-row">
              <div>
                <div style="font-weight:700;">🌐 ${esc(s.appLanguage)}</div>
                <div style="font-size:0.8rem;color:var(--text-muted);">${esc(s.appLanguageSub)}</div>
              </div>
              <div class="row" style="gap:6px;">
                <button type="button" class="chip ${state.lang === "en" ? "active" : ""}" data-set-lang="en">English</button>
                <button type="button" class="chip ${state.lang === "hi" ? "active" : ""}" data-set-lang="hi">हिंदी</button>
              </div>
            </div>
            <div class="toggle-row">
              <div>
                <div style="font-weight:700;">🌙 ${esc(s.darkMode)}</div>
                <div style="font-size:0.8rem;color:var(--text-muted);">${esc(s.darkModeSub)}</div>
              </div>
              <label class="switch">
                <input id="toggle-dark" type="checkbox" ${state.darkMode ? "checked" : ""} />
                <span class="slider"></span>
              </label>
            </div>
            <div class="toggle-row">
              <div>
                <div style="font-weight:700;">🔔 ${esc(s.notifications)}</div>
                <div style="font-size:0.8rem;color:var(--text-muted);">${esc(s.notificationsSub)}</div>
              </div>
              <label class="switch">
                <input id="toggle-notifs" type="checkbox" ${state.notifsEnabled ? "checked" : ""} />
                <span class="slider"></span>
              </label>
            </div>
          </div>

          <div class="card">
            <h3 class="card-title">👤 ${esc(s.customerAccount)}</h3>
            ${
              state.user
                ? `<div class="row space-between" style="background:var(--surface-alt);padding:12px;border-radius:10px;">
                    <div>
                      <div style="font-weight:800;">${esc(state.user.name)}</div>
                      <div style="font-size:0.82rem;color:var(--text-muted);">${esc(state.user.phone)}</div>
                    </div>
                    <button type="button" id="cust-logout-btn" class="btn btn-outline btn-sm">${esc(s.signOut)}</button>
                  </div>`
                : `
              <div class="seg-tabs">
                <button type="button" data-auth-mode="login" class="${state.authMode === "login" ? "active" : ""}">${esc(s.login)}</button>
                <button type="button" data-auth-mode="signup" class="${state.authMode === "signup" ? "active" : ""}">${esc(s.signUp)}</button>
              </div>
              ${
                state.authMode === "signup"
                  ? `<div class="field"><label>${esc(s.fullName)}</label><input id="cust-name" class="input" type="text" /></div>`
                  : ""
              }
              <div class="field"><label>${esc(s.mobileNumber)}</label><input id="cust-phone" class="input" type="tel" maxlength="10" /></div>
              <div class="field"><label>${esc(s.password)}</label><input id="cust-pass" class="input" type="password" /></div>
              <button type="button" id="cust-submit-btn" class="btn btn-navy" style="width:100%;">${esc(state.authMode === "login" ? s.login : s.createAccount)}</button>`
            }
          </div>
        </div>

        <div>
          ${state.adminUnlocked ? renderAdminHtml(s) : `
            <div class="card">
              <h3 class="card-title">🔐 ${esc(s.adminSection)}</h3>
              <p style="font-size:0.86rem;color:var(--text-muted);margin:0 0 12px;">${esc(s.adminSubtitle)}</p>
              <div class="field">
                <label>${esc(s.adminPasswordHint)}</label>
                <input id="admin-pass-input" class="input" type="password" autocomplete="current-password" />
              </div>
              <button type="button" id="unlock-admin-btn" class="btn btn-primary" style="width:100%;">${esc(s.unlockAdmin)}</button>
            </div>
          `}
        </div>
      </div>`;

    document.getElementById("settings-refresh-btn").addEventListener("click", () => loadAllData(false));
    container.querySelectorAll("[data-set-lang]").forEach((b) =>
      b.addEventListener("click", () => setLanguage(b.getAttribute("data-set-lang")))
    );
    document.getElementById("toggle-dark").addEventListener("change", (e) => {
      state.darkMode = e.target.checked;
      localStorage.setItem(LS.dark, state.darkMode ? "1" : "0");
      applyThemeAndI18n();
    });
    document.getElementById("toggle-notifs").addEventListener("change", async (e) => {
      if (e.target.checked && "Notification" in window && Notification.permission === "default") {
        const perm = await Notification.requestPermission();
        state.notifsEnabled = perm === "granted";
        e.target.checked = state.notifsEnabled;
      } else {
        state.notifsEnabled = e.target.checked;
      }
      localStorage.setItem(LS.notifs, state.notifsEnabled ? "1" : "0");
    });

    const logoutBtn = document.getElementById("cust-logout-btn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", () => {
        state.user = null;
        localStorage.removeItem(LS.user);
        renderSettings();
      });
    }
    container.querySelectorAll("[data-auth-mode]").forEach((b) =>
      b.addEventListener("click", () => {
        state.authMode = b.getAttribute("data-auth-mode");
        renderSettings();
      })
    );
    const custSubmit = document.getElementById("cust-submit-btn");
    if (custSubmit) {
      custSubmit.addEventListener("click", async () => {
        const phone = document.getElementById("cust-phone").value.replace(/\D/g, "");
        const password = document.getElementById("cust-pass").value;
        const nameEl = document.getElementById("cust-name");
        const name = nameEl ? nameEl.value.trim() : "";
        if (phone.length < 10 || !password) return showToast("Enter valid 10-digit phone & password.", true);
        if (state.authMode === "signup" && !name) return showToast("Enter your full name.", true);
        custSubmit.disabled = true;
        try {
          const data =
            state.authMode === "signup"
              ? await apiPostJson("/signup", { name, phone, password })
              : await apiPostJson("/login", { phone, password });
          const u = (data && data.user) || { name: name || "Customer", phone };
          state.user = { name: u.name || name || "Customer", phone: u.phone || phone };
          writeJson(LS.user, state.user);
          if (!state.delivery.name) {
            state.delivery.name = state.user.name;
            state.delivery.mobile = state.user.phone;
            writeJson(LS.delivery, state.delivery);
          }
          showToast(`Welcome, ${state.user.name}!`);
          renderSettings();
        } catch (err) {
          showToast(err.message, true);
        } finally {
          custSubmit.disabled = false;
        }
      });
    }

    if (!state.adminUnlocked) {
      const unlockBtn = document.getElementById("unlock-admin-btn");
      const passInput = document.getElementById("admin-pass-input");
      const doUnlock = async () => {
        const password = passInput.value;
        if (!password) return showToast(s.adminPasswordHint, true);
        unlockBtn.disabled = true;
        try {
          await apiPostJson("/admin-login", { password });
          state.adminUnlocked = true;
          passInput.value = "";
          showToast("Admin Panel unlocked!");
          renderSettings();
        } catch (err) {
          showToast(err.message, true);
        } finally {
          unlockBtn.disabled = false;
        }
      };
      unlockBtn.addEventListener("click", doUnlock);
      passInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") doUnlock();
      });
    } else {
      bindAdminEvents(container, s);
    }
  }

  function renderAdminHtml(s) {
    const unanswered = state.questions.filter((q) => !q.reply).length;
    const tabs = [
      ["add_product", s.tabAddProduct],
      ["manage_stock", s.tabManageStock],
      ["shop_setup", s.tabShopSetup],
      ["categories", s.tabCategories],
      ["notices", s.tabNotices],
      ["qa_replies", unanswered > 0 ? `${s.tabQaReplies} (${unanswered})` : s.tabQaReplies]
    ];

    let body = "";
    if (state.adminTab === "add_product") {
      body = `
        <div class="field"><label>${esc(s.productName)}</label><input id="ap-name" class="input" type="text" /></div>
        <div class="field"><label>${esc(s.description)}</label><textarea id="ap-desc" class="textarea" rows="2"></textarea></div>
        <div class="row">
          <div class="field flex-1"><label>${esc(s.directPrice)}</label><input id="ap-price" class="input" type="number" step="0.01" min="0" /></div>
          <div class="field flex-1"><label>${esc(s.category)}</label>
            ${
              state.categories.length
                ? `<select id="ap-cat" class="select">${state.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select>`
                : `<input id="ap-cat" class="input" type="text" value="General" />`
            }
          </div>
        </div>
        <div class="field"><label>${esc(s.keywords)}</label><input id="ap-kw" class="input" type="text" /></div>
        <div class="field">
          <label>${esc(s.selectPhotos)}</label>
          <input id="ap-photos" class="input" type="file" accept="image/*" multiple />
        </div>
        <button type="button" id="ap-publish-btn" class="btn btn-primary" style="width:100%;" ${state.adminBusy ? "disabled" : ""}>${esc(s.publishProduct)}</button>`;
    } else if (state.adminTab === "manage_stock") {
      body = state.products.length === 0
        ? `<p style="color:var(--text-muted);">${esc(s.noProductsAdmin)}</p>`
        : state.products
            .map(
              (p) => `
          <div class="admin-stock-item">
            <div class="row">
              <img class="admin-stock-thumb" src="${esc(safeUrl(p.images[0]) || PLACEHOLDER_SVG)}" alt="${esc(p.name)}" data-fallback="1" />
              <div class="flex-1">
                <div style="font-weight:700;">${esc(p.name)}</div>
                <div style="font-size:0.8rem;color:var(--text-muted);">${esc(formatRupee(p.price))}${p.category ? " • " + esc(p.category) : ""}</div>
              </div>
            </div>
            <div class="row">
              <button type="button" class="btn btn-outline btn-sm flex-1" data-adm-edit="${esc(p.id)}">✏️ ${esc(s.edit)}</button>
              <button type="button" class="btn btn-sm flex-1 ${p.outOfStock ? "btn-danger" : "btn-stock-in"}" data-adm-stock="${esc(p.id)}">${esc(p.outOfStock ? s.outOfStock : s.inStock)}</button>
              <button type="button" class="btn btn-danger btn-sm" data-adm-del="${esc(p.id)}">🗑</button>
            </div>
          </div>`
            )
            .join("");
    } else if (state.adminTab === "shop_setup") {
      body = `
        <div class="field"><label>${esc(s.shopName)}</label><input id="ss-name" class="input" type="text" value="${esc(state.shopSetup.shopName)}" /></div>
        <div class="field"><label>${esc(s.ownerName)}</label><input id="ss-owner" class="input" type="text" value="${esc(state.shopSetup.ownerName)}" /></div>
        <div class="field"><label>${esc(s.whatsappMobile)}</label><input id="ss-mobile" class="input" type="tel" value="${esc(state.shopSetup.mobile)}" /></div>
        <div class="field"><label>${esc(s.fullShopAddress)}</label><textarea id="ss-addr" class="textarea" rows="2">${esc(state.shopSetup.address)}</textarea></div>
        <div class="field"><label>${esc(s.uploadLogo)}</label><input id="ss-logo" class="input" type="file" accept="image/*" /></div>
        <div class="field"><label>${esc(s.uploadBanner)}</label><input id="ss-banner" class="input" type="file" accept="image/*" /></div>
        <button type="button" id="ss-save-btn" class="btn btn-navy" style="width:100%;" ${state.adminBusy ? "disabled" : ""}>${esc(s.saveShopSetup)}</button>`;
    } else if (state.adminTab === "categories") {
      body = `
        <div class="row" style="margin-bottom:12px;">
          <input id="cat-new-input" class="input flex-1" type="text" placeholder="${esc(s.newCategory)}" />
          <button type="button" id="cat-add-btn" class="btn btn-navy">${esc(s.add)}</button>
        </div>
        ${state.categories
          .map(
            (c) => `<div class="row space-between" style="background:var(--surface-alt);padding:8px 12px;border-radius:10px;margin-bottom:8px;">
            <strong>${esc(c)}</strong>
            <button type="button" class="btn btn-danger btn-sm" data-cat-del="${esc(c)}">🗑</button>
          </div>`
          )
          .join("")}`;
    } else if (state.adminTab === "notices") {
      body = `
        ${
          state.notice
            ? `<div class="notice-banner"><div class="notice-icon">📢</div><div class="flex-1"><div class="notice-title">${esc(s.currentLiveNotice)}: ${esc(state.notice.title)}</div><div class="notice-msg">${esc(state.notice.message)}</div></div></div>`
            : ""
        }
        <div class="field"><label>${esc(s.noticeTitle)}</label><input id="nt-title" class="input" type="text" /></div>
        <div class="field"><label>${esc(s.noticeMessage)}</label><textarea id="nt-msg" class="textarea" rows="3"></textarea></div>
        <button type="button" id="nt-pub-btn" class="btn btn-primary" style="width:100%;" ${state.adminBusy ? "disabled" : ""}>${esc(s.publishNotice)}</button>`;
    } else {
      body = state.questions.length === 0
        ? `<p style="color:var(--text-muted);">${esc(s.noQuestionsAdmin)}</p>`
        : state.questions
            .map(
              (qa) => `
          <div class="qa-item">
            ${qa.productName ? `<div style="font-size:0.75rem;font-weight:800;color:var(--brand-red);">${esc(qa.productName)}</div>` : ""}
            <div class="qa-q">Q: ${esc(qa.question)}</div>
            <div class="qa-by">${esc(s.askedBy)} ${esc(qa.customerName)}</div>
            <div class="field" style="margin-top:8px;">
              <textarea class="textarea" rows="2" data-qa-reply-input="${esc(qa.id)}" placeholder="${esc(s.yourReply)}">${esc(qa.reply)}</textarea>
            </div>
            <button type="button" class="btn btn-navy btn-sm" data-qa-reply-save="${esc(qa.id)}">${esc(s.saveReply)}</button>
          </div>`
            )
            .join("");
    }

    return `
      <div class="card" style="border-color:rgba(11,31,77,0.35);">
        <div class="row space-between" style="margin-bottom:10px;">
          <div>
            <h3 class="card-title" style="margin:0;">🛠️ ${esc(s.adminDashboard)}</h3>
            <div style="font-size:0.8rem;color:var(--text-muted);">${state.products.length} products • ${state.categories.length} categories</div>
          </div>
          <button type="button" id="lock-admin-btn" class="btn btn-outline btn-sm">🔒 ${esc(s.lock)}</button>
        </div>
        <div class="admin-counter">
          <div style="font-weight:700;">👥 ${esc(s.joinedShoppers)}</div>
          <div class="admin-counter-num">${state.totalUsers}</div>
        </div>
        <div class="chips-row" style="margin-bottom:10px;">
          ${tabs.map(([key, lbl]) => `<button type="button" class="chip ${state.adminTab === key ? "active" : ""}" data-adm-tab="${key}">${esc(lbl)}</button>`).join("")}
        </div>
        <div style="border-top:1px solid var(--border);padding-top:12px;">${body}</div>
      </div>`;
  }

  function bindAdminEvents(container, s) {
    attachImgFallbacks(container);
    document.getElementById("lock-admin-btn").addEventListener("click", () => {
      state.adminUnlocked = false;
      renderSettings();
    });
    container.querySelectorAll("[data-adm-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        state.adminTab = b.getAttribute("data-adm-tab");
        renderSettings();
      })
    );

    const apBtn = document.getElementById("ap-publish-btn");
    if (apBtn) {
      apBtn.addEventListener("click", async () => {
        const name = document.getElementById("ap-name").value.trim();
        const description = document.getElementById("ap-desc").value.trim();
        const price = safePrice(document.getElementById("ap-price").value);
        const category = document.getElementById("ap-cat").value.trim() || "General";
        const keywords = document.getElementById("ap-kw").value.trim();
        const files = Array.from(document.getElementById("ap-photos").files || []).slice(0, 5);
        if (!name || price <= 0) return showToast("Enter product name and valid price.", true);
        state.adminBusy = true;
        apBtn.disabled = true;
        try {
          const uploadedIds = [];
          for (let i = 0; i < files.length; i++) {
            showToast(`Uploading photo ${i + 1} / ${files.length}…`);
            uploadedIds.push(await uploadPhoto(files[i]));
          }
          await apiPostJson("/products", {
            action: "add",
            id: makeId("prod"),
            name,
            description,
            price,
            category,
            keywords,
            images: uploadedIds,
            photos: uploadedIds,
            outOfStock: false,
            createdAt: Date.now()
          });
          showToast(`Product "${name}" published!`);
          await loadAllData(false);
        } catch (err) {
          showToast(err.message, true);
        } finally {
          state.adminBusy = false;
          renderSettings();
        }
      });
    }

    container.querySelectorAll("[data-adm-edit]").forEach((b) =>
      b.addEventListener("click", () => {
        const prod = state.products.find((p) => p.id === b.getAttribute("data-adm-edit"));
        if (prod) openEditModal(prod);
      })
    );
    container.querySelectorAll("[data-adm-stock]").forEach((b) =>
      b.addEventListener("click", async () => {
        const prod = state.products.find((p) => p.id === b.getAttribute("data-adm-stock"));
        if (!prod) return;
        try {
          await apiPostJson("/products", { action: "toggle_stock", id: prod.id, outOfStock: !prod.outOfStock });
          prod.outOfStock = !prod.outOfStock;
          showToast(prod.outOfStock ? s.outOfStock : s.inStock);
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      })
    );
    container.querySelectorAll("[data-adm-del]").forEach((b) =>
      b.addEventListener("click", () => {
        const prod = state.products.find((p) => p.id === b.getAttribute("data-adm-del"));
        if (prod) openDeleteModal(prod);
      })
    );

    const ssBtn = document.getElementById("ss-save-btn");
    if (ssBtn) {
      ssBtn.addEventListener("click", async () => {
        const shopName = document.getElementById("ss-name").value.trim();
        const ownerName = document.getElementById("ss-owner").value.trim();
        const mobile = document.getElementById("ss-mobile").value.trim();
        const address = document.getElementById("ss-addr").value.trim();
        const logoFile = document.getElementById("ss-logo").files[0] || null;
        const bannerFile = document.getElementById("ss-banner").files[0] || null;
        if (!shopName) return showToast("Shop name is required.", true);
        state.adminBusy = true;
        ssBtn.disabled = true;
        try {
          let logoId = state.shopSetup.logoId;
          let bannerId = state.shopSetup.bannerId;
          if (logoFile) logoId = await uploadPhoto(logoFile);
          if (bannerFile) bannerId = await uploadPhoto(bannerFile);
          const updated = { shopName, ownerName, mobile, address, logoId, bannerId };
          await apiPostJson("/shop-setup", updated);
          state.shopSetup = updated;
          showToast("Shop setup saved!");
          render();
        } catch (err) {
          showToast(err.message, true);
        } finally {
          state.adminBusy = false;
          renderSettings();
        }
      });
    }

    const catAddBtn = document.getElementById("cat-add-btn");
    if (catAddBtn) {
      catAddBtn.addEventListener("click", async () => {
        const val = document.getElementById("cat-new-input").value.trim();
        if (!val) return showToast("Enter category name.", true);
        if (state.categories.some((c) => c.toLowerCase() === val.toLowerCase())) {
          return showToast("Category already exists.", true);
        }
        try {
          const updated = [...state.categories, val];
          await apiPostJson("/categories", { categories: updated });
          state.categories = updated;
          showToast(`Added "${val}"`);
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    }
    container.querySelectorAll("[data-cat-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        const target = b.getAttribute("data-cat-del");
        try {
          const updated = state.categories.filter((c) => c !== target);
          await apiPostJson("/categories", { categories: updated });
          state.categories = updated;
          if (state.selectedCategory === target) state.selectedCategory = "All";
          showToast(`Removed "${target}"`);
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      })
    );

    const ntBtn = document.getElementById("nt-pub-btn");
    if (ntBtn) {
      ntBtn.addEventListener("click", async () => {
        const title = document.getElementById("nt-title").value.trim() || "Shop Announcement";
        const message = document.getElementById("nt-msg").value.trim();
        if (!message) return showToast("Message cannot be empty.", true);
        try {
          const id = makeId("notice");
          await apiPostJson("/notice", { id, title, message, timestamp: String(Date.now()) });
          state.notice = { id, title, message };
          localStorage.setItem(LS.lastNoticeId, id);
          showToast("Notice published!");
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    }

    container.querySelectorAll("[data-qa-reply-save]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-qa-reply-save");
        const input = container.querySelector(`[data-qa-reply-input="${CSS.escape(id)}"]`);
        const reply = input ? input.value.trim() : "";
        if (!reply) return showToast("Reply cannot be empty.", true);
        try {
          await apiPostJson("/questions", { action: "reply", id, reply, answer: reply });
          const target = state.questions.find((q) => q.id === id);
          if (target) target.reply = reply;
          showToast("Reply saved!");
          renderSettings();
        } catch (err) {
          showToast(err.message, true);
        }
      })
    );
  }

  // Modals
  function closeModal() {
    state.activeModal = null;
    const root = document.getElementById("modal-root");
    root.classList.add("hidden");
    root.innerHTML = "";
  }

  function openQaModal() {
    const s = t();
    state.activeModal = "qa";
    const root = document.getElementById("modal-root");
    root.classList.remove("hidden");
    const defaultName = (state.user && state.user.name) || state.delivery.name || "";
    root.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h3 class="modal-title">💬 ${esc(s.qaTitle)}</h3>
          <button type="button" class="btn btn-outline btn-sm" id="modal-close-btn">${esc(s.close)}</button>
        </div>
        <div class="field"><label>${esc(s.qaName)}</label><input id="mqa-name" class="input" type="text" value="${esc(defaultName)}" /></div>
        <div class="field"><label>${esc(s.qaQuestion)}</label><textarea id="mqa-q" class="textarea" rows="2"></textarea></div>
        <button type="button" id="mqa-send" class="btn btn-primary" style="width:100%;margin-bottom:14px;">${esc(s.qaSend)}</button>
        <div style="border-top:1px solid var(--border);padding-top:12px;">
          ${
            state.questions.length === 0
              ? `<p style="color:var(--text-muted);">${esc(s.qaEmpty)}</p>`
              : state.questions
                  .map(
                    (qa) => `
              <div class="qa-item">
                ${qa.productName && qa.productId !== "general" ? `<div style="font-size:0.75rem;font-weight:800;color:var(--brand-red);">${esc(qa.productName)}</div>` : ""}
                <div class="qa-q">Q: ${esc(qa.question)}</div>
                <div class="qa-by">${esc(s.askedBy)} ${esc(qa.customerName)}</div>
                ${
                  qa.reply
                    ? `<div class="qa-reply-box"><div class="qa-reply-label">🏪 ${esc(s.qaReply)}</div>${esc(qa.reply)}</div>`
                    : `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:6px;">${esc(s.qaWaiting)}</div>`
                }
              </div>`
                  )
                  .join("")
          }
        </div>
      </div>`;
    document.getElementById("modal-close-btn").addEventListener("click", closeModal);
    document.getElementById("mqa-send").addEventListener("click", async () => {
      if (state.qaBusy) return;
      const customerName = document.getElementById("mqa-name").value.trim() || "Guest Shopper";
      const question = document.getElementById("mqa-q").value.trim();
      if (!question) return showToast(s.qaQuestion, true);
      state.qaBusy = true;
      document.getElementById("mqa-send").disabled = true;
      try {
        await apiPostJson("/questions", {
          action: "ask",
          id: makeId("qa"),
          productId: "general",
          productName: "General Shop Q&A",
          customerName,
          user: customerName,
          question,
          timestamp: String(Date.now())
        });
        showToast(state.lang === "hi" ? "सवाल भेज दिया गया!" : "Question sent!");
        const qaData = await apiGet("/questions");
        state.questions = normalizeQuestions(qaData);
        renderHome();
        openQaModal();
      } catch (err) {
        showToast(err.message, true);
      } finally {
        state.qaBusy = false;
      }
    });
  }

  function openProductDetail(productId) {
    const prod = state.products.find((p) => p.id === productId);
    if (!prod) return;
    const s = t();
    state.activeModal = "detail";
    state.activeDetailId = productId;
    const imgs = prod.images.length ? prod.images.map(safeUrl) : [PLACEHOLDER_SVG];
    const prodQs = state.questions.filter((q) => q.productId === prod.id);
    const defaultName = (state.user && state.user.name) || state.delivery.name || "";

    const root = document.getElementById("modal-root");
    root.classList.remove("hidden");
    root.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h3 class="modal-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(prod.name)}</h3>
          <button type="button" class="btn btn-outline btn-sm" id="modal-close-btn">${esc(s.close)}</button>
        </div>
        <img id="detail-main-img" class="detail-gallery-main" src="${esc(imgs[0])}" alt="${esc(prod.name)}" data-fallback="1" />
        ${
          imgs.length > 1
            ? `<div class="preview-strip">${imgs
                .map((u, idx) => `<img class="preview-thumb" style="cursor:pointer;" src="${esc(u)}" data-pick-img="${idx}" data-fallback="1" />`)
                .join("")}</div>`
            : ""
        }
        <div class="row-wrap" style="margin:8px 0;">
          ${prod.category ? `<span class="chip active" style="padding:4px 10px;font-size:0.76rem;cursor:default;">${esc(prod.category)}</span>` : ""}
          <span class="${prod.outOfStock ? "oos-badge" : "in-stock-badge"}">${esc(prod.outOfStock ? s.outOfStock : s.inStock)}</span>
        </div>
        <div class="product-price" style="font-size:1.5rem;margin-bottom:8px;">${esc(formatRupee(prod.price))}</div>
        ${prod.description ? `<p style="font-size:0.92rem;color:var(--text-muted);margin:0 0 12px;line-height:1.5;">${esc(prod.description)}</p>` : ""}
        <div class="row" style="margin-bottom:16px;">
          <button type="button" id="det-list-btn" class="btn btn-outline flex-1" ${prod.outOfStock ? "disabled" : ""}>${esc(s.addToList)}</button>
          <button type="button" id="det-cart-btn" class="btn btn-primary flex-1" ${prod.outOfStock ? "disabled" : ""}>${esc(s.addToCart)}</button>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:12px;">
          <h4 style="margin:0 0 8px;">💬 ${esc(s.customerQa)} (${prodQs.length})</h4>
          <div class="field"><input id="pdq-name" class="input" type="text" placeholder="${esc(s.qaName)}" value="${esc(defaultName)}" /></div>
          <div class="field"><textarea id="pdq-text" class="textarea" rows="2" placeholder="${esc(s.qaQuestion)}"></textarea></div>
          <button type="button" id="pdq-send" class="btn btn-navy btn-sm" style="margin-bottom:12px;">${esc(s.qaSend)}</button>
          ${
            prodQs.length === 0
              ? `<p style="font-size:0.85rem;color:var(--text-muted);margin:0;">${esc(s.qaEmpty)}</p>`
              : prodQs
                  .map(
                    (qa) => `
              <div class="qa-item">
                <div class="qa-q">Q: ${esc(qa.question)}</div>
                <div class="qa-by">${esc(s.askedBy)} ${esc(qa.customerName)}</div>
                ${
                  qa.reply
                    ? `<div class="qa-reply-box"><div class="qa-reply-label">🏪 ${esc(s.qaReply)}</div>${esc(qa.reply)}</div>`
                    : `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:6px;">${esc(s.qaWaiting)}</div>`
                }
              </div>`
                  )
                  .join("")
          }
        </div>
      </div>`;

    attachImgFallbacks(root);
    document.getElementById("modal-close-btn").addEventListener("click", closeModal);
    root.querySelectorAll("[data-pick-img]").forEach((img) =>
      img.addEventListener("click", () => {
        document.getElementById("detail-main-img").src = imgs[Number(img.getAttribute("data-pick-img"))];
      })
    );
    document.getElementById("det-cart-btn").addEventListener("click", () => addToCart(prod));
    document.getElementById("det-list-btn").addEventListener("click", () => addToList(prod));
    document.getElementById("pdq-send").addEventListener("click", async () => {
      if (state.qaBusy) return;
      const customerName = document.getElementById("pdq-name").value.trim() || "Guest Shopper";
      const question = document.getElementById("pdq-text").value.trim();
      if (!question) return showToast(s.qaQuestion, true);
      state.qaBusy = true;
      try {
        await apiPostJson("/questions", {
          action: "ask",
          id: makeId("qa"),
          productId: prod.id,
          productName: prod.name,
          customerName,
          user: customerName,
          question,
          timestamp: String(Date.now())
        });
        showToast(state.lang === "hi" ? "सवाल भेज दिया गया!" : "Question sent!");
        state.questions = normalizeQuestions(await apiGet("/questions"));
        openProductDetail(prod.id);
      } catch (err) {
        showToast(err.message, true);
      } finally {
        state.qaBusy = false;
      }
    });
  }

  function openEditModal(prod) {
    const s = t();
    state.activeModal = "edit";
    state.editingProduct = prod;
    state.editKeptImages = [...prod.images];
    const root = document.getElementById("modal-root");
    root.classList.remove("hidden");

    const drawEdit = () => {
      root.innerHTML = `
        <div class="modal-card">
          <div class="modal-header">
            <h3 class="modal-title">✏️ ${esc(s.editProduct)}</h3>
            <button type="button" class="btn btn-outline btn-sm" id="modal-close-btn">${esc(s.cancel)}</button>
          </div>
          <div class="field"><label>${esc(s.productName)}</label><input id="ep-name" class="input" type="text" value="${esc(prod.name)}" /></div>
          <div class="field"><label>${esc(s.description)}</label><textarea id="ep-desc" class="textarea" rows="2">${esc(prod.description)}</textarea></div>
          <div class="row">
            <div class="field flex-1"><label>${esc(s.directPrice)}</label><input id="ep-price" class="input" type="number" step="0.01" min="0" value="${esc(prod.price)}" /></div>
            <div class="field flex-1"><label>${esc(s.category)}</label>
              ${
                state.categories.length
                  ? `<select id="ep-cat" class="select">${state.categories.map((c) => `<option value="${esc(c)}" ${c === prod.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>`
                  : `<input id="ep-cat" class="input" type="text" value="${esc(prod.category)}" />`
              }
            </div>
          </div>
          <div class="field"><label>${esc(s.keywords)}</label><input id="ep-kw" class="input" type="text" value="${esc(prod.keywords)}" /></div>
          ${
            state.editKeptImages.length
              ? `<div class="field"><label>${esc(s.savedPhotos)}</label><div class="preview-strip">${state.editKeptImages
                  .map(
                    (id, i) => `<div class="preview-thumb-wrap"><img class="preview-thumb" src="${esc(safeUrl(id))}" data-fallback="1" /><button type="button" class="preview-remove" data-rm-img="${i}">✕</button></div>`
                  )
                  .join("")}</div></div>`
              : ""
          }
          <div class="field"><label>${esc(s.addNewPhotos)}</label><input id="ep-photos" class="input" type="file" accept="image/*" multiple /></div>
          <div class="row">
            <button type="button" id="ep-cancel-btn" class="btn btn-outline flex-1">${esc(s.cancel)}</button>
            <button type="button" id="ep-save-btn" class="btn btn-primary flex-1">${esc(s.save)}</button>
          </div>
        </div>`;
      attachImgFallbacks(root);
      const closeBtn = document.getElementById("modal-close-btn");
      const cancelBtn = document.getElementById("ep-cancel-btn");
      const saveBtn = document.getElementById("ep-save-btn");
      closeBtn.addEventListener("click", () => { if (!state.adminBusy) closeModal(); });
      cancelBtn.addEventListener("click", () => { if (!state.adminBusy) closeModal(); });
      root.querySelectorAll("[data-rm-img]").forEach((btn) =>
        btn.addEventListener("click", () => {
          if (state.adminBusy) return;
          state.editKeptImages.splice(Number(btn.getAttribute("data-rm-img")), 1);
          drawEdit();
        })
      );
      saveBtn.addEventListener("click", async () => {
        if (state.adminBusy) return;
        const name = document.getElementById("ep-name").value.trim();
        const description = document.getElementById("ep-desc").value.trim();
        const price = safePrice(document.getElementById("ep-price").value);
        const category = document.getElementById("ep-cat").value.trim();
        const keywords = document.getElementById("ep-kw").value.trim();
        const newFiles = Array.from(document.getElementById("ep-photos").files || []).slice(0, 5);
        if (!name || price <= 0) return showToast("Enter valid name and price.", true);
        state.adminBusy = true;
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        closeBtn.disabled = true;
        try {
          const finalImgs = [...state.editKeptImages];
          for (let i = 0; i < newFiles.length; i++) {
            showToast(`Uploading photo ${i + 1} / ${newFiles.length}…`);
            finalImgs.push(await uploadPhoto(newFiles[i]));
          }
          await apiPostJson("/products", {
            action: "edit",
            id: prod.id,
            name,
            description,
            price,
            category,
            keywords,
            images: finalImgs,
            photos: finalImgs,
            outOfStock: prod.outOfStock,
            inStock: !prod.outOfStock
          });
          Object.assign(prod, { name, description, price, category, keywords, images: finalImgs });
          showToast(`Updated "${name}"!`);
          state.adminBusy = false;
          closeModal();
          await loadAllData(false);
        } catch (err) {
          showToast(err.message, true);
          saveBtn.disabled = false;
          cancelBtn.disabled = false;
          closeBtn.disabled = false;
        } finally {
          state.adminBusy = false;
        }
      });
    };
    drawEdit();
  }

  function openDeleteModal(prod) {
    const s = t();
    state.activeModal = "delete";
    const root = document.getElementById("modal-root");
    root.classList.remove("hidden");
    root.innerHTML = `
      <div class="modal-card" style="max-width:380px;">
        <h3 class="modal-title" style="margin-bottom:8px;">Delete Product?</h3>
        <p style="color:var(--text-muted);margin:0 0 16px;">Remove "${esc(prod.name)}" permanently?</p>
        <div class="row">
          <button type="button" id="del-cancel" class="btn btn-outline flex-1">${esc(s.cancel)}</button>
          <button type="button" id="del-confirm" class="btn btn-primary flex-1">${esc(s.delete)}</button>
        </div>
      </div>`;
    const cancelBtn = document.getElementById("del-cancel");
    const confirmBtn = document.getElementById("del-confirm");
    cancelBtn.addEventListener("click", () => { if (!state.adminBusy) closeModal(); });
    confirmBtn.addEventListener("click", async () => {
      if (state.adminBusy) return;
      state.adminBusy = true;
      cancelBtn.disabled = true;
      confirmBtn.disabled = true;
      try {
        await apiPostJson("/products", { action: "delete", id: prod.id });
        state.products = state.products.filter((p) => p.id !== prod.id);
        showToast(`Deleted "${prod.name}"`);
        state.adminBusy = false;
        closeModal();
        render();
      } catch (err) {
        showToast(err.message, true);
        cancelBtn.disabled = false;
        confirmBtn.disabled = false;
      } finally {
        state.adminBusy = false;
      }
    });
  }

  function setLanguage(code) {
    state.lang = code === "hi" ? "hi" : "en";
    state.pickerSelection = state.lang;
    state.langPicked = true;
    localStorage.setItem(LS.lang, state.lang);
    localStorage.setItem(LS.langPicked, "1");
    render();
  }

  function switchTab(tab) {
    state.tab = tab;
    window.scrollTo({ top: 0, behavior: "smooth" });
    render();
  }

  function render() {
    applyThemeAndI18n();
    renderHeader();
    document.getElementById("view-home").classList.toggle("hidden", state.tab !== "home");
    document.getElementById("view-list").classList.toggle("hidden", state.tab !== "list");
    document.getElementById("view-cart").classList.toggle("hidden", state.tab !== "cart");
    document.getElementById("view-settings").classList.toggle("hidden", state.tab !== "settings");

    if (state.tab === "home") renderHome();
    else if (state.tab === "list") renderList();
    else if (state.tab === "cart") renderCart();
    else if (state.tab === "settings") renderSettings();
  }

  // Global wiring
  document.querySelectorAll("[data-pick-lang]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.pickerSelection = btn.getAttribute("data-pick-lang");
      applyThemeAndI18n();
    })
  );
  document.getElementById("confirm-lang-btn").addEventListener("click", () => setLanguage(state.pickerSelection));
  document.getElementById("quick-lang-btn").addEventListener("click", () => setLanguage(state.lang === "en" ? "hi" : "en"));
  document.getElementById("brand-home-btn").addEventListener("click", () => switchTab("home"));
  document.getElementById("header-list-btn").addEventListener("click", () => switchTab("list"));
  document.getElementById("header-cart-btn").addEventListener("click", () => switchTab("cart"));
  document.getElementById("home-qa-card").addEventListener("click", openQaModal);
  document.getElementById("home-refresh-btn").addEventListener("click", () => loadAllData(false));
  document.querySelectorAll("[data-tab]").forEach((btn) =>
    btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")))
  );
  document.getElementById("search-input").addEventListener("input", (e) => {
    state.search = e.target.value;
    document.getElementById("search-clear-btn").classList.toggle("hidden", !state.search);
    if (state.tab === "home") renderHome();
  });
  document.getElementById("search-clear-btn").addEventListener("click", () => {
    state.search = "";
    document.getElementById("search-input").value = "";
    document.getElementById("search-clear-btn").classList.add("hidden");
    renderHome();
  });
  document.getElementById("modal-root").addEventListener("click", (e) => {
    if (e.target.id === "modal-root" && !state.adminBusy) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.getElementById("modal-root").classList.contains("hidden") && !state.adminBusy) {
      closeModal();
    }
  });

  render();
  loadAllData(true);
})();
