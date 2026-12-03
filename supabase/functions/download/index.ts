// =========================================================
// Mực Đỏ — Edge Function tạo link tải PDF có hạn.
// Deploy: supabase functions deploy download
//
// Hàm kiểm tra:
//   1. Người gọi đã đăng nhập.
//   2. Người đó đã mua đề, hoặc là admin.
//   3. File nằm trong bucket riêng tư "exams".
// Sau đó mới ký URL 60 giây. Link không xuất hiện trong mã nguồn.
// =========================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" }
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "SERVER_NOT_CONFIGURED" }, 500);

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader) return json({ error: "AUTH_REQUIRED" }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false }
  });
  const { data: auth, error: authError } = await userClient.auth.getUser();
  if (authError || !auth.user) return json({ error: "AUTH_REQUIRED" }, 401);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "INVALID_BODY" }, 400);
  }
  const productId = String(body.product_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return json({ error: "INVALID_PRODUCT" }, 400);

  const admin = createClient(url, service, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data: product } = await admin
    .from("products")
    .select("id,title,published")
    .eq("id", productId)
    .maybeSingle();
  if (!product) return json({ error: "PRODUCT_NOT_FOUND" }, 404);

  const { data: file } = await admin
    .from("product_files")
    .select("pdf_path")
    .eq("product_id", productId)
    .maybeSingle();
  if (!file || !file.pdf_path) return json({ error: "FILE_MISSING" }, 404);

  const { data: profile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", auth.user.id)
    .maybeSingle();
  const isAdmin = profile?.role === "admin";

  const { data: purchase } = await admin
    .from("purchases")
    .select("id")
    .eq("user_id", auth.user.id)
    .eq("product_id", productId)
    .maybeSingle();

  if (!purchase && !isAdmin) return json({ error: "PURCHASE_REQUIRED" }, 403);
  if (!product.published && !purchase && !isAdmin) return json({ error: "PRODUCT_UNAVAILABLE" }, 404);

  const safeTitle = String(product.title || "de-thi")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .slice(0, 80);

  const { data: signed, error: signError } = await admin.storage
    .from("exams")
    .createSignedUrl(file.pdf_path, 60, { download: `${safeTitle}.pdf` });

  if (signError || !signed?.signedUrl) {
    console.error("sign error", signError);
    return json({ error: "SIGN_FAILED" }, 500);
  }

  return json({
    url: signed.signedUrl,
    expires_in: 60,
    title: product.title
  });
});
