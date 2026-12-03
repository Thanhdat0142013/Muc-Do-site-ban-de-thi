/* =========================================================
   Mực Đỏ — bảng quản trị.
   Chỉ tài khoản có profiles.role = 'admin' mới dùng được.
   Mọi thao tác ghi đều được Supabase RLS kiểm tra lại.
   ========================================================= */

(function () {
  "use strict";

  var M = window.MUCDO;
  var DATA = window.TRAMDE;
  var PAGE = null;
  var sb = null;
  var profile = null;
  var products = [];
  var editingId = null;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) { return M.esc(value); }
  function money(value) { return M.money(value); }

  function ts(value) {
    if (!value) return "";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" });
  }

  function toLocalInput(value) {
    if (!value) return "";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function statusPill(text, tone) {
    return '<span class="pill' + (tone ? " pill--" + tone : "") + '">' + esc(text) + "</span>";
  }

  function safeFileName(name) {
    return String(name || "file.pdf")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]/g, "-")
      .replace(/-+/g, "-")
      .slice(-60) || "file.pdf";
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  /* ---------- Tab ---------- */

  function initTabs() {
    var tabs = $$("[data-admin-tab]");
    var panels = $$("[data-admin-panel]");
    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        tabs.forEach(function (t) {
          t.classList.toggle("is-active", t === tab);
          t.setAttribute("aria-selected", String(t === tab));
        });
        panels.forEach(function (p) { p.hidden = p.dataset.adminPanel !== tab.dataset.adminTab; });
      });
    });
  }

  /* ---------- Đề thi ---------- */

  function fillSelects() {
    var subjectSelect = $("#ap-subject");
    if (subjectSelect) {
      subjectSelect.innerHTML = DATA.SUBJECTS.map(function (s) {
        return '<option value="' + esc(s.slug) + '">' + esc(s.name) + "</option>";
      }).join("");
    }
    var gradeSelect = $("#ap-grade");
    if (gradeSelect) {
      gradeSelect.innerHTML = DATA.GRADES.map(function (g) {
        return '<option value="' + g + '">Lớp ' + g + "</option>";
      }).join("");
    }
  }

  async function loadProducts() {
    var res = await sb.from("admin_products").select("*").order("created_at", { ascending: false });
    if (res.error) {
      $("[data-admin-products]").innerHTML = '<tr><td colspan="6">' + esc(M.errorText(res.error, "Chưa tải được danh sách đề.")) + "</td></tr>";
      return;
    }
    products = res.data || [];
    renderProducts();
  }

  function renderProducts() {
    var body = $("[data-admin-products]");
    if (!body) return;
    if (!products.length) {
      body.innerHTML = '<tr><td colspan="6" class="table-empty">Chưa có bộ đề nào. Thêm bộ đề đầu tiên ở biểu mẫu bên trên.</td></tr>';
      return;
    }
    body.innerHTML = products.map(function (p) {
      return (
        "<tr>" +
          "<td><strong>" + esc(p.title) + "</strong><span class=\"table-sub\">" + esc(DATA.subject(p.subject).name) + " · Lớp " + esc(p.grade) + "</span></td>" +
          "<td>" + money(p.price) + "</td>" +
          "<td>" + (p.pdf_path ? statusPill("Có PDF", "ok") : statusPill("Thiếu PDF", "warn")) + "</td>" +
          "<td>" + (p.published ? statusPill("Đang bán", "ok") : statusPill("Đã ẩn", "warn")) + "</td>" +
          "<td>" + esc(ts(p.created_at)) + "</td>" +
          '<td class="table-actions">' +
            '<button class="btn btn--ghost btn--sm" type="button" data-edit="' + esc(p.id) + '">Sửa</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-toggle="' + esc(p.id) + '">' + (p.published ? "Ẩn" : "Bán") + "</button>" +
            '<button class="btn btn--ghost btn--sm is-danger" type="button" data-delete="' + esc(p.id) + '">Xoá</button>' +
          "</td>" +
        "</tr>"
      );
    }).join("");
  }

  function resetProductForm() {
    editingId = null;
    var form = $("[data-product-form]");
    if (form) form.reset();
    $("#ap-id").value = "";
    $("#ap-old-path").value = "";
    $("#ap-published").checked = true;
    $("[data-product-submit]").textContent = "Đăng bộ đề";
    $("[data-product-cancel]").hidden = true;
    var status = $("[data-product-status]");
    if (status) status.textContent = "";
    var hint = $("[data-pdf-hint]");
    if (hint) hint.textContent = "File PDF bắt buộc khi đăng đề mới. Dung lượng tối đa theo cấu hình Storage.";
  }

  function editProduct(id) {
    var p = products.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    editingId = p.id;
    $("#ap-id").value = p.id;
    $("#ap-old-path").value = p.pdf_path || "";
    $("#ap-title").value = p.title || "";
    $("#ap-subject").value = p.subject || "toan";
    $("#ap-grade").value = String(p.grade || 12);
    $("#ap-price").value = p.price || 0;
    $("#ap-pages").value = p.pages || "";
    $("#ap-questions").value = p.questions || "";
    $("#ap-desc").value = p.description || "";
    $("#ap-published").checked = Boolean(p.published);
    $("[data-product-submit]").textContent = "Lưu thay đổi";
    $("[data-product-cancel]").hidden = false;
    var hint = $("[data-pdf-hint]");
    if (hint) hint.textContent = "Để trống nếu giữ file PDF hiện tại. Chọn file mới để thay.";
    $("[data-product-form]").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function submitProduct(event) {
    event.preventDefault();
    var status = $("[data-product-status]");
    var submit = $("[data-product-submit]");
    var title = $("#ap-title").value.trim();
    var subject = $("#ap-subject").value;
    var grade = Number($("#ap-grade").value);
    var price = Number($("#ap-price").value);
    var pages = $("#ap-pages").value ? Number($("#ap-pages").value) : null;
    var questions = $("#ap-questions").value ? Number($("#ap-questions").value) : null;
    var description = $("#ap-desc").value.trim();
    var published = $("#ap-published").checked;
    var file = $("#ap-pdf").files[0] || null;
    var oldPath = $("#ap-old-path").value;

    if (!title) { status.textContent = "Ghi tên bộ đề."; $("#ap-title").focus(); return; }
    if (!description) { status.textContent = "Ghi mô tả để học sinh biết trong đề có gì."; $("#ap-desc").focus(); return; }
    if (!Number.isFinite(price) || price < 0) { status.textContent = "Giá không hợp lệ."; $("#ap-price").focus(); return; }
    if (!editingId && !file) { status.textContent = "Chọn file PDF cho bộ đề mới."; $("#ap-pdf").focus(); return; }
    if (file && file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      status.textContent = "Chỉ nhận file PDF.";
      return;
    }

    M.toast("Đang lưu bộ đề…");
    submit.disabled = true;
    var oldLabel = submit.textContent;
    submit.textContent = "Đang lưu…";
    status.textContent = "";

    try {
      var id = editingId || uuid();
      var pdfPath = oldPath || null;

      if (file) {
        var path = id + "/" + Date.now() + "-" + safeFileName(file.name);
        var up = await sb.storage.from("exams").upload(path, file, {
          cacheControl: "3600",
          upsert: false,
          contentType: "application/pdf"
        });
        if (up.error) throw new Error(M.errorText(up.error, "Chưa tải được file PDF lên kho."));
        pdfPath = path;
      }

      if (editingId) {
        var patch = {
          title: title,
          subject: subject,
          grade: grade,
          price: price,
          pages: pages,
          questions: questions,
          description: description,
          published: published,
          updated_at: new Date().toISOString()
        };
        var res = await sb.from("products").update(patch).eq("id", editingId);
        if (res.error) throw new Error(M.errorText(res.error, "Chưa lưu được bộ đề."));
        if (file) {
          var fileRes = await sb.from("product_files").upsert({
            product_id: editingId,
            pdf_path: pdfPath,
            updated_at: new Date().toISOString()
          });
          if (fileRes.error) throw new Error(M.errorText(fileRes.error, "Chưa lưu được đường dẫn file PDF."));
          if (oldPath) await sb.storage.from("exams").remove([oldPath]);
        }
      } else {
        var row = {
          id: id,
          title: title,
          subject: subject,
          grade: grade,
          price: price,
          pages: pages,
          questions: questions,
          description: description,
          published: published,
          created_by: M.user().id
        };
        var ins = await sb.from("products").insert(row);
        if (ins.error) throw new Error(M.errorText(ins.error, "Chưa đăng được bộ đề."));
        var fileIns = await sb.from("product_files").insert({
          product_id: id,
          pdf_path: pdfPath
        });
        if (fileIns.error) {
          await sb.from("products").delete().eq("id", id);
          if (pdfPath) await sb.storage.from("exams").remove([pdfPath]);
          throw new Error(M.errorText(fileIns.error, "Chưa lưu được file PDF cho bộ đề."));
        }
      }

      M.toast(editingId ? "Đã lưu thay đổi." : "Đã đăng bộ đề.");
      resetProductForm();
      await loadProducts();
    } catch (err) {
      status.textContent = err.message || "Có lỗi khi lưu bộ đề.";
    } finally {
      submit.disabled = false;
      submit.textContent = oldLabel;
    }
  }

  async function deleteProduct(id) {
    var p = products.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    if (!confirm("Xoá vĩnh viễn bộ đề “" + p.title + "”? Nếu đã có người mua, hãy dùng nút Ẩn thay vì xoá.")) return;
    var res = await sb.from("products").delete().eq("id", id);
    if (res.error) {
      M.toast("Không xoá được vì đã có người mua. Hãy bấm Ẩn để ngừng bán.");
      return;
    }
    if (p.pdf_path) await sb.storage.from("exams").remove([p.pdf_path]);
    M.toast("Đã xoá bộ đề.");
    await loadProducts();
  }

  async function toggleProduct(id) {
    var p = products.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    var res = await sb.from("products").update({ published: !p.published, updated_at: new Date().toISOString() }).eq("id", id);
    if (res.error) { M.toast("Chưa đổi được trạng thái."); return; }
    M.toast(p.published ? "Đã ẩn bộ đề." : "Đã mở bán bộ đề.");
    await loadProducts();
  }

  function initProducts() {
    fillSelects();
    resetProductForm();
    loadProducts();
    $("[data-product-form]").addEventListener("submit", submitProduct);
    $("[data-product-cancel]").addEventListener("click", resetProductForm);
    document.addEventListener("click", function (e) {
      var edit = e.target.closest("[data-edit]");
      if (edit) { editProduct(edit.dataset.edit); return; }
      var del = e.target.closest("[data-delete]");
      if (del) { deleteProduct(del.dataset.delete); return; }
      var toggle = e.target.closest("[data-toggle]");
      if (toggle) { toggleProduct(toggle.dataset.toggle); }
    });
  }

  /* ---------- Mã nạp ---------- */

  function codeStatus(c) {
    var now = Date.now();
    if (!c.active) return statusPill("Tạm dừng", "warn");
    if (c.kind === "single" && c.used_by) return statusPill("Đã dùng", "warn");
    if (c.starts_at && new Date(c.starts_at).getTime() > now) return statusPill("Chưa bắt đầu", "warn");
    if (c.ends_at && new Date(c.ends_at).getTime() < now) return statusPill("Hết hạn", "warn");
    return statusPill("Đang dùng", "ok");
  }

  function initCodeKind() {
    var kind = $("#ac-kind");
    var count = $("#ac-count");
    var countField = $("[data-count-field]");
    if (!kind) return;
    function sync() {
      var isEvent = kind.value === "event";
      if (countField) countField.hidden = isEvent;
      if (count) count.disabled = isEvent;
      var start = $("#ac-start");
      var end = $("#ac-end");
      if (start) start.required = isEvent;
      if (end) end.required = isEvent;
    }
    kind.addEventListener("change", sync);
    sync();
  }

  async function loadCodes() {
    var body = $("[data-admin-codes]");
    if (!body) return;
    var res = await sb.from("codes").select("*").order("created_at", { ascending: false }).limit(200);
    if (res.error) {
      body.innerHTML = '<tr><td colspan="6">' + esc(M.errorText(res.error, "Chưa tải được mã.")) + "</td></tr>";
      return;
    }
    var rows = res.data || [];
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="6" class="table-empty">Chưa tạo mã nào.</td></tr>';
      return;
    }
    var usedIds = rows.map(function (r) { return r.used_by; }).filter(Boolean);
    var nameMap = {};
    if (usedIds.length) {
      var profs = await sb.from("profiles").select("id,email").in("id", usedIds);
      (profs.data || []).forEach(function (p) { nameMap[p.id] = p.email; });
    }
    body.innerHTML = rows.map(function (c) {
      return (
        "<tr>" +
          "<td><code>•••• " + esc(c.last4 || "????") + "</code><span class=\"table-sub\">" + esc(ts(c.created_at)) + "</span></td>" +
          "<td>" + money(c.amount) + "</td>" +
          "<td>" + (c.kind === "event" ? "Sự kiện" : "Một lần") + "</td>" +
          "<td>" + (c.starts_at ? esc(ts(c.starts_at)) : "—") + "<br>" + (c.ends_at ? esc(ts(c.ends_at)) : "—") + "</td>" +
          "<td>" + codeStatus(c) + (c.used_by ? '<span class="table-sub">' + esc(nameMap[c.used_by] || "Người dùng") + "</span>" : "") + "</td>" +
          '<td class="table-actions">' + (c.active ? '<button class="btn btn--ghost btn--sm" type="button" data-code-off="' + esc(c.id) + '">Dừng</button>' : "—") + "</td>" +
        "</tr>"
      );
    }).join("");
  }

  async function submitCodes(event) {
    event.preventDefault();
    var status = $("[data-code-status]");
    var amount = Number($("#ac-amount").value);
    var kind = $("#ac-kind").value;
    var count = kind === "event" ? 1 : Math.max(1, Math.min(100, Number($("#ac-count").value || 1)));
    var start = $("#ac-start").value ? new Date($("#ac-start").value).toISOString() : null;
    var end = $("#ac-end").value ? new Date($("#ac-end").value).toISOString() : null;

    if (!Number.isFinite(amount) || amount < 1000) {
      status.textContent = "Mệnh giá tối thiểu 1.000đ.";
      return;
    }
    if (kind === "event" && (!start || !end)) {
      status.textContent = "Mã sự kiện cần ngày bắt đầu và ngày kết thúc.";
      return;
    }
    if (start && end && new Date(end) <= new Date(start)) {
      status.textContent = "Ngày kết thúc phải sau ngày bắt đầu.";
      return;
    }

    var btn = event.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    status.textContent = "Đang tạo mã…";
    var res = await sb.rpc("admin_create_codes", {
      p_amount: amount,
      p_kind: kind,
      p_count: count,
      p_starts_at: start,
      p_ends_at: end
    });
    btn.disabled = false;
    if (res.error) {
      status.textContent = M.errorText(res.error, "Chưa tạo được mã.");
      return;
    }
    var codes = (res.data || []).map(function (row) { return row.code; });
    status.textContent = "Đã tạo " + codes.length + " mã. Mã chỉ hiện một lần — sao chép ngay.";
    var box = $("[data-code-result]");
    if (box) {
      box.hidden = false;
      box.innerHTML =
        '<div class="code-result__head"><strong>' + codes.length + " mã " + money(amount) + "</strong>" +
          '<button class="btn btn--ghost btn--sm" type="button" data-copy-codes>Sao chép tất cả</button></div>' +
        '<pre class="code-result__list">' + esc(codes.join("\n")) + "</pre>";
      var copy = $("[data-copy-codes]", box);
      if (copy) copy.addEventListener("click", function () {
        navigator.clipboard.writeText(codes.join("\n")).then(function () { M.toast("Đã sao chép mã."); });
      });
    }
    event.target.reset();
    initCodeKind();
    await loadCodes();
  }

  async function disableCode(id) {
    var res = await sb.from("codes").update({ active: false }).eq("id", id);
    if (res.error) { M.toast("Chưa dừng được mã."); return; }
    M.toast("Đã dừng mã.");
    await loadCodes();
  }

  function initCodes() {
    initCodeKind();
    loadCodes();
    $("[data-code-form]").addEventListener("submit", submitCodes);
    document.addEventListener("click", function (e) {
      var off = e.target.closest("[data-code-off]");
      if (off) disableCode(off.dataset.codeOff);
    });
  }

  /* ---------- Người dùng ---------- */

  async function loadUsers() {
    var body = $("[data-admin-users]");
    if (!body) return;
    var res = await sb.from("profiles").select("id,email,full_name,role,balance,created_at").order("created_at", { ascending: false }).limit(500);
    if (res.error) {
      body.innerHTML = '<tr><td colspan="5">' + esc(M.errorText(res.error, "Chưa tải được người dùng.")) + "</td></tr>";
      return;
    }
    var rows = res.data || [];
    function paint(filter) {
      var q = DATA.normalize(filter || "");
      var list = rows.filter(function (u) {
        return !q || DATA.normalize(u.email + " " + (u.full_name || "")).indexOf(q) !== -1;
      });
      body.innerHTML = list.length ? list.map(function (u) {
        return (
          "<tr>" +
            "<td><strong>" + esc(u.full_name || "—") + "</strong><span class=\"table-sub\">" + esc(u.email) + "</span></td>" +
            "<td>" + (u.role === "admin" ? statusPill("Quản trị", "ok") : "Học sinh") + "</td>" +
            "<td>" + money(u.balance) + "</td>" +
            "<td>" + esc(ts(u.created_at)) + "</td>" +
            "<td><code>" + esc(String(u.id).slice(0, 8)) + "</code></td>" +
          "</tr>"
        );
      }).join("") : '<tr><td colspan="5" class="table-empty">Không có người dùng phù hợp.</td></tr>';
    }
    paint("");
    var search = $("[data-user-search]");
    if (search) search.addEventListener("input", function () { paint(search.value); });
  }

  /* ---------- Khởi động ---------- */

  function init() {
    sb = M.sb();
    profile = M.profile();
    if (!sb) {
      var pageOff = $("[data-admin-page]");
      var deniedOff = $("[data-admin-denied]");
      if (pageOff) pageOff.hidden = true;
      if (deniedOff) {
        deniedOff.hidden = false;
        var h = $("h2", deniedOff);
        var p = $("p", deniedOff);
        if (h) h.textContent = "Chưa kết nối Supabase";
        if (p) p.textContent = "Điền URL và anon key trong js/config.js, chạy supabase/schema.sql rồi tải lại trang này.";
      }
      return;
    }
    if (!M.user()) {
      location.replace("dang-nhap.html?next=" + encodeURIComponent("admin.html"));
      return;
    }
    if (!profile || profile.role !== "admin") {
      var denied = $("[data-admin-denied]");
      var page = $("[data-admin-page]");
      if (denied) denied.hidden = false;
      if (page) page.hidden = true;
      return;
    }
    var adminPage = $("[data-admin-page]");
    var adminDenied = $("[data-admin-denied]");
    if (adminPage) adminPage.hidden = false;
    if (adminDenied) adminDenied.hidden = true;
    var nameEl = $("[data-admin-name]");
    if (nameEl) nameEl.textContent = profile.full_name || M.user().email;
    initTabs();
    initProducts();
    initCodes();
    loadUsers();
  }

  window.MUCDO_ADMIN = { init: init };
})();
