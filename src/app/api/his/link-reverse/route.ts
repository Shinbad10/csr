import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions, canAccessCoSo } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { triggerSync } from "@/lib/syncWorker";
import sql from "mssql";
import { appendHisNote, getHisConfig, fetchHisRevenue, fetchHisCccd, cccdDeDien, foldId, clearPhacoCache, hisNgayLuu, ngayKhamVN } from "@/lib/his";
import { broadcastEvent } from "@/lib/events";
import { ghiXacNhanMo } from "@/lib/csr";

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await request.json();
    const items = body.items || [body]; // hỗ trợ cả liên kết đơn hoặc danh sách nhiều BN
    const prisma = getPrisma();

    let updatedCount = 0;
    const coSoDaDoi = new Set<string>(); // cơ sở có hồ sơ vừa đổi → chỉ phát realtime tới các cơ sở này
    for (const item of items) {
      if (!item.hoSoId || !item.maHIS) continue;

      const hoSo = await prisma.hoSoBenhNhan.findUnique({ where: { id: item.hoSoId } });
      if (!hoSo || !canAccessCoSo(session, hoSo.coSoId)) continue; // bỏ qua hồ sơ không tồn tại / thuộc cơ sở khác

      const updateData: any = {
        maBNHIS: item.maHIS,
        daDon: true,
        trangThaiDieuTri: "Đã mổ",
        trangThai: "DaMoHauPhau",
        followUpStatus: "Đã chốt",
      };

      const isMat2 = Boolean(
        item.isMat2 ||
        (hoSo.daDon && hoSo.ngayMoThucTe && item.ngayMo && new Date(item.ngayMo).getTime() > new Date(hoSo.ngayMoThucTe).getTime() + 86400000)
      );

      if (item.ngayMo) {
        if (!hoSo.ngayMoThucTe) {
          updateData.ngayMoThucTe = hisNgayLuu(item.ngayMo);
        } else if (!isMat2) {
          updateData.ngayMoThucTe = hisNgayLuu(item.ngayMo);
        }
      } else if (!hoSo.ngayMoThucTe) {
        updateData.ngayMoThucTe = hisNgayLuu(`${ngayKhamVN(new Date())}T00:00:00Z`); // hôm nay theo giờ VN
      }

      /* Người dùng đã xác nhận đúng người → hồ sơ CSR thiếu CCCD thì lấy CCCD từ HIS (đọc trên HIS theo mã BN). Chỉ điền CCCD 12 số, không ghi đè. */
      const thieuCccd = !foldId(hoSo.cccd);
      const cccdTuClient = thieuCccd ? cccdDeDien(item.cccdHIS) : null;
      if (cccdTuClient) updateData.cccd = cccdTuClient;
      const canDoanhThu = !(item.soTienThucThu != null && Number(item.soTienThucThu) > 0);
      if (!canDoanhThu) updateData.soTienThucThu = Number(item.soTienThucThu);

      if (canDoanhThu || (thieuCccd && !cccdTuClient)) {
        try {
          const config = await getHisConfig(hoSo.coSoId);
          const pool = await new sql.ConnectionPool({
            user: config.user,
            password: config.pass,
            server: config.host,
            port: config.port,
            database: config.dbName,
            options: { encrypt: true, trustServerCertificate: true },
            connectionTimeout: 5000,
            requestTimeout: 10000,
          }).connect();
          try {
            const [rev, cccdHis] = await Promise.all([
              canDoanhThu ? fetchHisRevenue(pool, item.maHIS) : Promise.resolve(null),
              thieuCccd && !cccdTuClient ? fetchHisCccd(pool, item.maHIS) : Promise.resolve(null),
            ]);
            if (rev != null && rev > 0) updateData.soTienThucThu = rev;
            if (cccdHis) updateData.cccd = cccdHis;
          } finally {
            await pool.close();
          }
        } catch (err) {
          console.error("Error reading HIS in link-reverse:", err);
        }
      }

      if (isMat2) {
        const matInfo = item.matMo ? ` - ${item.matMo}` : "";
        const svcInfo = item.tenDichVu ? ` (${item.tenDichVu})` : "";
        const dateStr = item.ngayMo ? new Date(item.ngayMo).toLocaleDateString("vi-VN") : "";
        const mat2Note = `[Mắt 2]: Mổ ngày ${dateStr}${svcInfo}${matInfo}`;
        updateData.ghiChuMat2 = appendHisNote(hoSo.ghiChuMat2, mat2Note);
      } else if (item.confirmed || item.xacNhanKhop) {
        const userStr = session?.user?.name || "Người dùng";
        const dateStr = item.ngayMo ? new Date(item.ngayMo).toLocaleDateString("vi-VN") : "";
        const confirmNote = `[✓ Đã xác nhận khớp HIS]: ${userStr} xác nhận thủ công ca mổ ${dateStr ? `ngày ${dateStr}` : ""} (Mã HIS: ${item.maHIS}${item.isKhuyetCccd ? " - Khuyết CCCD" : ""})`;
        updateData.ghiChuMat2 = appendHisNote(hoSo.ghiChuMat2, confirmNote);
      } else if (item.matchType === "exact") {
        const exactNote = `[✓ Khớp CCCD]: Liên kết mã HIS ${item.maHIS}`;
        updateData.ghiChuMat2 = appendHisNote(hoSo.ghiChuMat2, exactNote);
      } else if (item.chiTiet) {
        updateData.ghiChuMat2 = appendHisNote(hoSo.ghiChuMat2, item.chiTiet);
      }

      // Người dùng bấm Đánh dấu / Xác nhận / Đồng bộ → ghi tên người xác nhận (ngoài khối [HIS] nên không bị
      // lần đối chiếu sau xoá). Mắt 2 tự lưu khi quét thì không tính là xác nhận tay.
      if (!isMat2) {
        updateData.ghiChuMat2 = ghiXacNhanMo(updateData.ghiChuMat2 ?? hoSo.ghiChuMat2, session.user.name || session.user.id, "Đối chiếu HIS");
      }

      await prisma.hoSoBenhNhan.update({
        where: { id: item.hoSoId },
        data: updateData,
      });

      /* KHÔNG xoá nhật ký cuộc gọi ở đây. Lệnh cũ deleteMany({ noiDung: { startsWith: "[⚡ Đối chiếu HIS]" } })
         trên SQL Server thành LIKE '[⚡ Đối chiếu HIS]%' — ngoặc vuông là "1 ký tự bất kỳ trong nhóm" nên đã xoá
         nhầm mọi cuộc gọi mở đầu bằng Đ/H/I/S/… (vd. "Đã gọi - Đồng ý mổ") sau mỗi lần đối chiếu.
         Rác hệ thống cần dọn đã hết (0 dòng) và không còn được tạo ra. */

      try {
        await prisma.syncQueue.create({ data: { hoSoId: item.hoSoId } });
      } catch {}

      updatedCount++;
      coSoDaDoi.add(hoSo.coSoId);
    }

    // Vừa liên kết mã HIS (có thể là Mắt 2) → tính lại số liệu Mắt 2 ở lần tải sau
    clearPhacoCache();
    triggerSync();

    for (const coSoId of coSoDaDoi) {
      broadcastEvent({ type: "hoso_change", action: "update", coSoId });
      broadcastEvent({ type: "buoikham_change", action: "update", coSoId });
    }

    return NextResponse.json({
      success: true,
      count: updatedCount,
    });
  } catch (e) {
    console.error("Link Reverse HIS Error:", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi server" }, { status: 500 });
  }
}
