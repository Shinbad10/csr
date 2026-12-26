-- ════════════════════════════════════════════════════════════════════════════════════════════
-- KHÔI PHỤC DỮ LIỆU BỊ XOÁ DÂY CHUYỀN KHI XOÁ TÀI KHOẢN NV26 (Nguyễn Phú Việt, Sóc Trăng)
-- Xoá lúc 26/12/2026 14:54 (giờ VN) bởi IT-ST. Lệnh xoá tài khoản cũ xoá cứng:
--   • mọi Đợt khám (BuoiKham) có nguoiTao = 'NV26'
--   • toàn bộ Hồ sơ bệnh nhân trong các đợt đó (kể cả hồ sơ người khác nhập)
--   • nhật ký cuộc gọi của NV26 + nhật ký cuộc gọi của MỌI người trên các hồ sơ đó (FK cascade)
--   • và gỡ NV26 khỏi tuVanVienMa / nguoiPhuTrachMa / nguoiChotCuoiMa của các hồ sơ khác
--
-- Nguồn khôi phục: bản sao lưu FULL lúc 26/12/2026 06:06 (giờ VN) = 2026-12-25 23:06 UTC
--   C:\Windows\TEMP\visi_csr202612252306.bak  (trên máy chủ SQL Server)
-- Thay đổi SAU giờ sao lưu (sáng 26/12) trên 45 hồ sơ sẽ được áp lại bằng script riêng từ AuditLog.
--
-- PHẢI CHẠY BẰNG TÀI KHOẢN sysadmin (tài khoản 'reader' của app không có quyền RESTORE).
-- ════════════════════════════════════════════════════════════════════════════════════════════


-- ── BƯỚC 0 (LÀM NGAY): chép file .bak ra chỗ an toàn — thư mục TEMP có thể bị Windows dọn ──
--   Ví dụ: copy C:\Windows\TEMP\visi_csr2026122*.bak  D:\SaoLuu\


-- ── BƯỚC 1: xem tên logic của file dữ liệu trong bản sao lưu ──────────────────────────────────
RESTORE FILELISTONLY FROM DISK = N'C:\Windows\TEMP\visi_csr202612252306.bak';
-- Ghi lại 2 giá trị cột LogicalName (thường là 'visi_csr' và 'visi_csr_log') để điền vào bước 2.


-- ── BƯỚC 2: khôi phục ra database MỚI tên visi_csr_khoiphuc (KHÔNG đè lên visi_csr) ───────────
-- Sửa <LOGIC_DATA>, <LOGIC_LOG> theo bước 1 và đường dẫn thư mục DATA của máy chủ.
/*
RESTORE DATABASE [visi_csr_khoiphuc]
  FROM DISK = N'C:\Windows\TEMP\visi_csr202612252306.bak'
  WITH MOVE N'<LOGIC_DATA>' TO N'C:\Program Files\Microsoft SQL Server\MSSQL15.MSSQLSERVER\MSSQL\DATA\visi_csr_khoiphuc.mdf',
       MOVE N'<LOGIC_LOG>'  TO N'C:\Program Files\Microsoft SQL Server\MSSQL15.MSSQLSERVER\MSSQL\DATA\visi_csr_khoiphuc_log.ldf',
       RECOVERY, STATS = 10;
*/


-- ── BƯỚC 3: XEM TRƯỚC — chỉ đọc, không đổi gì ──────────────────────────────────────────────────
USE [visi_csr];
SELECT 'TaiKhoan NV26 can khoi phuc' AS muc, COUNT(*) AS so
  FROM visi_csr_khoiphuc.dbo.NguoiDungCSR k WHERE k.maNV = 'NV26' AND NOT EXISTS (SELECT 1 FROM dbo.NguoiDungCSR c WHERE c.maNV = k.maNV)
UNION ALL
SELECT 'Dot kham', COUNT(*)
  FROM visi_csr_khoiphuc.dbo.BuoiKham k WHERE k.nguoiTao = 'NV26' AND NOT EXISTS (SELECT 1 FROM dbo.BuoiKham c WHERE c.id = k.id)
UNION ALL
SELECT 'Ho so', COUNT(*)
  FROM visi_csr_khoiphuc.dbo.HoSoBenhNhan k
  WHERE k.buoiKhamId IN (SELECT id FROM visi_csr_khoiphuc.dbo.BuoiKham WHERE nguoiTao = 'NV26')
    AND NOT EXISTS (SELECT 1 FROM dbo.HoSoBenhNhan c WHERE c.id = k.id)
UNION ALL
SELECT 'Ho so TRUNG maBN (se bo qua)', COUNT(*)
  FROM visi_csr_khoiphuc.dbo.HoSoBenhNhan k
  WHERE k.buoiKhamId IN (SELECT id FROM visi_csr_khoiphuc.dbo.BuoiKham WHERE nguoiTao = 'NV26')
    AND NOT EXISTS (SELECT 1 FROM dbo.HoSoBenhNhan c WHERE c.id = k.id)
    AND EXISTS (SELECT 1 FROM dbo.HoSoBenhNhan c WHERE c.maBN = k.maBN)
UNION ALL
SELECT 'Nhat ky cuoc goi', COUNT(*)
  FROM visi_csr_khoiphuc.dbo.NhatKyTheoDoi k
  WHERE NOT EXISTS (SELECT 1 FROM dbo.NhatKyTheoDoi c WHERE c.id = k.id)
    AND (k.nguoiGoiMa = 'NV26'
         OR k.hoSoId IN (SELECT id FROM visi_csr_khoiphuc.dbo.HoSoBenhNhan WHERE buoiKhamId IN (SELECT id FROM visi_csr_khoiphuc.dbo.BuoiKham WHERE nguoiTao = 'NV26')));


-- ── BƯỚC 4: KHÔI PHỤC (một giao dịch — lỗi giữa chừng thì không đổi gì) ───────────────────────
-- Cột lấy theo phần GIAO của hai database (an toàn nếu bản hiện tại có thêm cột mới).
SET XACT_ABORT ON;
BEGIN TRAN;

DECLARE @cot NVARCHAR(MAX), @sql NVARCHAR(MAX);

-- 4.1 Tài khoản NV26 (giữ nguyên trạng thái như trước khi xoá)
SELECT @cot = STRING_AGG(QUOTENAME(c.name), ',') FROM sys.columns c
  WHERE c.object_id = OBJECT_ID('dbo.NguoiDungCSR')
    AND EXISTS (SELECT 1 FROM visi_csr_khoiphuc.sys.columns k WHERE k.object_id = OBJECT_ID('visi_csr_khoiphuc.dbo.NguoiDungCSR') AND k.name = c.name);
SET @sql = N'INSERT INTO dbo.NguoiDungCSR (' + @cot + N') SELECT ' + @cot + N' FROM visi_csr_khoiphuc.dbo.NguoiDungCSR k
  WHERE k.maNV = ''NV26'' AND NOT EXISTS (SELECT 1 FROM dbo.NguoiDungCSR c WHERE c.maNV = k.maNV);';
EXEC sp_executesql @sql;

-- 4.2 Đợt khám do NV26 tạo
SELECT @cot = STRING_AGG(QUOTENAME(c.name), ',') FROM sys.columns c
  WHERE c.object_id = OBJECT_ID('dbo.BuoiKham')
    AND EXISTS (SELECT 1 FROM visi_csr_khoiphuc.sys.columns k WHERE k.object_id = OBJECT_ID('visi_csr_khoiphuc.dbo.BuoiKham') AND k.name = c.name);
SET @sql = N'INSERT INTO dbo.BuoiKham (' + @cot + N') SELECT ' + @cot + N' FROM visi_csr_khoiphuc.dbo.BuoiKham k
  WHERE k.nguoiTao = ''NV26'' AND NOT EXISTS (SELECT 1 FROM dbo.BuoiKham c WHERE c.id = k.id);';
EXEC sp_executesql @sql;

-- 4.3 Hồ sơ bệnh nhân trong các đợt đó (bỏ qua hồ sơ trùng maBN đã được nhập lại)
SELECT @cot = STRING_AGG(QUOTENAME(c.name), ',') FROM sys.columns c
  WHERE c.object_id = OBJECT_ID('dbo.HoSoBenhNhan')
    AND EXISTS (SELECT 1 FROM visi_csr_khoiphuc.sys.columns k WHERE k.object_id = OBJECT_ID('visi_csr_khoiphuc.dbo.HoSoBenhNhan') AND k.name = c.name);
SET @sql = N'INSERT INTO dbo.HoSoBenhNhan (' + @cot + N') SELECT ' + @cot + N' FROM visi_csr_khoiphuc.dbo.HoSoBenhNhan k
  WHERE k.buoiKhamId IN (SELECT id FROM visi_csr_khoiphuc.dbo.BuoiKham WHERE nguoiTao = ''NV26'')
    AND NOT EXISTS (SELECT 1 FROM dbo.HoSoBenhNhan c WHERE c.id = k.id)
    AND NOT EXISTS (SELECT 1 FROM dbo.HoSoBenhNhan c WHERE c.maBN = k.maBN);';
EXEC sp_executesql @sql;

-- 4.4 Nhật ký cuộc gọi: của NV26, và của mọi người trên các hồ sơ vừa khôi phục
SELECT @cot = STRING_AGG(QUOTENAME(c.name), ',') FROM sys.columns c
  WHERE c.object_id = OBJECT_ID('dbo.NhatKyTheoDoi')
    AND EXISTS (SELECT 1 FROM visi_csr_khoiphuc.sys.columns k WHERE k.object_id = OBJECT_ID('visi_csr_khoiphuc.dbo.NhatKyTheoDoi') AND k.name = c.name);
SET @sql = N'INSERT INTO dbo.NhatKyTheoDoi (' + @cot + N') SELECT ' + @cot + N' FROM visi_csr_khoiphuc.dbo.NhatKyTheoDoi k
  WHERE NOT EXISTS (SELECT 1 FROM dbo.NhatKyTheoDoi c WHERE c.id = k.id)
    AND EXISTS (SELECT 1 FROM dbo.HoSoBenhNhan h WHERE h.id = k.hoSoId)
    AND EXISTS (SELECT 1 FROM dbo.NguoiDungCSR u WHERE u.maNV = k.nguoiGoiMa)
    AND (k.nguoiGoiMa = ''NV26''
         OR k.hoSoId IN (SELECT id FROM visi_csr_khoiphuc.dbo.HoSoBenhNhan WHERE buoiKhamId IN (SELECT id FROM visi_csr_khoiphuc.dbo.BuoiKham WHERE nguoiTao = ''NV26'')));';
EXEC sp_executesql @sql;

-- 4.5 Gắn lại NV26 vào các hồ sơ CÒN TỒN TẠI mà lệnh xoá đã gỡ (chỉ khi hiện đang trống)
UPDATE c SET c.tuVanVienMa = 'NV26'
  FROM dbo.HoSoBenhNhan c JOIN visi_csr_khoiphuc.dbo.HoSoBenhNhan k ON k.id = c.id
  WHERE k.tuVanVienMa = 'NV26' AND c.tuVanVienMa IS NULL;
UPDATE c SET c.nguoiPhuTrachMa = 'NV26'
  FROM dbo.HoSoBenhNhan c JOIN visi_csr_khoiphuc.dbo.HoSoBenhNhan k ON k.id = c.id
  WHERE k.nguoiPhuTrachMa = 'NV26' AND c.nguoiPhuTrachMa IS NULL;
UPDATE c SET c.nguoiChotCuoiMa = 'NV26'
  FROM dbo.HoSoBenhNhan c JOIN visi_csr_khoiphuc.dbo.HoSoBenhNhan k ON k.id = c.id
  WHERE k.nguoiChotCuoiMa = 'NV26' AND c.nguoiChotCuoiMa IS NULL;

-- 4.6 Ghi vết
INSERT INTO dbo.AuditLog (bang, banGhiId, hanhDong, nguoiDung, thoiDiem, thayDoi)
VALUES ('NguoiDungCSR', 'NV26', 'khoi_phuc', 'admin', SYSUTCDATETIME(),
        N'{"lyDo":"Khôi phục dữ liệu bị xoá dây chuyền khi xoá tài khoản 26/12/2026","nguon":"visi_csr202612252306.bak"}');

-- Kiểm tra lại số liệu rồi mới COMMIT; sai thì ROLLBACK.
SELECT (SELECT COUNT(*) FROM dbo.BuoiKham WHERE nguoiTao = 'NV26') AS dotNV26,
       (SELECT COUNT(*) FROM dbo.HoSoBenhNhan WHERE buoiKhamId IN (SELECT id FROM dbo.BuoiKham WHERE nguoiTao = 'NV26')) AS hoSoTrongDot;
-- COMMIT;
-- ROLLBACK;


-- ── BƯỚC 5: sau khi COMMIT và kiểm tra trên app ─────────────────────────────────────────────────
-- Báo lại để áp lại các thay đổi sáng 26/12 (sau giờ sao lưu) từ AuditLog cho 45 hồ sơ.
-- Giữ visi_csr_khoiphuc vài ngày rồi mới xoá: DROP DATABASE [visi_csr_khoiphuc];
