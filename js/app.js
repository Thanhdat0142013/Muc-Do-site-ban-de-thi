/* =========================================================
   Mực Đỏ — logic dùng chung.
   Dữ liệu đề, tài khoản, số dư và mã nạp nằm trong Supabase.
   Giỏ hàng tạm thời nằm trong localStorage.
   ========================================================= */

(function () {
  "use strict";

  var CFG = window.MUCDO_CONFIG || {};
  var DATA = window.TRAMDE || { SUBJECTS: [], GRADES: [], subject: function () { return {}; }, normalize: function (s) { return s; } };
  var SUBJECTS = DATA.SUBJECTS;
  var GRADES = DATA.GRADES;
  var CONFIGURED = Boolean(
    CFG.SUPABASE_URL &&
    CFG.SUPABASE_ANON_KEY &&
    CFG.SUPABASE_URL.indexOf("YOUR-") === -1 &&
    CFG.SUPABASE_ANON_KEY.indexOf("YOUR-") === -1
  );

  var CART_KEY = "mucdo_cart_v2";
  var THEME_KEY = "mucdo_theme_v1";
  var CART_LIMIT = 50;

  var sb = null;
  var user = null;
  var profile = null;
  var authReady = Promise.resolve();
  var toastTimer = null;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* ---------- Tiện ích ---------- */

  function money(n) {
    return Number(n || 0).toLocaleString("vi-VN") + "đ";
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* bỏ qua */
    }
  }

  function subject(slug) {
    return DATA.subject(slug);
  }

  function formatDate(value, withTime) {
    if (!value) return "—";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "—";
    var text = d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
    if (withTime) {
      text += " · " + d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
    }
    return text;
  }

  function toast(message) {
    var el = $(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("is-on"); }, 3000);
  }

  function setBusy(button, busy, label) {
    if (!button) return;
    if (busy) {
      button.dataset.label = button.textContent;
      button.disabled = true;
      button.textContent = label || "Đang xử lý…";
    } else {
      button.disabled = false;
      if (button.dataset.label) button.textContent = button.dataset.label;
    }
  }

  function loginUrl(next) {
    var target = next || (location.pathname.split("/").pop() + location.search);
    return "dang-nhap.html?next=" + encodeURIComponent(target);
  }

  function safeNext(fallback) {
    var value = new URLSearchParams(location.search).get("next");
    if (!value) return fallback || "index.html";
    if (/^[a-z]+:/i.test(value) || value.indexOf("//") === 0 || value.charAt(0) === "\\") return fallback || "index.html";
    return value;
  }

  function errorText(error, fallback) {
    var raw = String((error && (error.message || error.error_description)) || "").toUpperCase();
    var map = {
      INVALID_CODE: "Mã nạp không đúng. Kiểm tra lại từng ký tự.",
      CODE_USED: "Mã này đã được sử dụng.",
      CODE_DISABLED: "Mã này đã bị quản trị viên tạm dừng.",
      CODE_NOT_STARTED: "Mã chưa đến thời gian sử dụng.",
      CODE_EXPIRED: "Mã đã hết hạn.",
      CODE_ALREADY_USED: "Bạn đã nhập mã sự kiện này rồi.",
      INSUFFICIENT_FUNDS: "Số dư không đủ. Hãy nạp thêm bằng mã.",
      ALREADY_OWNED: "Bạn đã mua bộ đề này rồi.",
      PRODUCT_NOT_FOUND: "Không tìm thấy bộ đề.",
      PRODUCT_UNAVAILABLE: "Bộ đề này đang tạm ẩn.",
      EMPTY_CART: "Giỏ hàng đang trống.",
      AUTH_REQUIRED: "Bạn cần đăng nhập để tiếp tục.",
      NOT_ADMIN: "Tài khoản này không có quyền quản trị.",
      INVALID_CREDENTIALS: "Email hoặc mật khẩu không đúng.",
      EMAIL_NOT_CONFIRMED: "Email chưa được xác nhận. Mở email đăng ký để xác nhận trước.",
      USER_ALREADY_EXISTS: "Email này đã có tài khoản.",
      WEAK_PASSWORD: "Mật khẩu quá yếu. Dùng ít nhất 8 ký tự.",
      SAME_PASSWORD: "Mật khẩu mới phải khác mật khẩu cũ.",
      OVER_EMAIL_SEND_RATE_LIMIT: "Đã gửi quá nhiều email. Thử lại sau vài phút.",
      INVALID_EMAIL: "Email không hợp lệ."
    };
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) {
      if (raw.indexOf(keys[i]) !== -1) return map[keys[i]];
    }
    var msg = String((error && (error.message || error.error_description)) || "").trim();
    if (msg && msg.length < 140 && !/^[A-Z_]+$/.test(msg)) return msg;
    return fallback || "Có lỗi xảy ra. Thử lại giúp mình.";
  }

  /* ---------- Supabase ---------- */

  function initSupabase() {
    if (!CONFIGURED || !window.supabase) return null;
    try {
      return window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
    } catch (e) {
      console.error("Không tạo được Supabase client:", e);
      return null;
    }
  }

  async function loadProfile() {
    if (!sb || !user) { profile = null; return null; }
    var res = await sb.from("profiles").select("id,email,full_name,role,balance,created_at").eq("id", user.id).maybeSingle();
    if (res.error) {
      console.error("profiles:", res.error);
      profile = null;
      return null;
    }
    profile = res.data || null;
    return profile;
  }

  async function initAuth() {
    if (!sb) return;
    var res = await sb.auth.getSession();
    if (res.error) console.error("getSession:", res.error);
    user = res.data && res.data.session ? res.data.session.user : null;
    if (user) await loadProfile();
    paintAccount();
    sb.auth.onAuthStateChange(function (_event, session) {
      user = session ? session.user : null;
      profile = null;
      paintAccount();
      if (user) {
        loadProfile().then(paintAccount);
      }
    });
  }

  function paintAccount() {
    var loginLink = $("[data-login-link]");
    var button = $("[data-account-btn]");
    var menu = $("[data-account-menu]");
    if (!loginLink || !button || !menu) return;

    if (!user) {
      loginLink.hidden = false;
      button.hidden = true;
      menu.hidden = true;
      return;
    }

    loginLink.hidden = true;
    button.hidden = false;
    var name = (profile && profile.full_name) || user.email || "Tài khoản";
    var first = name.split(" ").filter(Boolean).slice(-1)[0] || name;
    var nameEl = $("[data-account-name]", button);
    if (nameEl) nameEl.textContent = first;
    var menuName = $("[data-menu-name]");
    var menuEmail = $("[data-menu-email]");
    var balance = $("[data-menu-balance]");
    if (menuName) menuName.textContent = (profile && profile.full_name) || "Tài khoản";
    if (menuEmail) menuEmail.textContent = user.email || "";
    if (balance) balance.textContent = money(profile ? profile.balance : 0);
    var adminLink = $("[data-admin-link]");
    if (adminLink) adminLink.hidden = !(profile && profile.role === "admin");
  }

  async function requireUser(next) {
    await authReady;
    if (!user) {
      location.replace(loginUrl(next));
      return null;
    }
    if (!profile) await loadProfile();
    paintAccount();
    return user;
  }

  /* ---------- Giỏ hàng ---------- */

  function getCart() {
    var cart = readJSON(CART_KEY, {});
    if (!cart || typeof cart !== "object" || Array.isArray(cart)) return {};
    return cart;
  }

  function cartCount() {
    return Object.keys(getCart()).length;
  }

  function cartIds() {
    return Object.keys(getCart());
  }

  function addToCart(id) {
    var cart = getCart();
    if (cart[id]) {
      toast("Bộ đề này đã có trong giỏ.");
      return;
    }
    if (Object.keys(cart).length >= CART_LIMIT) {
      toast("Giỏ hàng đã đủ " + CART_LIMIT + " bộ đề.");
      return;
    }
    cart[id] = 1;
    writeJSON(CART_KEY, cart);
    syncCartBadge();
    toast("Đã thêm vào giỏ.");
  }

  function removeFromCart(id) {
    var cart = getCart();
    delete cart[id];
    writeJSON(CART_KEY, cart);
    syncCartBadge();
  }

  function clearCart() {
    writeJSON(CART_KEY, {});
    syncCartBadge();
  }

  function syncCartBadge() {
    var count = cartCount();
    $$("[data-cart-count]").forEach(function (el) {
      el.textContent = String(count);
      el.dataset.empty = count ? "false" : "true";
    });
  }

  /* ---------- Sản phẩm ---------- */

  async function fetchPublicProducts() {
    if (!sb) return [];
    var res = await sb.from("public_products").select("*").order("created_at", { ascending: false });
    if (res.error) {
      console.error("public_products:", res.error);
      return [];
    }
    return res.data || [];
  }

  async function fetchProduct(id) {
    if (!sb || !id) return null;
    var res = await sb.from("public_products").select("*").eq("id", id).maybeSingle();
    if (res.data) return res.data;
    if (user) {
      var owned = await sb.from("products").select("*").eq("id", id).maybeSingle();
      if (owned.data) return owned.data;
    }
    return null;
  }

  async function fetchOwnedIds() {
    if (!sb || !user) return [];
    var res = await sb.from("purchases").select("product_id").eq("user_id", user.id);
    if (res.error) return [];
    return (res.data || []).map(function (row) { return row.product_id; });
  }

  function coverHTML(p) {
    var s = subject(p.subject);
    var meta = [];
    if (p.pages) meta.push(p.pages + " trang");
    if (p.questions) meta.push(p.questions + " câu");
    return (
      '<div class="cover" aria-hidden="true">' +
        '<div class="cover__top"><span>' + esc(CFG.SITE_NAME || "Mực Đỏ") + '</span><span>PDF</span></div>' +
        '<div class="cover__mid">' +
          '<span class="cover__subject">' + esc(s.short || s.name) + '</span>' +
          '<span class="cover__grade">Lớp ' + esc(p.grade) + '</span>' +
          '<span class="cover__rule"></span>' +
        '</div>' +
        '<div class="cover__bottom">' +
          '<span class="cover__meta">' + esc(meta.join(" · ") || "File PDF") + '</span>' +
          '<span class="cover__seal">PDF</span>' +
        '</div>' +
      '</div>'
    );
  }

  function cardHTML(p) {
    var href = "de-thi.html?id=" + encodeURIComponent(p.id);
    var meta = ["Lớp " + p.grade];
    if (p.pages) meta.push(p.pages + " trang");
    if (p.questions) meta.push(p.questions + " câu");
    return (
      '<article class="product-card">' +
        '<a class="product-card__cover" href="' + href + '" aria-label="' + esc(p.title) + '">' + coverHTML(p) + "</a>" +
        '<div class="product-card__body">' +
          '<p class="kicker">' + esc(subject(p.subject).name) + '<span class="dot"></span>' + esc(meta.join(" · ")) + "</p>" +
          '<h3><a href="' + href + '">' + esc(p.title) + "</a></h3>" +
          '<p class="product-card__meta">' + esc(p.description || "Đề thi dạng PDF, tải trong tài khoản sau khi mua.").slice(0, 110) + "</p>" +
          '<div class="product-card__foot">' +
            '<span class="price">' + money(p.price) + "</span>" +
            '<button class="btn btn--ghost btn--sm" type="button" data-add="' + esc(p.id) + '">Thêm vào giỏ</button>' +
          "</div>" +
        "</div>" +
      "</article>"
    );
  }

  function emptyHTML(title, text, action) {
    return (
      '<div class="empty">' +
        "<h2>" + esc(title) + "</h2>" +
        "<p>" + esc(text) + "</p>" +
        (action || "") +
      "</div>"
    );
  }

  /* ---------- Giao diện chung ---------- */

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
    setTheme(saved === "dark" ? "dark" : "light", false);
    $$("[data-theme-set]").forEach(function (btn) {
      btn.addEventListener("click", function () { setTheme(btn.dataset.themeSet, true); });
    });
  }

  function setTheme(theme, save) {
    var value = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", value);
    if (save) {
      try { localStorage.setItem(THEME_KEY, value); } catch (e) {}
      toast(value === "dark" ? "Đã chuyển giao diện tối." : "Đã chuyển giao diện sáng.");
    }
    $$("[data-theme-set]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(btn.dataset.themeSet === value));
    });
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", value === "dark" ? "#171410" : "#f7f2e7");
  }

  function configBanner() {
    if (CONFIGURED && sb) return;
    var main = $("main");
    if (!main) return;
    var box = document.createElement("div");
    box.className = "config-warn";
    box.innerHTML = CONFIGURED
      ? "<strong>Chưa tải được Supabase JS.</strong> Kiểm tra kết nối mạng hoặc chặn CDN rồi tải lại trang."
      : "<strong>Chưa kết nối Supabase.</strong> Điền <code>js/config.js</code> và chạy <code>supabase/schema.sql</code> để bật tài khoản, mã nạp và thanh toán.";
    main.insertBefore(box, main.firstChild);
  }

  function initHeader() {
    var head = $(".site-head");
    var toggle = $(".nav-toggle");
    if (head && toggle) {
      var closeMenu = function () {
        head.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
        document.body.classList.remove("is-locked");
      };
      toggle.addEventListener("click", function () {
        var open = !head.classList.contains("is-open");
        head.classList.toggle("is-open", open);
        toggle.setAttribute("aria-expanded", String(open));
        document.body.classList.toggle("is-locked", open);
      });
      $$(".nav a", head).forEach(function (a) { a.addEventListener("click", closeMenu); });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && head.classList.contains("is-open")) {
          closeMenu();
          toggle.focus();
        }
      });
      window.addEventListener("resize", function () {
        if (window.innerWidth > 900 && head.classList.contains("is-open")) closeMenu();
      });
    }

    var button = $("[data-account-btn]");
    var menu = $("[data-account-menu]");
    if (button && menu) {
      button.addEventListener("click", function () {
        var open = menu.hidden;
        menu.hidden = !open;
        button.setAttribute("aria-expanded", String(open));
      });
      document.addEventListener("click", function (e) {
        if (menu.hidden) return;
        if (!menu.contains(e.target) && !button.contains(e.target)) {
          menu.hidden = true;
          button.setAttribute("aria-expanded", "false");
        }
      });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && !menu.hidden) {
          menu.hidden = true;
          button.setAttribute("aria-expanded", "false");
          button.focus();
        }
      });
    }

    document.addEventListener("click", function (e) {
      var logout = e.target.closest("[data-logout]");
      if (logout) {
        e.preventDefault();
        if (!sb) { location.href = "index.html"; return; }
        sb.auth.signOut().finally(function () { location.href = "index.html"; });
      }
      var add = e.target.closest("[data-add]");
      if (add) {
        e.preventDefault();
        addToCart(add.dataset.add);
      }
      var remove = e.target.closest("[data-remove]");
      if (remove) {
        e.preventDefault();
        removeFromCart(remove.dataset.remove);
        document.dispatchEvent(new CustomEvent("mucdo:cart"));
      }
      var download = e.target.closest("[data-download]");
      if (download) {
        e.preventDefault();
        downloadProduct(download.dataset.download, download);
      }
    });

    $$("[data-support-email]").forEach(function (a) {
      var email = CFG.SUPPORT_EMAIL;
      if (email) a.setAttribute("href", "mailto:" + email);
      else a.hidden = true;
    });

    syncCartBadge();
  }

  async function downloadProduct(productId, button) {
    if (!sb) { toast("Chưa cấu hình Supabase."); return; }
    if (!user) {
      location.href = loginUrl("de-thi.html?id=" + encodeURIComponent(productId));
      return;
    }
    setBusy(button, true, "Đang tạo link…");
    try {
      var res = await sb.functions.invoke("download", { body: { product_id: productId } });
      if (res.error) {
        var detail = "";
        try {
          if (res.error.context && res.error.context.json) {
            var payload = await res.error.context.json();
            detail = payload.error || "";
          }
        } catch (e) {}
        throw new Error(detail || "DOWNLOAD_FAILED");
      }
      if (!res.data || !res.data.url) throw new Error("DOWNLOAD_FAILED");
      window.location.href = res.data.url;
      toast("Đang tải file PDF…");
    } catch (err) {
      console.error(err);
      toast("Chưa tạo được link tải. Kiểm tra Edge Function và quyền mua.");
    } finally {
      setBusy(button, false);
    }
  }

  /* ---------- Trang chủ ---------- */

  async function initHome() {
    var featured = $("[data-featured]");
    var empty = $("[data-featured-empty]");
    var stat = $("[data-stat-products]");
    var grid = $("[data-subject-grid]");
    var products = await fetchPublicProducts();

    if (stat) stat.textContent = products.length ? products.length + " bộ đề" : "Đang cập nhật";
    if (featured) {
      var latest = products.slice(0, 3);
      featured.innerHTML = latest.map(cardHTML).join("");
      if (empty) empty.hidden = latest.length > 0;
    }
    if (grid) {
      var counts = {};
      products.forEach(function (p) { counts[p.subject] = (counts[p.subject] || 0) + 1; });
      grid.innerHTML = SUBJECTS.map(function (s) {
        var n = counts[s.slug] || 0;
        return (
          '<a class="subject" href="shop.html?mon=' + encodeURIComponent(s.slug) + '">' +
            '<span class="subject__name">' + esc(s.name) + "</span>" +
            '<span class="subject__count">' + (n ? n + " bộ đề" : "Chưa có đề") + "</span>" +
            '<svg class="subject__arrow" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 8h11M9 3.5L13.5 8 9 12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
          "</a>"
        );
      }).join("");
    }
    if (!CONFIGURED) {
      if (featured) featured.innerHTML = "";
      if (empty) empty.hidden = false;
    }
  }

  /* ---------- Danh sách đề ---------- */

  function initShop() {
    var productsBox = $("[data-products]");
    if (!productsBox) return;
    var chips = $("[data-chips]");
    var emptyBox = $(".shop .empty");
    var resultLine = $("[data-result]");
    var gradeSelect = $("#filter-grade");
    var sortSelect = $("#filter-sort");
    var searchInput = $("#filter-search");
    var all = [];
    var state = { subject: "all", grade: "all", q: "", sort: "new" };

    var params = new URLSearchParams(location.search);
    state.subject = params.get("mon") || "all";
    state.grade = params.get("lop") || "all";
    state.q = params.get("q") || "";

    chips.innerHTML = '<button class="chip is-active" type="button" data-subject="all">Tất cả</button>' +
      SUBJECTS.map(function (s) {
        return '<button class="chip" type="button" data-subject="' + esc(s.slug) + '">' + esc(s.name) + "</button>";
      }).join("");

    if (state.grade !== "all" && gradeSelect) gradeSelect.value = state.grade;
    if (searchInput) searchInput.value = state.q;

    function matches(p) {
      if (state.subject !== "all" && p.subject !== state.subject) return false;
      if (state.grade !== "all" && String(p.grade) !== String(state.grade)) return false;
      if (state.q) {
        var hay = DATA.normalize([p.title, p.description, subject(p.subject).name, "lop " + p.grade].join(" "));
        if (hay.indexOf(DATA.normalize(state.q)) === -1) return false;
      }
      return true;
    }

    function apply() {
      var list = all.filter(matches);
      if (state.sort === "price-asc") list.sort(function (a, b) { return a.price - b.price; });
      else if (state.sort === "price-desc") list.sort(function (a, b) { return b.price - a.price; });
      else if (state.sort === "title") list.sort(function (a, b) { return a.title.localeCompare(b.title, "vi"); });
      else list.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });

      productsBox.innerHTML = list.map(cardHTML).join("");
      if (emptyBox) {
        emptyBox.hidden = list.length > 0;
        if (!all.length) {
          emptyBox.innerHTML =
            "<h2>Kho đề đang được cập nhật</h2>" +
            "<p>Quản trị viên chưa đăng bộ đề nào. Bạn quay lại sau nhé.</p>" +
            '<a class="btn btn--secondary" href="index.html">Về trang chủ</a>';
        } else {
          emptyBox.innerHTML =
            "<h2>Không có bộ đề phù hợp</h2>" +
            "<p>Thử bỏ bộ lọc môn hoặc lớp, hoặc tìm bằng từ khác.</p>" +
            '<a class="btn btn--secondary" href="shop.html">Xoá bộ lọc</a>';
        }
      }
      if (resultLine) {
        if (!all.length) {
          resultLine.textContent = "Kho đề đang cập nhật";
        } else {
          var label = state.subject === "all" ? "Tất cả môn" : subject(state.subject).name;
          if (state.grade !== "all") label += " · Lớp " + state.grade;
          resultLine.textContent = list.length + " bộ đề · " + label;
        }
      }
      $$(".chip", chips).forEach(function (chip) {
        var active = chip.dataset.subject === state.subject;
        chip.classList.toggle("is-active", active);
        chip.setAttribute("aria-pressed", String(active));
      });
      var next = new URLSearchParams();
      if (state.subject !== "all") next.set("mon", state.subject);
      if (state.grade !== "all") next.set("lop", state.grade);
      if (state.q) next.set("q", state.q);
      var qs = next.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : ""));
    }

    chips.addEventListener("click", function (e) {
      var chip = e.target.closest(".chip");
      if (!chip) return;
      state.subject = chip.dataset.subject;
      apply();
    });
    if (gradeSelect) gradeSelect.addEventListener("change", function () { state.grade = gradeSelect.value; apply(); });
    if (sortSelect) sortSelect.addEventListener("change", function () { state.sort = sortSelect.value; apply(); });
    if (searchInput) {
      var timer = null;
      searchInput.addEventListener("input", function () {
        clearTimeout(timer);
        timer = setTimeout(function () { state.q = searchInput.value.trim(); apply(); }, 180);
      });
    }

    fetchPublicProducts().then(function (list) {
      all = list;
      apply();
    });
  }

  /* ---------- Chi tiết đề ---------- */

  async function initProduct() {
    var root = $("[data-product]");
    if (!root) return;
    var id = new URLSearchParams(location.search).get("id");
    if (!id) { location.replace("shop.html"); return; }
    var p = await fetchProduct(id);
    if (!p) {
      root.innerHTML = emptyHTML(
        "Không tìm thấy bộ đề",
        "Bộ đề có thể đã được ẩn hoặc đường dẫn không đúng.",
        '<a class="btn btn--primary" href="shop.html">Về danh sách đề</a>'
      );
      return;
    }

    document.title = p.title + " — " + (CFG.SITE_NAME || "Mực Đỏ");
    var crumb = $("[data-crumb-name]");
    if (crumb) crumb.textContent = p.title;
    var s = subject(p.subject);
    var ownedIds = await fetchOwnedIds();
    var owned = ownedIds.indexOf(p.id) !== -1;

    var meta = ['<span>Lớp ' + esc(p.grade) + "</span>"];
    if (p.pages) meta.push("<span>" + esc(p.pages) + " trang</span>");
    if (p.questions) meta.push("<span>" + esc(p.questions) + " câu</span>");
    meta.push("<span>Cập nhật " + esc(formatDate(p.updated_at || p.created_at)) + "</span>");

    root.innerHTML =
      '<div class="product-top">' +
        '<div class="product-visual">' + coverHTML(p) + "</div>" +
        '<div class="product-info">' +
          '<p class="eyebrow">' + esc(s.name) + " · Lớp " + esc(p.grade) + "</p>" +
          "<h1>" + esc(p.title) + "</h1>" +
          '<p class="lead">' + esc(p.description || "Đề thi dạng PDF, tải trong tài khoản sau khi mua.") + "</p>" +
          '<div class="product-meta">' + meta.join("") + "</div>" +
          '<div class="buybox">' +
            '<div class="buybox__row"><span class="price">' + money(p.price) + "</span>" +
              '<span class="buybox__note">Mua một lần<br>tải lại không giới hạn</span></div>' +
            '<div class="buybox-actions" data-buybox>' + (owned
              ? '<button class="btn btn--primary" type="button" data-download="' + esc(p.id) + '">Tải file PDF</button>'
              : '<button class="btn btn--primary" type="button" data-buy="' + esc(p.id) + '">Mua ngay</button>' +
                '<button class="btn btn--secondary" type="button" data-add="' + esc(p.id) + '">Thêm vào giỏ</button>') +
            "</div>" +
            '<p class="form__status" data-product-status role="status"></p>' +
            '<div class="buybox__trust">' +
              '<span>' + checkIcon() + "Thanh toán bằng số dư nạp từ mã</span>" +
              '<span>' + checkIcon() + "File PDF riêng tư, link tải có hạn</span>" +
              '<span>' + checkIcon() + "Mất file? Tải lại trong tài khoản</span>" +
            "</div>" +
          "</div>" +
        "</div>" +
      "</div>";

    var buy = $("[data-buy]", root);
    if (buy) {
      buy.addEventListener("click", async function () {
        if (!user) {
          location.href = loginUrl("de-thi.html?id=" + encodeURIComponent(p.id));
          return;
        }
        var status = $("[data-product-status]");
        setBusy(buy, true, "Đang thanh toán…");
        var res = await sb.rpc("purchase_products", { p_ids: [p.id] });
        setBusy(buy, false);
        if (res.error) {
          if (String(res.error.message).indexOf("INSUFFICIENT_FUNDS") !== -1) {
            location.href = "nap-tien.html?next=" + encodeURIComponent("de-thi.html?id=" + p.id) + "&thieu=1";
            return;
          }
          if (String(res.error.message).indexOf("ALREADY_OWNED") !== -1) {
            location.reload();
            return;
          }
          if (status) status.textContent = errorText(res.error, "Chưa mua được bộ đề này.");
          return;
        }
        if (res.data && res.data.balance != null) {
          profile = profile || {};
          profile.balance = res.data.balance;
          paintAccount();
        }
        toast("Đã mua bộ đề. Đang tạo link tải…");
        var box = $("[data-buybox]");
        if (box) box.innerHTML = '<button class="btn btn--primary" type="button" data-download="' + esc(p.id) + '">Tải file PDF</button>';
        downloadProduct(p.id, $("[data-download]", root));
      });
    }

    var related = $("[data-related]");
    if (related) {
      var all = await fetchPublicProducts();
      var list = all.filter(function (x) {
        return x.id !== p.id && (x.subject === p.subject || x.grade === p.grade);
      }).slice(0, 3);
      related.innerHTML = list.map(cardHTML).join("");
      var wrap = $("[data-related-wrap]");
      if (wrap) wrap.hidden = list.length === 0;
    }
  }

  /* ---------- Giỏ hàng ---------- */

  async function initCart() {
    var layout = $("[data-cart-layout]");
    if (!layout) return;
    var listBox = $("[data-cart-list]");
    var summary = $("[data-cart-summary]");

    async function render() {
      var ids = cartIds();
      if (!ids.length) {
        layout.innerHTML = emptyHTML(
          "Giỏ hàng đang trống",
          "Chọn một bộ đề trong kho để bắt đầu.",
          '<a class="btn btn--primary" href="shop.html">Xem kho đề</a>'
        );
        return;
      }
      var all = await fetchPublicProducts();
      var items = all.filter(function (p) { return ids.indexOf(p.id) !== -1; });
      if (!items.length) {
        clearCart();
        layout.innerHTML = emptyHTML(
          "Giỏ hàng đang trống",
          "Các bộ đề trong giỏ không còn bán. Chọn bộ khác trong kho.",
          '<a class="btn btn--primary" href="shop.html">Xem kho đề</a>'
        );
        return;
      }
      if (items.length !== ids.length) {
        var keep = {};
        items.forEach(function (p) { keep[p.id] = 1; });
        writeJSON(CART_KEY, keep);
        syncCartBadge();
      }

      listBox.innerHTML = items.map(function (p) {
        return (
          '<div class="cart-row">' +
            '<div class="cart-row__cover">' + coverHTML(p) + "</div>" +
            '<div class="cart-row__body">' +
              '<a class="cart-row__title" href="de-thi.html?id=' + encodeURIComponent(p.id) + '">' + esc(p.title) + "</a>" +
              '<p class="cart-row__meta">' + esc(subject(p.subject).name) + " · Lớp " + esc(p.grade) +
                (p.pages ? " · " + esc(p.pages) + " trang" : "") + " · PDF</p>" +
            "</div>" +
            '<div class="cart-row__side">' +
              '<span class="cart-row__price">' + money(p.price) + "</span>" +
              '<button class="cart-row__remove" type="button" data-remove="' + esc(p.id) + '">Bỏ</button>' +
            "</div>" +
          "</div>"
        );
      }).join("");

      var total = items.reduce(function (sum, p) { return sum + Number(p.price || 0); }, 0);
      summary.innerHTML =
        "<h2>Tổng đơn</h2>" +
        '<div class="summary__row"><span>' + items.length + " bộ đề</span><span>" + money(total) + "</span></div>" +
        '<div class="summary__row"><span>Phí giao file</span><span>0đ</span></div>' +
        '<div class="summary__total"><span>Thanh toán</span><strong>' + money(total) + "</strong></div>" +
        '<a class="btn btn--primary btn--block" href="thanh-toan.html">Thanh toán</a>' +
        '<p class="summary__note">Thanh toán bằng số dư tài khoản. Chưa có đủ số dư? <a href="nap-tien.html">Nạp bằng mã</a>.</p>';
    }

    document.addEventListener("mucdo:cart", render);
    render();
  }

  /* ---------- Thanh toán ---------- */

  async function initCheckout() {
    var layout = $("[data-checkout-layout]");
    if (!layout) return;
    var main = $("[data-checkout-main]");
    var summary = $("[data-checkout-summary]");
    await authReady;
    if (!user) {
      layout.innerHTML = emptyHTML(
        "Cần đăng nhập để thanh toán",
        "Số dư và các bộ đề đã mua được lưu trong tài khoản của bạn.",
        '<a class="btn btn--primary" href="' + loginUrl("thanh-toan.html") + '">Đăng nhập</a>' +
        '<a class="btn btn--secondary" href="shop.html">Tiếp tục xem đề</a>'
      );
      return;
    }
    if (!profile) await loadProfile();

    var ids = cartIds();
    if (!ids.length) {
      layout.innerHTML = emptyHTML(
        "Giỏ hàng đang trống",
        "Chọn một bộ đề trước khi thanh toán.",
        '<a class="btn btn--primary" href="shop.html">Xem kho đề</a>'
      );
      return;
    }
    var all = await fetchPublicProducts();
    var items = all.filter(function (p) { return ids.indexOf(p.id) !== -1; });
    if (!items.length) {
      clearCart();
      layout.innerHTML = emptyHTML("Giỏ hàng đang trống", "Các bộ đề trong giỏ không còn bán.", '<a class="btn btn--primary" href="shop.html">Xem kho đề</a>');
      return;
    }

    var total = items.reduce(function (sum, p) { return sum + Number(p.price || 0); }, 0);
    var balance = Number(profile ? profile.balance : 0);
    var enough = balance >= total;

    summary.innerHTML =
      "<h2>Đơn của bạn</h2>" +
      items.map(function (p) {
        return (
          '<div class="summary__item">' +
            '<div class="summary__item-cover">' + coverHTML(p) + "</div>" +
            "<div><strong>" + esc(p.title) + "</strong><span>" + esc(subject(p.subject).name) + " · Lớp " + esc(p.grade) + " · PDF</span></div>" +
            "<em>" + money(p.price) + "</em>" +
          "</div>"
        );
      }).join("") +
      '<div class="summary__row"><span>Tạm tính</span><span>' + money(total) + "</span></div>" +
      '<div class="summary__row"><span>Số dư hiện tại</span><span data-checkout-balance>' + money(balance) + "</span></div>" +
      '<div class="summary__total"><span>Thanh toán</span><strong>' + money(total) + "</strong></div>" +
      '<p class="summary__note">File gửi trong tài khoản ngay sau khi thanh toán. Bạn tải lại được bất cứ lúc nào.</p>';

    main.innerHTML =
      '<div class="form-card">' +
        "<h2>Thanh toán bằng số dư</h2>" +
        '<p class="form-intro">Không dùng ví điện tử hay chuyển khoản. Bạn nạp tiền bằng mã do quản trị viên cấp, sau đó trừ trực tiếp vào số dư.</p>' +
        '<div class="balance-card">' +
          '<span>Số dư khả dụng</span><strong data-balance>' + money(balance) + "</strong>" +
          (enough ? '<span class="pill pill--ok">Đủ để thanh toán</span>' : '<span class="pill pill--warn">Còn thiếu ' + money(total - balance) + "</span>") +
        "</div>" +
        (enough
          ? '<button class="btn btn--primary btn--block btn--lg" type="button" data-confirm>' + "Xác nhận mua · " + money(total) + "</button>"
          : '<a class="btn btn--primary btn--block btn--lg" href="nap-tien.html?next=' + encodeURIComponent("thanh-toan.html") + '&thieu=1">Nạp thêm tiền</a>' +
            '<p class="field__hint" style="text-align:center;margin-top:10px">Cần thêm ' + money(total - balance) + " để hoàn tất đơn này.</p>") +
        '<p class="form__status" data-checkout-status role="status"></p>' +
        '<p class="summary__note">Đây là giao dịch mua file số. Sau khi trừ số dư, bộ đề được thêm vào tài khoản và không thể tự huỷ.</p>' +
      "</div>";

    var confirm = $("[data-confirm]");
    if (confirm) {
      confirm.addEventListener("click", async function () {
        var status = $("[data-checkout-status]");
        setBusy(confirm, true, "Đang thanh toán…");
        var res = await sb.rpc("purchase_products", { p_ids: items.map(function (p) { return p.id; }) });
        if (res.error) {
          setBusy(confirm, false);
          if (status) status.textContent = errorText(res.error, "Chưa thanh toán được.");
          if (String(res.error.message).indexOf("INSUFFICIENT_FUNDS") !== -1) {
            location.href = "nap-tien.html?next=" + encodeURIComponent("thanh-toan.html") + "&thieu=1";
          }
          return;
        }
        profile = profile || {};
        profile.balance = res.data.balance;
        paintAccount();
        clearCart();
        var successItems = items.map(function (p) {
          return '<li><span>' + esc(p.title) + " · Lớp " + esc(p.grade) + "</span>" +
            '<button class="btn btn--ghost btn--sm" type="button" data-download="' + esc(p.id) + '">Tải PDF</button></li>';
        }).join("");
        layout.classList.add("is-done");
        layout.innerHTML =
          '<div class="success">' +
            '<div class="success__icon">' + checkIcon() + "</div>" +
            "<h1>Thanh toán thành công</h1>" +
            "<p>Đã trừ <b>" + money(total) + "</b> từ số dư. Số dư còn lại: <b>" + money(res.data.balance) + "</b>.</p>" +
            '<ul class="success__list">' + successItems + "</ul>" +
            '<div class="success__actions">' +
              '<a class="btn btn--primary" href="tai-khoan.html">Xem kho đã mua</a>' +
              '<a class="btn btn--secondary" href="shop.html">Tiếp tục xem đề</a>' +
            "</div>" +
            '<p class="success__demo">Bộ đề đã nằm trong tài khoản. Nếu mất file, mở “Đã mua” để tải lại.</p>' +
          "</div>";
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
  }

  /* ---------- Nạp tiền bằng mã ---------- */

  async function initTopup() {
    var form = $("[data-topup-form]");
    if (!form) return;
    var ok = await requireUser("nap-tien.html" + location.search);
    if (!ok) return;
    if (!profile) await loadProfile();
    var balanceEls = $$("[data-balance]");
    var status = $("[data-topup-status]");
    var codeInput = $("#topup-code");
    var amountEl = $("[data-topup-amount]");

    function paintBalance() {
      var value = money(profile ? profile.balance : 0);
      balanceEls.forEach(function (el) { el.textContent = value; });
    }
    paintBalance();
    paintAccount();

    if (new URLSearchParams(location.search).get("thieu") === "1" && status) {
      status.textContent = "Số dư chưa đủ cho đơn hàng. Nhập mã nạp để tiếp tục.";
    }

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      var code = codeInput.value.trim();
      if (!code) {
        status.textContent = "Nhập mã nạp tiền.";
        codeInput.focus();
        return;
      }
      var btn = form.querySelector('button[type="submit"]');
      setBusy(btn, true, "Đang kiểm tra…");
      status.textContent = "";
      var res = await sb.rpc("redeem_code", { p_code: code });
      setBusy(btn, false);
      if (res.error) {
        status.textContent = errorText(res.error, "Không nhập được mã.");
        return;
      }
      var amount = Number(res.data.amount || 0);
      profile = profile || {};
      profile.balance = res.data.balance;
      paintBalance();
      paintAccount();
      if (amountEl) amountEl.textContent = money(amount);
      codeInput.value = "";
      status.textContent = "Đã nạp " + money(amount) + ". Số dư mới: " + money(res.data.balance) + ".";
      toast("Nạp thành công " + money(amount));
      var next = new URLSearchParams(location.search).get("next");
      if (next) {
        var box = $("[data-topup-next]");
        if (box) {
          box.hidden = false;
          box.innerHTML = '<a class="btn btn--primary" href="' + esc(next) + '">Tiếp tục thanh toán</a>';
        }
      }
    });
  }

  /* ---------- Tài khoản: đã mua + cài đặt ---------- */

  async function initAccount() {
    var root = $("[data-account-page]");
    if (!root) return;
    var ok = await requireUser("tai-khoan.html");
    if (!ok) return;
    if (!profile) await loadProfile();

    $("[data-account-title]").textContent = (profile && profile.full_name) || user.email;
    $("[data-account-email]").textContent = user.email;
    $$("[data-balance]").forEach(function (el) { el.textContent = money(profile ? profile.balance : 0); });

    /* Tabs */
    var tabs = $$("[data-account-tab]");
    var panels = $$("[data-account-panel]");
    function showTab(name) {
      tabs.forEach(function (t) {
        var active = t.dataset.accountTab === name;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", String(active));
      });
      panels.forEach(function (p) { p.hidden = p.dataset.accountPanel !== name; });
      if (name === "settings" && location.hash !== "#cai-dat") {
        history.replaceState(null, "", "#cai-dat");
      } else if (name === "purchases" && location.hash === "#cai-dat") {
        history.replaceState(null, "", location.pathname + location.search);
      }
    }
    tabs.forEach(function (t) {
      t.addEventListener("click", function () { showTab(t.dataset.accountTab); });
    });
    window.addEventListener("hashchange", function () {
      showTab(location.hash === "#cai-dat" ? "settings" : "purchases");
    });
    showTab(location.hash === "#cai-dat" ? "settings" : "purchases");

    /* Đã mua */
    var purchasesBox = $("[data-purchases]");
    var emptyBox = $("[data-purchases-empty]");
    async function loadPurchases() {
      var res = await sb.from("purchases").select("product_id,amount,created_at").eq("user_id", user.id).order("created_at", { ascending: false });
      if (res.error) {
        purchasesBox.innerHTML = emptyHTML("Chưa tải được đơn", "Kiểm tra kết nối rồi thử lại.", "");
        return;
      }
      var rows = res.data || [];
      if (!rows.length) {
        purchasesBox.innerHTML = "";
        if (emptyBox) emptyBox.hidden = false;
        return;
      }
      if (emptyBox) emptyBox.hidden = true;
      var ids = rows.map(function (r) { return r.product_id; });
      var prodRes = await sb.from("products").select("id,title,subject,grade,pages,questions").in("id", ids);
      var map = {};
      (prodRes.data || []).forEach(function (p) { map[p.id] = p; });
      purchasesBox.innerHTML = rows.map(function (r) {
        var p = map[r.product_id];
        if (!p) return "";
        return (
          '<div class="purchase-row">' +
            '<div class="purchase-row__cover">' + coverHTML(p) + "</div>" +
            '<div class="purchase-row__body">' +
              '<a class="purchase-row__title" href="de-thi.html?id=' + encodeURIComponent(p.id) + '">' + esc(p.title) + "</a>" +
              '<p class="purchase-row__meta">' + esc(subject(p.subject).name) + " · Lớp " + esc(p.grade) +
                (p.pages ? " · " + esc(p.pages) + " trang" : "") + "</p>" +
              '<p class="purchase-row__meta">Mua ngày ' + esc(formatDate(r.created_at)) + " · " + money(r.amount) + "</p>" +
            "</div>" +
            '<button class="btn btn--secondary btn--sm" type="button" data-download="' + esc(p.id) + '">Tải PDF</button>' +
          "</div>"
        );
      }).join("");
    }
    loadPurchases();

    /* Hồ sơ */
    var nameForm = $("[data-profile-form]");
    if (nameForm) {
      var nameInput = $("#account-name");
      if (nameInput) nameInput.value = (profile && profile.full_name) || "";
      nameForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var status = $("[data-profile-status]");
        var btn = nameForm.querySelector('button[type="submit"]');
        setBusy(btn, true);
        var res = await sb.from("profiles").update({ full_name: nameInput.value.trim() }).eq("id", user.id);
        setBusy(btn, false);
        if (res.error) { status.textContent = errorText(res.error, "Chưa lưu được tên."); return; }
        profile.full_name = nameInput.value.trim();
        paintAccount();
        status.textContent = "Đã lưu tên hiển thị.";
      });
    }

    /* Email */
    var emailForm = $("[data-email-form]");
    if (emailForm) {
      emailForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var status = $("[data-email-status]");
        var input = $("#account-email-new");
        var email = input.value.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          status.textContent = "Email mới không hợp lệ.";
          input.focus();
          return;
        }
        var btn = emailForm.querySelector('button[type="submit"]');
        setBusy(btn, true);
        var res = await sb.auth.updateUser({ email: email });
        setBusy(btn, false);
        if (res.error) { status.textContent = errorText(res.error, "Chưa đổi được email."); return; }
        status.textContent = "Đã gửi email xác nhận tới địa chỉ mới. Mở email để hoàn tất.";
        input.value = "";
      });
    }

    /* Mật khẩu */
    var passForm = $("[data-password-form]");
    if (passForm) {
      passForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var status = $("[data-password-status]");
        var pass = $("#account-password");
        var confirm = $("#account-password-2");
        if (pass.value.length < 8) {
          status.textContent = "Mật khẩu mới cần ít nhất 8 ký tự.";
          pass.focus();
          return;
        }
        if (pass.value !== confirm.value) {
          status.textContent = "Hai lần nhập mật khẩu chưa khớp.";
          confirm.focus();
          return;
        }
        var btn = passForm.querySelector('button[type="submit"]');
        setBusy(btn, true);
        var res = await sb.auth.updateUser({ password: pass.value });
        setBusy(btn, false);
        if (res.error) { status.textContent = errorText(res.error, "Chưa đổi được mật khẩu."); return; }
        pass.value = "";
        confirm.value = "";
        status.textContent = "Đã đổi mật khẩu. Lần đăng nhập sau dùng mật khẩu mới.";
      });
    }

    /* 2FA */
var mfaBox = $("[data-mfa]");
    var mfaEnroll = $("[data-mfa-enroll]");
    var mfaSetup = $("[data-mfa-setup]");
    var mfaStatus = $("[data-mfa-status]");
    var pendingFactor = null;

    async function renderMfa() {
      if (!mfaBox) return;
      var res = await sb.auth.mfa.listFactors();
      if (res.error) {
        mfaBox.innerHTML = '<p class="muted">Chưa tải được trạng thái 2FA.</p>';
        return;
      }
      var factors = (res.data && res.data.all) || [];
      var verified = factors.filter(function (f) { return f.factor_type === "totp" && f.status === "verified"; })[0];
      if (verified) {
        mfaBox.innerHTML =
          '<div class="mfa-state"><span class="pill pill--ok">Đang bật</span>' +
          "<p>Ứng dụng xác thực đã được liên kết. Khi đăng nhập, bạn sẽ nhập thêm mã 6 số.</p>" +
          '<button class="btn btn--ghost btn--sm" type="button" data-mfa-disable>Tắt 2FA</button></div>';
        var disable = $("[data-mfa-disable]", mfaBox);
        if (disable) disable.addEventListener("click", async function () {
          if (!confirm("Tắt xác minh 2 bước cho tài khoản này?")) return;
          setBusy(disable, true);
          var out = await sb.auth.mfa.unenroll({ factorId: verified.id });
          setBusy(disable, false);
          if (out.error) { mfaStatus.textContent = errorText(out.error, "Chưa tắt được 2FA."); return; }
          renderMfa();
        });
      } else {
        mfaBox.innerHTML =
          '<div class="mfa-state"><span class="pill">Chưa bật</span>' +
          "<p>Dùng Google Authenticator, Microsoft Authenticator hoặc ứng dụng TOTP bất kỳ.</p>" +
          '<button class="btn btn--secondary btn--sm" type="button" data-mfa-start>Bật xác minh 2 bước</button></div>';
        var start = $("[data-mfa-start]", mfaBox);
        if (start) start.addEventListener("click", async function () {
          setBusy(start, true);

          // Gỡ factor totp chưa xác thực (unverified) còn sót trước khi tạo mới
          var current = await sb.auth.mfa.listFactors();
          if (!current.error && current.data && Array.isArray(current.data.all)) {
            var staleFactors = current.data.all.filter(function (f) {
              return f.factor_type === "totp" && f.status !== "verified";
            });
            for (var i = 0; i < staleFactors.length; i++) {
              await sb.auth.mfa.unenroll({ factorId: staleFactors[i].id });
            }
          }

          var enroll = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Mực Đỏ" });
          setBusy(start, false);
          if (enroll.error) { mfaStatus.textContent = errorText(enroll.error, "Chưa tạo được 2FA."); return; }
          pendingFactor = enroll.data.id;
          if (mfaSetup) {
            mfaSetup.hidden = false;
            var qr = $("[data-mfa-qr]");
            var secret = $("[data-mfa-secret]");
            if (qr) {
              qr.innerHTML = "";
              var img = document.createElement("img");
              img.src = enroll.data.totp.qr_code;
              img.alt = "Mã QR để thêm tài khoản vào ứng dụng xác thực";
              img.width = 180;
              img.height = 180;
              qr.appendChild(img);
            }
            if (secret) secret.textContent = enroll.data.totp.secret;
          }
          mfaStatus.textContent = "Quét mã QR rồi nhập mã 6 số để hoàn tất.";
        });
      }
    }
    renderMfa();

    var mfaForm = $("[data-mfa-form]");
    if (mfaForm) {
      mfaForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var code = $("#mfa-code").value.trim();
        if (!/^\d{6}$/.test(code)) {
          mfaStatus.textContent = "Mã gồm 6 chữ số.";
          return;
        }
        var btn = mfaForm.querySelector('button[type="submit"]');
        setBusy(btn, true);
        var ch = await sb.auth.mfa.challenge({ factorId: pendingFactor });
        if (ch.error) {
          setBusy(btn, false);
          mfaStatus.textContent = errorText(ch.error, "Chưa tạo được thử thách 2FA.");
          return;
        }
        var verify = await sb.auth.mfa.verify({ factorId: pendingFactor, challengeId: ch.data.id, code: code });
        setBusy(btn, false);
        if (verify.error) {
          mfaStatus.textContent = "Mã chưa đúng. Thử mã mới từ ứng dụng.";
          return;
        }
        mfaForm.reset();
        if (mfaSetup) mfaSetup.hidden = true;
        mfaStatus.textContent = "Đã bật xác minh 2 bước.";
        renderMfa();
      });
    }

    /* Giao diện sáng/tối */
    $$("[data-theme-set]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(document.documentElement.getAttribute("data-theme") === btn.dataset.themeSet));
    });
  }

  /* ---------- Đăng nhập / đăng ký ---------- */

  function initAuthPage() {
    var loginForm = $("[data-login-form]");
    var registerForm = $("[data-register-form]");
    if (!loginForm && !registerForm) return;

    if (!CONFIGURED) {
      var note = $("[data-auth-status]") || $("[data-register-status]");
      if (note) note.textContent = "Chưa kết nối Supabase. Điền js/config.js trước khi đăng nhập.";
    }

    if (loginForm) {
      initLogin(loginForm);
    }
    if (registerForm) {
      registerForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var status = $("[data-register-status]");
        var name = $("#reg-name").value.trim();
        var email = $("#reg-email").value.trim();
        var pass = $("#reg-password").value;
        var pass2 = $("#reg-password-2").value;
        var terms = $("#reg-terms");
        if (!name) { status.textContent = "Ghi tên bạn dùng trong tài khoản."; return; }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { status.textContent = "Email không hợp lệ."; return; }
        if (pass.length < 8) { status.textContent = "Mật khẩu cần ít nhất 8 ký tự."; return; }
        if (pass !== pass2) { status.textContent = "Hai lần nhập mật khẩu chưa khớp."; return; }
        if (terms && !terms.checked) { status.textContent = "Bạn cần đồng ý với điều khoản."; return; }
        if (!sb) { status.textContent = "Chưa kết nối Supabase."; return; }
        var btn = registerForm.querySelector('button[type="submit"]');
        setBusy(btn, true);
        var res = await sb.auth.signUp({
          email: email,
          password: pass,
          options: {
            data: { full_name: name },
            emailRedirectTo: new URL("dang-nhap.html", location.href).href
          }
        });
        setBusy(btn, false);
        if (res.error) { status.textContent = errorText(res.error, "Chưa tạo được tài khoản."); return; }
        if (res.data && res.data.session) {
          location.href = safeNext("tai-khoan.html");
        } else {
          status.textContent = "Đã gửi email xác nhận. Mở email để kích hoạt tài khoản rồi đăng nhập.";
          registerForm.reset();
        }
      });
    }
  }

  function initLogin(form) {
    var status = $("[data-auth-status]");
    var mfaStep = $("[data-mfa-step]");
    var mfaForm = $("[data-mfa-form-login]");
    var pendingFactor = null;

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (!sb) { status.textContent = "Chưa kết nối Supabase."; return; }
      var email = $("#login-email").value.trim();
      var pass = $("#login-password").value;
      if (!email || !pass) { status.textContent = "Nhập email và mật khẩu."; return; }
      var btn = form.querySelector('button[type="submit"]');
      setBusy(btn, true);
      status.textContent = "";
      var res = await sb.auth.signInWithPassword({ email: email, password: pass });
      setBusy(btn, false);
      if (res.error) { status.textContent = errorText(res.error, "Chưa đăng nhập được."); return; }

      var aal = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal.data && aal.data.nextLevel === "aal2" && aal.data.currentLevel !== "aal2") {
        var factors = await sb.auth.mfa.listFactors();
        var factor = ((factors.data && factors.data.all) || []).filter(function (f) {
          return f.factor_type === "totp" && f.status === "verified";
        })[0];
        if (!factor) {
          status.textContent = "Tài khoản bật 2FA nhưng không tìm thấy yếu tố xác thực.";
          return;
        }
        pendingFactor = factor.id;
        form.hidden = true;
        if (mfaStep) mfaStep.hidden = false;
        var codeInput = $("#login-mfa-code");
        if (codeInput) codeInput.focus();
        return;
      }
      location.href = safeNext("tai-khoan.html");
    });

    if (mfaForm) {
      mfaForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        var mfaStatus = $("[data-mfa-login-status]");
        var code = $("#login-mfa-code").value.trim();
        if (!/^\d{6}$/.test(code)) { mfaStatus.textContent = "Mã gồm 6 chữ số."; return; }
        var btn = mfaForm.querySelector('button[type="submit"]');
        setBusy(btn, true);
        var ch = await sb.auth.mfa.challenge({ factorId: pendingFactor });
        if (ch.error) {
          setBusy(btn, false);
          mfaStatus.textContent = errorText(ch.error, "Chưa tạo được thử thách 2FA.");
          return;
        }
        var verify = await sb.auth.mfa.verify({ factorId: pendingFactor, challengeId: ch.data.id, code: code });
        setBusy(btn, false);
        if (verify.error) { mfaStatus.textContent = "Mã chưa đúng. Thử mã mới."; return; }
        location.href = safeNext("tai-khoan.html");
      });
    }
  }

  /* ---------- Khởi động ---------- */

  function checkIcon() {
    return '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 8.5l3.5 3.5 7.5-8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function route() {
    var page = document.body.dataset.page;
    if (page === "home") initHome();
    else if (page === "shop") initShop();
    else if (page === "product") initProduct();
    else if (page === "cart") initCart();
    else if (page === "checkout") initCheckout();
    else if (page === "topup") initTopup();
    else if (page === "account") initAccount();
    else if (page === "auth") initAuthPage();
    else if (page === "admin" && window.MUCDO_ADMIN) window.MUCDO_ADMIN.init();
  }

  window.MUCDO = {
    sb: function () { return sb; },
    user: function () { return user; },
    profile: function () { return profile; },
    ready: function () { return authReady; },
    money: money,
    esc: esc,
    subject: subject,
    toast: toast,
    errorText: errorText,
    downloadProduct: downloadProduct,
    fetchPublicProducts: fetchPublicProducts,
    coverHTML: coverHTML,
    paintAccount: paintAccount
  };

  document.addEventListener("DOMContentLoaded", async function () {
    initTheme();
    sb = initSupabase();
    initHeader();
    configBanner();
    authReady = initAuth();
    await authReady;
    syncCartBadge();
    route();
  });
})();
