import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import sql from "mssql";
import { authOptions, canAccessCoSo } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { getHisConfigOrNull, fetchHisLichSuMo, fetchHisBenhNhan, ngayKhamVN } from "@/lib/his";

/**
 * Lịch sử mổ của bệnh nhân đọc trực tiếp từ sổ phòng mổ HIS (chỉ đọc, không ghi vào CSR).
 * Trả về mọi lần mổ, đánh dấu trước / sau ngày khám tầm soát để thấy mắt 1, mắt 2.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;

  const hoSo = await getPrisma().hoSoBenhNhan.findUnique({
    where: { id },
    select: { coSoId: true, maBNHIS: true, buoiKham: { select: { ngayKham: true } } },
  });
  if (!hoSo) return NextResponse.json({ error: "Không tìm thấy hồ sơ" }, { status: 404 });
  if (!canAccessCoSo(session, hoSo.coSoId))
    return NextResponse.json({ error: "Hồ sơ thuộc cơ sở khác — bạn không có quyền truy cập" }, { status: 403 });

  const ngayKham = ngayKhamVN(hoSo.buoiKham?.ngayKham);
  if (!hoSo.maBNHIS) return NextResponse.json({ lanMo: [], ngayKham, lyDo: "chuaCoMaHis" });
  const config = await getHisConfigOrNull(hoSo.coSoId);
  if (!config) return NextResponse.json({ lanMo: [], ngayKham, lyDo: "chuaCauHinhHis" });

  let pool: sql.ConnectionPool | null = null;
  try {
    pool = await new sql.ConnectionPool({
      user: config.user,
      password: config.pass,
      server: config.host,
      port: config.port,
      database: config.dbName,
      options: { encrypt: true, trustServerCertificate: true },
      connectionTimeout: 5000,
      requestTimeout: 15000,
    }).connect();
    const [lanMo, benhNhan] = await Promise.all([fetchHisLichSuMo(pool, hoSo.maBNHIS), fetchHisBenhNhan(pool, hoSo.maBNHIS)]);
    return NextResponse.json({ lanMo, ngayKham, benhNhan, maHIS: hoSo.maBNHIS });
  } catch (e) {
    console.error("[HIS] đọc lịch sử mổ lỗi:", e);
    return NextResponse.json({ error: "Không đọc được sổ phòng mổ HIS — thử lại sau" }, { status: 502 });
  } finally {
    await pool?.close().catch(() => {});
  }
}
