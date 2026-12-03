/* =========================================================
   Dữ liệu tĩnh: môn học và khối lớp.
   Sản phẩm (đề thi) nằm trong Supabase, không hard-code.
   ========================================================= */
window.TRAMDE = (function () {
  "use strict";

  var SUBJECTS = [
    { slug: "ngu-van", name: "Ngữ văn", short: "Văn" },
    { slug: "toan", name: "Toán", short: "Toán" },
    { slug: "tieng-anh", name: "Tiếng Anh", short: "Anh" },
    { slug: "khtn", name: "Khoa học tự nhiên", short: "KHTN" },
    { slug: "lich-su", name: "Lịch sử", short: "Sử" },
    { slug: "dia-li", name: "Địa lí", short: "Địa" },
    { slug: "gdcd", name: "GDCD", short: "GDCD" },
    { slug: "gddp", name: "Giáo dục địa phương", short: "GDĐP" },
    { slug: "tin-hoc", name: "Tin học", short: "Tin" },
    { slug: "cong-nghe", name: "Công nghệ", short: "CN" }
  ];

  var GRADES = [6, 7, 8, 9, 10, 11, 12];

  var bySlug = {};
  SUBJECTS.forEach(function (s) {
    bySlug[s.slug] = s;
  });

  function subject(slug) {
    return bySlug[slug] || { slug: slug, name: slug, short: slug };
  }

  function normalize(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/\s+/g, " ")
      .trim();
  }

  return {
    SUBJECTS: SUBJECTS,
    GRADES: GRADES,
    subject: subject,
    normalize: normalize
  };
})();
