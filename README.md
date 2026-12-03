# Mực Đỏ — web bán đề thi

Site bán bộ đề thi lớp 6–12 cho 10 môn. Frontend tĩnh chạy trên GitHub Pages, dữ liệu và đăng nhập nằm trong Supabase. Không có máy chủ riêng, không dùng ví điện tử: người dùng nạp số dư bằng mã do quản trị viên cấp, rồi mua đề bằng số dư.

- Kho đề bắt đầu **trống**. Không còn đề mẫu, không có nội dung đề giả trong mã nguồn.
- Quản trị viên tự đăng ký tài khoản trên web, sau đó được cấp quyền bằng một câu SQL.
- File PDF nằm trong bucket riêng tư. Mỗi lần tải, Edge Function kiểm tra quyền mua rồi ký link sống 60 giây.
- Mã nạp chỉ lưu hash SHA-256. Mã gốc chỉ hiện một lần ngay sau khi admin tạo.
- Hỗ trợ 2FA TOTP, đổi email, đổi mật khẩu, giao diện sáng/tối và tải lại đề đã mua.

## Kiến trúc

```
Trình duyệt (GitHub Pages)
   │  anon key + JWT người dùng
   ├─ Supabase Auth        đăng ký, đăng nhập, đổi email/mật khẩu, 2FA TOTP
   ├─ Postgres + RLS       profiles, products, purchases, codes, số dư
   ├─ RPC security definer mua đề, nhập mã, admin tạo mã
   ├─ Storage private      bucket "exams" chứa PDF
   └─ Edge Function        "download" kiểm tra quyền rồi trả signed URL 60 giây
```

`service_role` chỉ nằm trong Edge Function. Không bao giờ đặt khoá này trong `js/config.js` hay GitHub.

## Cấu trúc thư mục

```
web-ban-de-thi/
├─ index.html                 trang chủ
├─ shop.html                  kho đề, lọc 10 môn / lớp 6–12
├─ de-thi.html?id=...         chi tiết đề, mua, tải PDF
├─ gio-hang.html              giỏ hàng (mỗi đề một lần)
├─ thanh-toan.html            thanh toán bằng số dư
├─ nap-tien.html              nhập mã nạp
├─ tai-khoan.html             đã mua, tải lại, cài đặt, 2FA
├─ admin.html                 quản trị đề, mã nạp, người dùng
├─ dang-nhap.html             đăng nhập + bước 2FA
├─ dang-ky.html               đăng ký
├─ chinh-sach.html            chính sách, điều khoản
├─ css/style.css              toàn bộ giao diện, responsive, theme tối
├─ js/config.js               URL + anon key Supabase (cần điền)
├─ js/data.js                 10 môn, khối 6–12
├─ js/app.js                  auth, giỏ hàng, mua, nạp, tài khoản, 2FA
├─ js/admin.js                bảng quản trị
├─ images/                    ảnh local
└─ supabase/
   ├─ schema.sql              bảng, RPC, RLS, bucket
   └─ functions/download/index.ts
```

## 1. Tạo project Supabase

1. Vào [supabase.com](https://supabase.com), tạo project mới. Lưu mật khẩu database.
2. Chờ project khởi tạo xong.
3. Vào **Project Settings → API**, ghi lại:
   - **Project URL**, dạng `https://xxxxxxxx.supabase.co`
   - **anon public key**

## 2. Chạy schema

1. Mở **SQL Editor** trong Supabase.
2. Mở file `supabase/schema.sql`, copy toàn bộ nội dung, dán vào SQL Editor.
3. Bấm **Run**. File tạo:
   - `profiles`, `products`, `product_files`, `purchases`, `wallet_transactions`, `codes`, `code_redemptions`
   - view công khai `public_products`, view quản trị `admin_products`
   - trigger tạo hồ sơ khi đăng ký, trigger đồng bộ email
   - RPC `purchase_products`, `redeem_code`, `admin_create_codes`
   - RLS cho tất cả bảng và bucket `exams` (private)

Nếu chạy lại file, các bảng đã có dữ liệu vẫn giữ nguyên; các policy/function được tạo lại.

## 3. Điền cấu hình frontend

Mở `js/config.js`:

```js
window.MUCDO_CONFIG = {
  SUPABASE_URL: "https://xxxxxxxx.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOi...",
  SITE_NAME: "Mực Đỏ",
  SUPPORT_EMAIL: "hotro@tenmien.com"
};
```

Anon key được phép công khai. Nó chỉ cho phép những gì RLS và RPC cho phép.

## 4. Cấu hình Auth

Trong Supabase, vào **Authentication**:

1. **Providers → Email**: bật Email. Bật **Confirm email** để người dùng phải xác nhận email.
2. **URL Configuration**:
   - **Site URL**: `https://<tên-github>.github.io/<tên-repo>/`
   - **Redirect URLs**: thêm
     - `https://<tên-github>.github.io/<tên-repo>/dang-nhap.html`
     - `https://<tên-github>.github.io/<tên-repo>/**`
   - Nếu chạy local: thêm `http://localhost:5173/**`.
3. **Auth settings**: đặt **Minimum password length** = 8.
4. **Multi-Factor Authentication**: bật **TOTP**. Site dùng `auth.mfa.enroll/challenge/verify`; không cần cấu hình thêm.
5. Nếu muốn giới hạn đăng ký, bật **Disable signup** sau khi đã tạo đủ tài khoản. Khi tắt đăng ký, người mới không tự tạo được tài khoản.

Supabase gửi email xác nhận bằng dịch vụ mặc định, có giới hạn số email mỗi giờ. Với lượng người dùng thật, cấu hình SMTP riêng trong **Authentication → SMTP Settings**.

## 5. Tạo tài khoản admin

1. Mở site, vào `dang-ky.html`, đăng ký bằng email thật.
2. Mở email xác nhận, bấm link.
3. Đăng nhập thử để chắc tài khoản hoạt động.
4. Trong **SQL Editor**, chạy:

```sql
update public.profiles
set role = 'admin'
where email = 'email-cua-ban@example.com';
```

5. Tải lại site. Mục **Quản trị** sẽ hiện trong menu tài khoản.

Muốn bỏ quyền:

```sql
update public.profiles set role = 'user' where email = 'email-cua-ban@example.com';
```

Không cấp quyền admin bằng cách sửa localStorage hay HTML. Trang `admin.html` chỉ ẩn/hiện giao diện; RLS trong database mới là lớp bảo vệ thật.

## 6. Deploy Edge Function `download`

Cài Supabase CLI (một lần):

```powershell
npm install -g supabase
supabase login
```

Trong thư mục gốc repo (thư mục chứa `supabase/`):

```powershell
supabase link --project-ref <project-ref>
supabase functions deploy download
```

`<project-ref>` là phần đứng trước `.supabase.co` trong Project URL.

Edge Function tự nhận các biến môi trường `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` do Supabase cấp. Không cần tạo secret thủ công. Không đặt các khoá này trong mã nguồn.

Nếu không dùng CLI, có thể tạo function tên `download` trong **Edge Functions** trên dashboard rồi dán nội dung `supabase/functions/download/index.ts` và deploy.

Hàm sẽ:

1. Kiểm tra người gọi đã đăng nhập.
2. Kiểm tra người đó đã mua đề hoặc là admin.
3. Đọc `product_files.pdf_path`.
4. Ký URL bucket `exams` sống 60 giây kèm tên file tải xuống.

## 7. Đưa lên GitHub Pages

### Cách A — repo riêng cho site

Đưa nội dung thư mục `web-ban-de-thi/` lên nhánh `main` của repo, sao cho `index.html` nằm ở gốc repo. Sau đó:

1. **Settings → Pages**.
2. **Source**: Deploy from a branch.
3. **Branch**: `main`, thư mục `/ (root)`.
4. Lưu và chờ GitHub Pages build.

### Cách B — giữ nguyên thư mục con

Đưa cả repo lên GitHub, vào **Settings → Pages**, chọn nhánh `main` và thư mục `/web-ban-de-thi`. Địa chỉ sẽ là `https://<tên-github>.github.io/<tên-repo>/`.

Sau khi có địa chỉ thật, quay lại bước 4 và cập nhật **Site URL / Redirect URLs** cho đúng. Nếu đổi tên repo hoặc dùng custom domain, cập nhật lại.

Thêm file `.nojekyll` ở gốc thư mục site nếu muốn GitHub Pages bỏ qua Jekyll. Không cần thiết với cấu trúc hiện tại nhưng an toàn.

## 8. Kiểm tra sau khi deploy

- [ ] Trang chủ hiện “Kho đề đang được cập nhật”, không còn đề mẫu.
- [ ] Đăng ký nhận email xác nhận, xác nhận xong đăng nhập được.
- [ ] Tài khoản admin thấy menu **Quản trị**.
- [ ] Admin thêm một đề, upload PDF, thấy đề trong kho.
- [ ] Admin tạo một mã một lần 20.000đ, sao chép mã.
- [ ] Tài khoản học sinh nhập mã, số dư tăng đúng 20.000đ.
- [ ] Nhập lại mã đó: báo đã dùng.
- [ ] Học sinh mua đề, số dư trừ đúng giá, bấm tải được PDF.
- [ ] Mở **Đã mua**, tải lại PDF không cần mua lại.
- [ ] Bật 2FA, đăng xuất, đăng nhập lại thấy bước nhập mã 6 số.
- [ ] Đổi giao diện sáng/tối, tải lại trang vẫn giữ lựa chọn.
- [ ] Người không phải admin mở `admin.html` thấy thông báo không có quyền.

## Cách dùng quản trị

### Thêm đề

Vào **Quản trị → Đề thi**. Điền tên, môn, lớp, giá, số trang, số câu, mô tả, chọn file PDF. Bấm **Đăng bộ đề**.

- File PDF bắt buộc với đề mới.
- Sửa đề có thể để trống file nếu giữ PDF cũ.
- **Ẩn** ngừng bán nhưng người đã mua vẫn tải lại được.
- **Xoá** chỉ thành công khi chưa có người mua. Nếu đã có người mua, dùng **Ẩn**.

Dung lượng PDF tối đa phụ thuộc gói Supabase và cấu hình **Storage → Settings → Upload file size limit**. Mặc định thường là 50MB.

### Tạo mã nạp

Vào **Quản trị → Mã nạp**:

- **Một lần**: mỗi mã dùng được cho đúng một tài khoản, dùng xong tự huỷ. Có thể tạo 1–100 mã cùng lúc.
- **Sự kiện**: một mã dùng chung cho nhiều tài khoản, mỗi tài khoản nhập một lần, bắt buộc có ngày bắt đầu và kết thúc.
- Mã hiện đúng **một lần** sau khi tạo. Sao chép ngay; database chỉ giữ hash và 4 ký tự cuối.
- Nút **Dừng** tắt mã ngay, kể cả mã sự kiện đang trong thời gian chạy.

Mã nhập không phân biệt hoa/thường, có thể có hoặc không có dấu gạch ngang.

### Người dùng

Tab **Người dùng** liệt kê email, tên, quyền, số dư và ngày tạo. Trang này chỉ đọc. Muốn cấp quyền admin, dùng SQL như bước 5; muốn cộng/trừ số dư thủ công, dùng SQL có kiểm soát:

```sql
-- cộng 20.000đ và ghi log
with updated as (
  update public.profiles
  set balance = balance + 20000
  where email = 'hoc-sinh@example.com'
  returning id
)
insert into public.wallet_transactions (user_id, kind, amount, note)
select id, 'topup', 20000, 'Admin cộng thủ công' from updated;
```

## Bảo mật và giới hạn

- **RLS** bật trên mọi bảng. Người dùng chỉ đọc hồ sơ, đơn mua và giao dịch của mình.
- Chỉ admin được ghi `products`, `product_files`, đọc `codes`, tạo mã.
- Người dùng **không** có quyền `update` cột `role` hay `balance`. Chỉ cột `full_name` được cấp quyền update.
- Mua đề và nhập mã là RPC `security definer`, khoá row (`for update`) và chạy trong một transaction. Client không tự trừ/cộng số dư.
- Mã nạp lưu hash SHA-256; không có bảng nào chứa mã gốc.
- Bucket `exams` là private. Không có policy `select` cho người dùng thường.
- Edge Function kiểm tra `purchases` bằng `service_role` rồi mới ký URL 60 giây.
- **Giới hạn của web**: khi bạn bấm tải, trình duyệt vẫn hiện signed URL trong tab Network. Không có cách nào vừa tải file vừa giấu hoàn toàn URL khỏi chính người đang tải. Link ngắn hạn chỉ giảm thiệt hại nếu URL bị lộ.
- Không đưa `service_role` vào frontend, không commit file `.env` chứa khoá đó.
- Nên bật **Leaked Password Protection** trong Auth settings nếu gói Supabase hỗ trợ.
- Supabase free plan có thể tạm dừng project khi ít truy cập. Với site chạy thật, cân nhắc gói trả phí và sao lưu database định kỳ.

## Chạy thử local

```powershell
# trong thư mục web-ban-de-thi
npx serve .
# hoặc
python -m http.server 5173
```

Mở `http://localhost:5173`. Nhớ thêm `http://localhost:5173/**` vào Redirect URLs của Supabase.

Khi chưa điền `js/config.js`, site vẫn mở được nhưng hiện băng cảnh báo và các trang cần tài khoản sẽ chuyển về đăng nhập. Đây là trạng thái mong đợi, không phải lỗi.

## Xử lý sự cố

| Hiện tượng | Kiểm tra |
| --- | --- |
| Đăng ký xong không có email | Supabase → Auth → Email; xem SMTP và thư rác. Free plan giới hạn email/giờ. |
| Đăng nhập báo email chưa xác nhận | Mở email xác nhận, hoặc tạm tắt Confirm email khi thử nghiệm. |
| Bấm tải báo `PURCHASE_REQUIRED` | Tài khoản chưa mua đề, hoặc `purchases` chưa có row. Kiểm tra RPC mua. |
| Bấm tải báo `FILE_MISSING` | `product_files` chưa có `pdf_path`, hoặc file đã bị xoá khỏi bucket `exams`. |
| Không upload được PDF | Kiểm tra dung lượng file và giới hạn Storage; kiểm tra policy `exams_admin_insert`. |
| Admin không thấy menu Quản trị | Chưa chạy SQL promote, hoặc đang đăng nhập tài khoản khác. |
| Trang admin trắng | Chưa điền `js/config.js` hoặc chưa chạy `schema.sql`. |
| Mã báo `INVALID_CODE` dù nhập đúng | Kiểm tra đã tạo mã ở đúng project chưa; thử dán mã không có khoảng trắng. |
| Link tải hết hạn trước khi tải xong | Signed URL sống 60 giây. Bấm tải lại để tạo link mới. |
| GitHub Pages 404 khi tải lại | Site là nhiều trang HTML tĩnh, không dùng router SPA. Kiểm tra đúng đường dẫn `.html`. |

## Ghi chú thiết kế

- Font: Fraunces (tiêu đề) và Be Vietnam Pro (nội dung), tải từ Google Fonts.
- Màu: giấy ấm `#f7f2e7`, mực `#1b1813`, đỏ `#b03226`; theme tối đổi sang nền than và đỏ sáng hơn.
- Ảnh local trong `images/`, không phụ thuộc ảnh ngoài.
- Không có đánh giá, số sao, số lượng khách hàng hay giảm giá giả.
- Đã kiểm tra giao diện 390 / 768 / 1024 / 1440 px, có xử lý `prefers-reduced-motion`.
