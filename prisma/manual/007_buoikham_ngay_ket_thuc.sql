-- Ngày kết thúc của đợt khám: một điểm khám có thể khám nhiều ngày liên tiếp (additive, không mất dữ liệu).
-- NULL = đợt một ngày (= ngayKham) — mọi đợt cũ giữ nguyên hành vi. Đợt mới mặc định ngayKetThuc = ngayKham.
-- Chạy TRƯỚC khi deploy bản có cột này: Prisma đọc mọi cột của BuoiKham nên thiếu cột là các trang báo lỗi "Invalid column name".
-- Chạy lại nhiều lần vẫn an toàn.
IF COL_LENGTH('dbo.BuoiKham', 'ngayKetThuc') IS NULL
  ALTER TABLE [dbo].[BuoiKham] ADD [ngayKetThuc] DATETIME2 NULL;
