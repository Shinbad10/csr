import sql from "mssql";
import { getPrisma } from "./prisma";
import { triggerSync } from "./syncWorker";
import { isReportValidSurgery, csrCtXacNhan, type HisCtXacNhan } from "./csr";
import { decryptSecret } from "./secret";
import { autoEncryptCoSo } from "./coso";
import { DOT_CON_HIEU_LUC } from "./dotKham";
import { foldName, tenKhopHis } from "@/lib/his-ten";

export interface HISCheckResult {
  found: boolean;
  matchType?: "exact" | "partial"; // exact = CCCD hoặc BHYT khớp, partial = chỉ khớp họ tên + năm sinh
  matchReason?: string; // "Khớp CCCD" | "Khớp mã BHYT" | "Khớp Họ tên + Năm sinh"
  maHIS?: string;
  hoTenHIS?: string;
  namSinhHIS?: string;
  cccdHIS?: string;
  bhytHIS?: string;
  hasSurgery?: boolean;
  /** Có trong sổ phòng mổ từ ngày khám tầm soát trở đi */
  isDaMo?: boolean;
  /** Chỉ có ca mổ trước ngày khám tầm soát */
  isDaMoTruoc?: boolean;
  /** Đã nhập viện / có DV phẫu thuật nhưng chưa có trong sổ phòng mổ */
  isChoMo?: boolean;
  /** Các trường cần ghi vào hồ sơ CSR (daDon, trạng thái mổ…) — xem hisCareDecision */
  capNhat?: Record<string, unknown>;
  ngayMo?: string | null;
  khoaMo?: string | null;
  chanDoan?: string | null;
  bsDieutri?: string | null;
  soTienThucThu?: number | null;
  tenDichVu?: string | null;
  loaiPhauThuat?: string | null;
  chiTiet?: string;
  error?: string;
}

export interface HisConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  dbName: string;
}

/*
  Trước đây cơ sở chưa cấu hình HIS vẫn được trả về máy chủ mặc định (HIS_HOST trong .env hoặc
  192.168.10.250 / reader / Admin@123) → mỗi lần tải Bảng điều khiển, Báo cáo, Đợt khám… đều chờ
  hết thời gian kết nối tới một máy chủ không liên quan. Nay chưa cấu hình = không có HIS.
*/
async function loadHisConfig(coSoId: string): Promise<HisConfig | null> {
  const coSo = await getPrisma().coSo.findUnique({
    where: { id: coSoId },
    select: { hisHost: true, hisPort: true, hisUser: true, hisPass: true, hisDbName: true },
  });
  if (!coSo) return null;
  // Còn dạng rõ cũ → máy chủ production tự mã hoá (chạy nền, không làm chậm truy vấn HIS)
  void autoEncryptCoSo(coSoId, coSo);
  // Thông tin kết nối lưu dạng mã hoá (src/lib/secret.ts) — sai/thiếu khoá thì decryptSecret báo lỗi rõ
  const host = decryptSecret(coSo.hisHost)?.trim();
  const dbName = decryptSecret(coSo.hisDbName)?.trim();
  if (!host || !dbName) return null;
  return {
    host,
    port: parseInt(decryptSecret(coSo.hisPort) || "1433", 10) || 1433,
    user: decryptSecret(coSo.hisUser) || "",
    pass: decryptSecret(coSo.hisPass) || "",
    dbName,
  };
}

/** Cấu hình HIS của cơ sở, hoặc null nếu cơ sở chưa cấu hình / không đọc được (dùng cho thống kê nền). */
export async function getHisConfigOrNull(coSoId?: string | null): Promise<HisConfig | null> {
  if (!coSoId) return null;
  try {
    return await loadHisConfig(coSoId);
  } catch (e) {
    console.error(`[HIS] Không đọc được cấu hình HIS của cơ sở ${coSoId}:`, e instanceof Error ? e.message : e);
    return null;
  }
}

/** Cấu hình HIS cho thao tác bấm tay (đối chiếu, tìm kiếm…) — chưa cấu hình thì báo lỗi rõ ngay. */
export async function getHisConfig(coSoId: string): Promise<HisConfig> {
  if (!coSoId) throw new Error("Chưa chọn cơ sở để kết nối HIS");
  const c = await loadHisConfig(coSoId);
  if (!c) throw new Error(`Cơ sở ${coSoId} chưa cấu hình kết nối HIS — vào Quản trị → Cơ sở y tế để nhập thông tin kết nối`);
  return c;
}

/*
  Nhớ cơ sở có HIS đang lỗi (không kết nối được, thiếu quyền…) trong 5 phút. Các thống kê nền
  (Mắt 2, đồng bộ bác sĩ) bỏ qua ngay thay vì lần tải trang nào cũng chờ hết thời gian kết nối.
  Thao tác bấm tay (đối chiếu, tìm kiếm) vẫn thử kết nối thật và báo lỗi cho người dùng.
*/
const HIS_DOWN_MS = 5 * 60_000;
const hisDownUntil = new Map<string, number>();
const isHisDown = (coSoId: string) => (hisDownUntil.get(coSoId) ?? 0) > Date.now();
function markHisDown(coSoId: string, err: unknown) {
  hisDownUntil.set(coSoId, Date.now() + HIS_DOWN_MS);
  console.warn(`[HIS] Cơ sở ${coSoId} lỗi HIS, tạm bỏ qua thống kê nền 5 phút:`, err instanceof Error ? err.message : err);
}
/** Xoá trạng thái lỗi (vd. vừa sửa cấu hình kết nối) để lần sau thử lại ngay. */
export function clearHisDown(coSoId?: string) {
  if (coSoId) hisDownUntil.delete(coSoId);
  else hisDownUntil.clear();
  clearPhacoCache(coSoId);
}

// ── Chuẩn hoá để đối chiếu giữa CSR và HIS ────────────────────────────────
export { foldName, tenKhopHis };

/** Dòng đánh dấu "hồ sơ này KHÔNG phải BN HIS mã …" — ghi khi người dùng hủy liên kết, đối chiếu sau bỏ qua mã đó. */
export const DAU_CHAN_HIS = "[✗ Không phải BN HIS]:";
export function maHisBiChan(note?: string | null): Set<string> {
  const kq = new Set<string>();
  for (const m of (note || "").matchAll(/\[✗ Không phải BN HIS\]:\s*([^\n]+)/g))
    for (const ma of m[1].split(/[,;\s]+/)) if (ma.trim()) kq.add(ma.trim());
  return kq;
}
export function ghiChanHis(note: string | null | undefined, maHIS: string): string {
  const ds = maHisBiChan(note);
  ds.add(maHIS.trim());
  const sach = (note || "").split("\n").filter((l) => !l.trim().startsWith(DAU_CHAN_HIS)).join("\n").trim();
  const dong = `${DAU_CHAN_HIS} ${[...ds].join(", ")}`;
  return sach ? `${dong}\n${sach}` : dong;
}

/** Chỉ giữ chữ số. Dùng cho CCCD/CMND/BHYT */
export const foldId = (s?: string | null) => (s || "").replace(/\D/g, "");

/*
  CCCD 12 số luôn mở đầu bằng 0 (mã tỉnh 001–096), nhưng nhiều nơi lưu dạng số nên mất số 0 đầu:
  HIS Hoa Lư có ~23.000 CMND chỉ còn 11 số. So nguyên chuỗi thì "037…" ≠ "37…" → bị coi là
  "trùng tên nhưng khác CCCD" và loại luôn người đúng. Chuẩn hoá về 12 số trước khi so.
*/
export const foldCccd = (s?: string | null) => {
  const d = foldId(s);
  return d.length === 10 || d.length === 11 ? d.padStart(12, "0") : d;
};

/** Các dạng HIS có thể đang lưu cùng một số CCCD (đủ 12 số / mất 1–2 số 0 đầu) — để tìm bằng IN (...). */
export const cccdVariants = (s?: string | null): string[] => {
  const n = foldCccd(s);
  if (n.length < 9) return [];
  return Array.from(new Set([n, n.replace(/^0/, ""), n.replace(/^0+/, "")])).filter((v) => v.length >= 9);
};

/** Hai số cùng loại giấy tờ (cùng độ dài sau chuẩn hoá) mà khác nhau → chắc chắn là hai người.
 *  CMND 9 số và CCCD 12 số là hai giấy tờ của cùng một người nên không tính là xung đột. */
export const cccdConflict = (a: string, b: string) => a.length >= 9 && a.length === b.length && a !== b;

/** 9 số cuối của SĐT — bỏ qua số 0 đầu, +84 và ký tự phân cách. */
export const foldPhone = (s?: string | null) => {
  const d = foldId(s);
  return d.length >= 9 ? d.slice(-9) : "";
};

/** Mắt được mổ suy từ chẩn đoán HIS ("Mắt phải: …", "(MT)", "hai mắt"…). */
export function matMoTuChanDoan(cd?: string | null): string {
  const t = (cd || "").trim();
  const low = t.toLowerCase();
  if (low.includes("mắt phải") || t.includes("(MP)") || t.startsWith("MP:")) return "Mắt phải";
  if (low.includes("mắt trái") || t.includes("(MT)") || t.startsWith("MT:")) return "Mắt trái";
  if (low.includes("hai mắt") || t.includes("(2M)")) return "Hai mắt";
  return "";
}

/** Đổi mã nhân sự HIS (vd. "BTNV5" ở BN_Master.BsDieutri) sang họ tên. Thiếu bảng / lỗi thì trả map rỗng. */
export async function tenNhanSuHis(pool: sql.ConnectionPool, codes: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ds = Array.from(new Set(codes.map((c) => String(c || "").trim()).filter(Boolean))).slice(0, 200);
  if (ds.length === 0) return map;
  try {
    const req = pool.request();
    ds.forEach((c, i) => req.input(`ns${i}`, sql.NVarChar, c));
    const res = await req.query(`IF OBJECT_ID('DMNhanSu') IS NOT NULL SELECT Ma, Ten FROM DMNhanSu WITH (NOLOCK) WHERE Ma IN (${ds.map((_, i) => `@ns${i}`).join(", ")})`);
    for (const r of res.recordset || []) if (r.Ma && r.Ten) map.set(String(r.Ma).trim(), String(r.Ten).trim());
  } catch {
    /* chỉ là tên hiển thị — bỏ qua */
  }
  return map;
}

/** Giờ mổ, phòng mổ, BS điều trị, Đối tượng (BHYT/DV) của ca mổ gần `ngayMo` — chỉ gọi cho ca cần xác nhận. */
export async function fetchHisCaMoChiTiet(pool: sql.ConnectionPool, maHIS: string, ngayMo: Date | string | null): Promise<HisCtXacNhan | null> {
  if (!maHIS) return null;
  try {
    const ngay = ngayMo ? new Date(ngayMo).toISOString().slice(0, 10) : "1900-01-01";
    const res = await pool.request()
      .input("ma", sql.NVarChar, maHIS.trim())
      .input("ngay", sql.VarChar, ngay)
      .query(`
        DECLARE @d DATE = CAST(@ngay AS DATE);
        SELECT TOP 1
          CONVERT(VARCHAR(16), mo.Ngaymo, 120) AS gioMo,
          mo.Phongmo AS phongMo,
          (SELECT TOP 1 bm.BsDieutri FROM BN_Master bm WITH (NOLOCK)
            WHERE bm.MaBN = mo.MaBenhnhan AND bm.BsDieutri IS NOT NULL AND bm.BsDieutri <> ''
            ORDER BY ABS(DATEDIFF(day, bm.Ngay, mo.Ngaymo))) AS bsDieuTri,
          (SELECT TOP 1 bm.Doituong FROM BN_Master bm WITH (NOLOCK)
            WHERE bm.MaBN = mo.MaBenhnhan ORDER BY ABS(DATEDIFF(day, bm.Ngay, mo.Ngaymo))) AS doiTuong
        FROM QLyPhongMo mo WITH (NOLOCK)
        WHERE mo.MaBenhnhan = @ma AND mo.Ngaymo >= DATEADD(day, -1, @d)
        ORDER BY mo.Ngaymo
      `);
    const r = res.recordset?.[0];
    if (!r) return null;
    const t = (v: unknown) => (v == null ? null : String(v).trim() || null);
    const bs = t(r.bsDieuTri);
    const ten = bs ? (await tenNhanSuHis(pool, [bs])).get(bs) : undefined;
    return { gioMo: t(r.gioMo), phongMo: t(r.phongMo), bsDieuTri: ten || bs, doiTuong: t(r.doiTuong) };
  } catch {
    return null; // chỉ là thông tin thêm — lỗi thì bỏ qua, không chặn đối chiếu
  }
}

/** Một lần mổ trong sổ phòng mổ HIS. */
export interface LanMoHis {
  /** "YYYY-MM-DD HH:mm" đúng giờ HIS lưu (không lệch múi giờ) */
  gioMo: string;
  phongMo: string | null;
  khoa: string | null;
  /** Dịch vụ phẫu thuật gần ngày mổ nhất (vd. "Phẫu thuật tán nhuyễn thủy tinh thể (Phaco)…") */
  phauThuat: string | null;
  /** "Mắt phải" | "Mắt trái" | "Hai mắt" | null — suy từ chẩn đoán ra/vào viện */
  mat: string | null;
  chanDoan: string | null;
}

type MatHis = "Mắt phải" | "Mắt trái";

/** Tách chẩn đoán HIS "Mắt trái: A(H25.1) - Mắt phải: B(H11.0)" thành từng đoạn theo mắt. */
function doanChanDoan(cd?: string | null): { mat: MatHis | null; text: string }[] {
  return (cd || "")
    .normalize("NFC")
    .split(/\s+-\s+(?=M[ắa]t\s*(?:tr[áa]i|ph[ảa]i)\s*:)/i)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text) => {
      const m = /^m[ắa]t\s*(tr[áa]i|ph[ảa]i)\s*:/i.exec(text);
      return { mat: m ? (/tr/i.test(m[1]) ? "Mắt trái" : "Mắt phải") : null, text };
    });
}

/** Bệnh tương ứng với loại phẫu thuật — để biết ca mổ này mổ mắt nào khi chẩn đoán ghi cả hai mắt. */
function benhCuaPhauThuat(tenPT?: string | null): RegExp | null {
  const t = (tenPT || "").toLowerCase();
  if (/phaco|tán nhuyễn|thủy tinh thể|thuỷ tinh thể|iol/.test(t)) return /thủy tinh thể|thuỷ tinh thể|H2[568]\b|H2[568]\./i;
  if (/mộng/.test(t)) return /mộng|H11\.0/i;
  if (/quặm/.test(t)) return /quặm|H02\.0/i;
  if (/glôcôm|glaucom|cắt bè/.test(t)) return /gl[ôo]c[ôo]m|glaucom|H40/i;
  if (/chắp|lẹo/.test(t)) return /chắp|lẹo|H00/i;
  return null;
}

/** Mắt được mổ + đoạn chẩn đoán của mắt đó, suy từ chẩn đoán bệnh án và loại phẫu thuật. */
function matCuaCaMo(cd: string | null, tenPT: string | null): { mat: string | null; chanDoan: string | null } {
  const doan = doanChanDoan(cd);
  const benh = benhCuaPhauThuat(tenPT);
  const theoBenh = benh ? doan.filter((d) => d.mat && benh.test(d.text)) : [];
  const mats = [...new Set((theoBenh.length ? theoBenh : doan).map((d) => d.mat).filter(Boolean))] as MatHis[];
  if (mats.length === 1) {
    const chi = doan.filter((d) => d.mat === mats[0]).map((d) => d.text).join(" - ");
    return { mat: mats[0], chanDoan: chi || cd };
  }
  return { mat: mats.length === 2 ? "Hai mắt" : null, chanDoan: cd };
}

/**
 * Các lần mổ ĐÃ HOÀN TẤT của BN trong sổ phòng mổ HIS (QLyPhongMo), cũ → mới.
 * - Dịch vụ của từng tường trình nối đúng qua BN_CTDichvu.KeysCLS = QLyPhongMo.ID (một buổi có thể mổ
 *   2 thứ: mộng + Phaco); không nối được mới lấy DV phẫu thuật gần giờ mổ nhất.
 * - Bỏ tường trình chưa hoàn tất (Trangthai ≠ 4) và DV phẫu thuật đã huỷ chỉ định / trả DV.
 * Lỗi thì ném ra cho route báo.
 */
export async function fetchHisLichSuMo(pool: sql.ConnectionPool, maHIS: string): Promise<LanMoHis[]> {
  const m = dangMaHis(maHIS);
  const res = await pool
    .request()
    .input("m1", sql.NVarChar, m.goc)
    .input("m2", sql.NVarChar, m.khongCham)
    .input("m3", sql.NVarChar, m.coCham)
    .query(`
      SELECT
        CONVERT(VARCHAR(16), mo.Ngaymo, 120) AS gioMo,
        mo.Phongmo AS phongMo,
        mo.Khoa AS khoa,
        mo.Trangthai AS trangThai,
        theoPhieu.ten AS dvTheoPhieu,
        theoPhieu.huy AS dvHuy,
        (SELECT TOP 1 dm.Ten FROM BN_CTDichvu dv WITH (NOLOCK)
          INNER JOIN DMDichvuCM dm WITH (NOLOCK) ON dm.Ma = dv.MaDV
          WHERE dv.MaBN = mo.MaBenhnhan AND (dv.Nhom = 'PT' OR dv.MaDV LIKE 'PT.%')
            AND dv.Ngaylap BETWEEN DATEADD(day, -3, mo.Ngaymo) AND DATEADD(day, 1, mo.Ngaymo)
          ORDER BY ABS(DATEDIFF(minute, ISNULL(dv.TGThuchien, dv.Ngaylap), mo.Ngaymo))) AS dvGan,
        (SELECT TOP 1 COALESCE(NULLIF(hs.Chandoan_Ravien, ''), hs.Chandoan_Vaovien) FROM Noitru_HSBA hs WITH (NOLOCK)
          WHERE hs.MaBenhnhan = mo.MaBenhnhan
            AND (mo.MaBenhAn LIKE hs.SoBenhAn + '%' OR mo.Ngaymo BETWEEN hs.Ngayvao AND ISNULL(hs.Ngayra, DATEADD(day, 7, hs.Ngayvao)))
          ORDER BY CASE WHEN mo.MaBenhAn LIKE hs.SoBenhAn + '%' THEN 0 ELSE 1 END, hs.Ngayvao DESC) AS chanDoan
      FROM QLyPhongMo mo WITH (NOLOCK)
      OUTER APPLY (
        SELECT TOP 1 dm.Ten AS ten,
          CASE WHEN ISNULL(dv.TGHuyChidinh, '19000101') > '20000101' OR ISNULL(dv.TGTraDV, '19000101') > '20000101' THEN 1 ELSE 0 END AS huy
        FROM BN_CTDichvu dv WITH (NOLOCK)
        INNER JOIN DMDichvuCM dm WITH (NOLOCK) ON dm.Ma = dv.MaDV
        WHERE dv.KeysCLS = CAST(CAST(mo.ID AS BIGINT) AS VARCHAR(20)) AND dv.MaBN = mo.MaBenhnhan
        ORDER BY dv.Ngaylap
      ) theoPhieu
      WHERE mo.MaBenhnhan IN (@m1, @m2, @m3) AND mo.Ngaymo IS NOT NULL
      ORDER BY mo.Ngaymo
    `);
  const t = (v: unknown) => (v == null ? null : String(v).trim() || null);
  const daCo = new Set<string>();
  const out: LanMoHis[] = [];
  for (const r of (res.recordset || []) as Record<string, unknown>[]) {
    const gioMo = t(r.gioMo);
    if (!gioMo || daCo.has(gioMo)) continue;
    // 4 = tường trình hoàn tất; 2/3 = chưa mổ / hoãn / huỷ (giờ mổ thường để 00:00)
    if (r.trangThai != null && Number(r.trangThai) !== 4) continue;
    if (Number(r.dvHuy) === 1) continue;
    daCo.add(gioMo);
    const phauThuat = t(r.dvTheoPhieu) || t(r.dvGan);
    const { mat, chanDoan } = matCuaCaMo(t(r.chanDoan), phauThuat);
    out.push({ gioMo, phongMo: t(r.phongMo), khoa: t(r.khoa), phauThuat, mat, chanDoan });
  }
  return out;
}

/** Bỏ mọi phần do đối chiếu HIS ghi vào ghi chú: khối "[HIS]: …" (kèm các dòng "•"), "[Mắt 2]: …",
 *  "[✓ Đã xác nhận khớp HIS]" — dùng khi hủy liên kết HIS của một hồ sơ. Giữ nguyên ghi chú người dùng tự viết. */
export function boKhoiHis(note: string | null | undefined): string {
  const out: string[] = [];
  let trongKhoi = false;
  for (const line of (note || "").split("\n")) {
    const t = line.trim();
    if (t.startsWith("[HIS]")) { trongKhoi = true; continue; }
    if (trongKhoi && (t.startsWith("•") || t.startsWith("-") || t === "")) continue;
    trongKhoi = false;
    if (t.startsWith("[Mắt 2]") || t.startsWith("[✓ Đã xác nhận khớp HIS]")) continue;
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function appendHisNote(oldNote: string | null | undefined, newHisDetail: string): string {
  const lines = (oldNote || "").split("\n");
  const filtered: string[] = [];
  let inHisBlock = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[HIS]:") || trimmed.startsWith("[HIS]")) {
      inHisBlock = true;
      continue;
    }
    if (inHisBlock && (trimmed.startsWith("•") || trimmed.startsWith("-") || trimmed === "")) {
      if (/m[ắa]t\s*2/i.test(trimmed)) {
        filtered.push(trimmed);
      }
      continue;
    } else {
      inHisBlock = false;
    }
    filtered.push(line);
  }

  const clean = filtered.join("\n").trim();
  const formattedHisNote = `[HIS]: ${newHisDetail}`;
  const res = clean ? `${clean}\n\n${formattedHisNote}` : formattedHisNote;
  return res.slice(0, 980);
}

/** Truy vấn thực thu dịch vụ & tạm ứng của bệnh nhân từ HIS (PhieuthuDichvu + TKBenhnhan + BN_CTDichvu), tự động kiểm tra cấu trúc bảng để tránh lỗi Invalid column */
/** Mã HIS ở 3 dạng có thể gặp ("26.003521" / "26003521") — so khớp bằng IN (...) để SQL Server dùng được chỉ mục,
 *  thay cho REPLACE(cột, '.', '') = … (bắt quét toàn bảng, ~0,4s mỗi BN). */
function dangMaHis(maHIS: string): { goc: string; khongCham: string; coCham: string } {
  const goc = maHIS.trim();
  const khongCham = goc.replace(/\./g, "");
  const coCham = goc.includes(".") ? goc : khongCham.length > 2 ? `${khongCham.slice(0, 2)}.${khongCham.slice(2)}` : goc;
  return { goc, khongCham, coCham };
}

/** Kết quả dò cột bảng thu tiền — mỗi kết nối HIS chỉ dò một lần (trước đây dò lại cho từng BN). */
const cotThuTienCache = new WeakMap<sql.ConnectionPool, Promise<Record<string, unknown>>>();

export async function fetchHisRevenue(pool: sql.ConnectionPool, maHIS: string): Promise<number | null> {
  if (!maHIS) return null;
  const cleanMa = maHIS.trim();
  const noDotMa = cleanMa.replace(/\./g, "");

  try {
    // Kiếm tra sự tồn tại của các cột trong bảng trước khi truy vấn (cache theo kết nối)
    let colPromise = cotThuTienCache.get(pool);
    if (!colPromise) {
      colPromise = pool.request().query(`
      SELECT 
        OBJECT_ID('PhieuthuDichvu') as hasPT,
        OBJECT_ID('TKBenhnhan') as hasTK,
        OBJECT_ID('BN_CTDichvu') as hasCT,
        COL_LENGTH('PhieuthuDichvu', 'Thucthu') as ptThucthu,
        COL_LENGTH('TKBenhnhan', 'Thucthu') as tkThucthu,
        COL_LENGTH('TKBenhnhan', 'Sotien') as tkSotien,
        COL_LENGTH('BN_CTDichvu', 'Thanhtien') as dvThanhtien,
        COL_LENGTH('BN_CTDichvu', 'Sotien') as dvSotien,
        COL_LENGTH('BN_CTDichvu', 'Dongia') as dvDongia,
        COL_LENGTH('BN_CTDichvu', 'DonGia') as dvDonGia,
        COL_LENGTH('BN_CTDichvu', 'Soluong') as dvSoluong
    `).then((x) => (x.recordset?.[0] || {}) as Record<string, unknown>);
      cotThuTienCache.set(pool, colPromise);
      colPromise.catch(() => cotThuTienCache.delete(pool));
    }
    const cols = await colPromise;

    let ptQuery = "SELECT 0 as revPhieuThu";
    if (cols.hasPT && cols.ptThucthu) {
      ptQuery = `
        SELECT ISNULL(SUM(ISNULL(TRY_CAST(pt.Thucthu AS bigint), 0)), 0) as revPhieuThu
        FROM PhieuthuDichvu pt WITH (NOLOCK)
        WHERE pt.Mabenhnhan IN (@maHIS, @maHISNoDot, @maHISDot)
          AND NOT (CAST(pt.Trangthai AS nvarchar(50)) IN (N'Đã_Hủy', N'Đã hủy', '2'))
      `;
    }

    let tkCol = cols.tkThucthu ? "Thucthu" : cols.tkSotien ? "Sotien" : null;
    let tkQuery = "SELECT 0 as revTamUng";
    if (cols.hasTK && tkCol) {
      tkQuery = `
        SELECT ISNULL(SUM(ISNULL(TRY_CAST(${tkCol} AS bigint), 0)), 0) as revTamUng
        FROM TKBenhnhan WITH (NOLOCK)
        WHERE Mabenhnhan IN (@maHIS, @maHISNoDot, @maHISDot)
          AND (Trangthai IS NULL OR CAST(Trangthai AS nvarchar(50)) NOT IN (N'Đã_Hủy', N'Đã hủy', '2'))
      `;
    }

    let dvExpr = "0";
    if (cols.dvThanhtien) {
      dvExpr = "TRY_CAST(dv.Thanhtien AS bigint)";
    } else if (cols.dvSotien) {
      dvExpr = "TRY_CAST(dv.Sotien AS bigint)";
    } else if (cols.dvDongia || cols.dvDonGia) {
      const gCol = cols.dvDongia ? "dv.Dongia" : "dv.DonGia";
      const qCol = cols.dvSoluong ? "ISNULL(TRY_CAST(dv.Soluong AS bigint), 1)" : "1";
      dvExpr = `(TRY_CAST(${gCol} AS bigint) * ${qCol})`;
    }

    let dvQuery = "SELECT 0 as revCTDichVu";
    if (cols.hasCT) {
      dvQuery = `
        SELECT ISNULL(SUM(ISNULL(${dvExpr}, 0)), 0) as revCTDichVu
        FROM BN_CTDichvu dv WITH (NOLOCK)
        WHERE dv.MaBN IN (@maHIS, @maHISNoDot, @maHISDot)
          AND (dv.Trangthai IS NULL OR CAST(dv.Trangthai AS nvarchar(50)) NOT IN (N'Đã_Hủy', N'Đã hủy', '2'))
      `;
    }

    const fullQuery = `
      SELECT 
        (${ptQuery}) as revPhieuThu,
        (${tkQuery}) as revTamUng,
        (${dvQuery}) as revCTDichVu
    `;

    const revRes = await pool.request()
      .input("maHIS", sql.NVarChar, cleanMa)
      .input("maHISNoDot", sql.NVarChar, noDotMa)
      .input("maHISDot", sql.NVarChar, dangMaHis(cleanMa).coCham)
      .query(fullQuery);

    const row = revRes.recordset?.[0];
    const ptVal = row?.revPhieuThu ? Number(row.revPhieuThu) : 0;
    const tuVal = row?.revTamUng ? Number(row.revTamUng) : 0;
    const dvVal = row?.revCTDichVu ? Number(row.revCTDichVu) : 0;
    const maxVal = Math.max(ptVal, tuVal, dvVal);
    return maxVal > 0 ? maxVal : null;
  } catch (err) {
    console.error("Error fetching HIS revenue:", err);
    return null;
  }
}

/** Truy vấn chi tiết dịch vụ phẫu thuật (Phaco, Mộng, Lác...) của bệnh nhân từ BN_CTDichvu + DMDichvuCM */
export async function fetchHisSurgeryDetail(
  pool: sql.ConnectionPool,
  maHIS: string
): Promise<{
  hasSurgery: boolean;
  ngayMo: string | null;
  tenDichVu: string | null;
  loaiPhauThuat: string | null;
} | null> {
  if (!maHIS) return null;
  const cleanMa = maHIS.trim();
  const noDotMa = cleanMa.replace(/\./g, "");

  try {
    const res = await pool.request()
      .input("maHIS", sql.NVarChar, cleanMa)
      .input("maHISNoDot", sql.NVarChar, noDotMa)
      .input("maHISDot", sql.NVarChar, dangMaHis(cleanMa).coCham)
      .query(`
        SELECT TOP 1
          dv.Ngaylap as ngayMo,
          dm.Ten as tenDichVu,
          CASE 
            WHEN dv.MaDV LIKE 'PT.PC%' AND (dm.Ten LIKE '%phaco%' OR dm.Ten LIKE '%Phaco%' OR dm.Ten LIKE '%PHACO%') THEN N'Phaco'
            WHEN dv.MaDV LIKE 'PT.M%' AND (dm.Ten LIKE N'%mộng%' OR dm.Ten LIKE N'%Mộng%') THEN N'Mộng'
            WHEN dv.MaDV LIKE 'PT.L%' AND (dm.Ten LIKE N'%lác%' OR dm.Ten LIKE N'%Lác%') THEN N'Lác'
            ELSE N'Phẫu thuật khác'
          END as loaiPhauThuat
        FROM BN_CTDichvu dv WITH (NOLOCK)
        INNER JOIN DMDichvuCM dm WITH (NOLOCK) ON dm.Ma = dv.MaDV
        WHERE (dv.Nhom = 'PT' OR dv.MaDV LIKE 'PT.%')
          AND dv.MaBN IN (@maHIS, @maHISNoDot, @maHISDot)
        ORDER BY dv.Ngaylap DESC;
      `);

    const first = res.recordset?.[0];
    if (!first) return null;

    return {
      hasSurgery: true,
      ngayMo: first.ngayMo ? new Date(first.ngayMo).toISOString() : null,
      tenDichVu: String(first.tenDichVu || "").trim() || null,
      loaiPhauThuat: String(first.loaiPhauThuat || "").trim() || null,
    };
  } catch (err) {
    console.error("Error fetching HIS surgery detail:", err);
    return null;
  }
}

// ── Tình trạng điều trị trên HIS so với ngày khám tầm soát ─────────────────────
/*
  "Đã mổ" CHỈ khi có trong sổ phòng mổ (QLyPhongMo). Trước đây có DV phẫu thuật, có nhập viện, thậm
  chí chỉ cần có tiền thu (kể cả tiền khám) là tính "đã mổ" → BN nhập viện buổi sáng bị đếm là đã mổ
  dù chưa lên bàn, ca hoãn/huỷ vẫn nằm trong báo cáo, và lệch với tab "Mổ trong ngày" (đọc sổ phòng mổ).
  Đo 60 ngày ở cả 4 cơ sở: ~100% lượt có DV phẫu thuật đều có trong sổ phòng mổ → dùng sổ làm chuẩn;
  nhập viện / có DV phẫu thuật mà chưa vào sổ là "chờ mổ".
*/
export interface HisCareStatus {
  /** Ca mổ đầu tiên trong sổ phòng mổ từ ngày khám tầm soát trở đi → Đã mổ */
  moSau: Date | null;
  /** Ca mổ gần nhất trong sổ phòng mổ trước ngày khám → Đã mổ trước đây */
  moTruoc: Date | null;
  /** Lần nhập viện nội trú đầu tiên từ ngày khám trở đi */
  nhapVien: Date | null;
  /** DV phẫu thuật đầu tiên được chỉ định / thu từ ngày khám trở đi */
  dvPT: Date | null;
  /** Lượt khám đầu tiên tại viện từ ngày khám trở đi */
  denKham: Date | null;
}

/** Ngày "YYYY-MM-DD" (giờ VN) của ngày khám tầm soát. */
export function ngayKhamVN(d?: Date | string | null): string | null {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : new Date(t + 7 * 3600_000).toISOString().slice(0, 10);
}

/**
 * Ngày lấy từ HIS (giờ treo tường bị driver đọc như UTC) → 00:00 UTC của đúng ngày đó, cùng dạng với
 * ngày nhập tay (ô ngày gửi "YYYY-MM-DD" → new Date("YYYY-MM-DD")). Giữ nguyên giờ thì ca mổ sau 17:00
 * (vd. 19/10 17:36) bị trình duyệt cộng 7 tiếng thành 20/10 trên thẻ, trong khi ô ngày vẫn hiện 19/10.
 */
export function hisNgayLuu(d: Date | string): Date {
  return new Date(`${new Date(d).toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/** Thời điểm đọc từ HIS (driver mssql đọc giờ treo tường như UTC) → "dd/mm/yyyy HH:mm". */
export function fmtHisTime(d: Date | null, withTime = true): string {
  if (!d) return "";
  const s = d.toISOString();
  const gio = s.slice(11, 16);
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}${withTime && gio !== "00:00" ? ` ${gio}` : ""}`;
}

/** Sổ phòng mổ, nhập viện, DV phẫu thuật, lượt khám của BN — mốc là ngày khám tầm soát (null = tính mọi thời điểm). */
export async function fetchHisCareStatus(pool: sql.ConnectionPool, maHIS: string, khamDay: string | null): Promise<HisCareStatus> {
  const ma = maHIS.trim();
  const res = await pool
    .request()
    .input("ma", sql.NVarChar, ma)
    .input("maNoDot", sql.NVarChar, ma.replace(/\./g, ""))
    .input("tu", sql.VarChar, khamDay || "1900-01-01")
    .query(`
      DECLARE @d DATE = CAST(@tu AS DATE);
      SELECT
        (SELECT MIN(Ngaymo) FROM QLyPhongMo WITH (NOLOCK) WHERE MaBenhnhan = @ma AND Ngaymo >= @d) AS moSau,
        (SELECT MAX(Ngaymo) FROM QLyPhongMo WITH (NOLOCK) WHERE MaBenhnhan = @ma AND Ngaymo < @d) AS moTruoc,
        (SELECT MIN(Ngayvao) FROM Noitru_HSBA WITH (NOLOCK) WHERE MaBenhnhan = @ma AND Ngayvao >= @d) AS nhapVien,
        (SELECT MIN(dv.Ngaylap) FROM BN_CTDichvu dv WITH (NOLOCK)
          WHERE (dv.MaBN = @ma OR dv.MaBN = @maNoDot) AND (dv.Nhom = 'PT' OR dv.MaDV LIKE 'PT.%') AND dv.Ngaylap >= @d) AS dvPT,
        (SELECT MIN(Ngay) FROM BN_Master WITH (NOLOCK) WHERE MaBN = @ma AND Ngay >= @d) AS denKham
    `);
  const x = res.recordset?.[0] || {};
  const d = (v: unknown) => (v ? new Date(v as string) : null);
  return { moSau: d(x.moSau), moTruoc: d(x.moTruoc), nhapVien: d(x.nhapVien), dvPT: d(x.dvPT), denKham: d(x.denKham) };
}

/**
 * Cập nhật hồ sơ CSR từ tình trạng trên HIS — dùng chung cho đối chiếu từng BN và hàng loạt.
 * Chỉ nâng trạng thái, không hạ: HIS chưa thấy mổ thì giữ nguyên những gì CSR đã ghi.
 */
export function hisCareDecision(p: { trangThaiDieuTri?: string | null }, care: HisCareStatus) {
  const daMo = Boolean(care.moSau);
  const daMoTruoc = !daMo && Boolean(care.moTruoc);
  const choMo = !daMo && Boolean(care.nhapVien || care.dvPT);
  // Đến viện SAU ngày khám — trước đây chỉ cần có hồ sơ HIS (kể cả từ nhiều năm trước) là tính "đã đến"
  const denVien = daMo || choMo || Boolean(care.denKham);

  const data: Record<string, unknown> = {};
  if (denVien) data.daDon = true;
  if (daMo) {
    data.ngayMoThucTe = hisNgayLuu(care.moSau!);
    data.trangThaiDieuTri = "Đã mổ";
    data.trangThai = "DaMoHauPhau";
    data.followUpStatus = "Đã chốt";
  } else if (daMoTruoc && p.trangThaiDieuTri !== "Đã mổ") {
    data.ngayMoThucTe = hisNgayLuu(care.moTruoc!);
    data.trangThaiDieuTri = "Đã mổ trước đây";
    data.trangThai = "DaMoTruocDay";
    data.followUpStatus = "Đã chốt";
  }

  let ghiChu: string;
  if (choMo) {
    ghiChu = `• Trạng thái: ${care.nhapVien ? `Nhập viện ${fmtHisTime(care.nhapVien)}` : `Có chỉ định phẫu thuật ngày ${fmtHisTime(care.dvPT, false)}`} — chờ mổ (chưa có trong sổ phòng mổ)`;
    if (daMoTruoc) ghiChu += `\n• Đã mổ trước ngày khám tầm soát: ${fmtHisTime(care.moTruoc, false)}`;
  } else if (daMo || daMoTruoc) {
    ghiChu = "";
  } else if (care.denKham) {
    ghiChu = `• Trạng thái: Đã đến khám ngày ${fmtHisTime(care.denKham, false)} — chưa mổ`;
  } else {
    ghiChu = `• Trạng thái: Chưa ghi nhận lịch sử mổ trên HIS`;
  }
  return { daMo, daMoTruoc, choMo, denVien, ngayMo: care.moSau || care.moTruoc, data, ghiChu };
}

/** Ghi chú "[HIS]: …" lưu vào hồ sơ sau khi đối chiếu. */
export function buildHisChiTiet(o: {
  hoTenHIS: string;
  maHIS: string;
  namSinhHIS: string;
  matchType: "exact" | "partial";
  matchReason: string;
  dec: ReturnType<typeof hisCareDecision>;
  loaiPhauThuat?: string | null;
  tenDichVu?: string | null;
  chanDoan?: string | null;
  soTienThucThu?: number | null;
}): string {
  let s = `${o.hoTenHIS} (Mã HIS: ${o.maHIS}, NS: ${o.namSinhHIS}) ${o.matchType === "exact" ? `[✓ ${o.matchReason}]` : `[⚠ ${o.matchReason}]`}`;
  if (o.dec.daMo || (o.dec.daMoTruoc && !o.dec.choMo)) {
    s += `\n• Loại mổ: ${o.loaiPhauThuat || "Phẫu thuật"} (Ngày mổ: ${fmtHisTime(o.dec.ngayMo, false)}${o.dec.daMoTruoc ? " — trước ngày khám tầm soát" : ""})`;
    if (o.tenDichVu) s += `\n• Chi tiết PT: ${o.tenDichVu}`;
    if (o.chanDoan) s += `\n• Chẩn đoán: ${o.chanDoan}`;
    s += `\n• Khoa: KMTH`;
  } else {
    s += `\n${o.dec.ghiChu}`;
    if (o.dec.choMo && o.tenDichVu) s += `\n• Chỉ định PT: ${o.tenDichVu}`;
  }
  if (o.soTienThucThu != null && o.soTienThucThu > 0) {
    s += `\n• Thực thu HIS: ${new Intl.NumberFormat("vi-VN").format(o.soTienThucThu)} VNĐ`;
  }
  return s;
}

/** Tự dò tên bảng và tên cột thực tế trong bảng QLyCapThe của HIS SQL Server */
/** CCCD 12 số hợp lệ (đã chuẩn hoá số 0 đầu) để điền vào hồ sơ CSR đang thiếu; không phải CCCD 12 số thì bỏ qua. */
export function cccdDeDien(hisCccd?: string | null): string | null {
  const n = foldCccd(hisCccd);
  return /^0\d{11}$/.test(n) ? n : null;
}

/** Đọc CCCD của bệnh nhân HIS theo mã BN (QLyCapThe.Ma) — dùng khi người dùng xác nhận đúng người. */
export async function fetchHisCccd(pool: sql.ConnectionPool, maHIS: string): Promise<string | null> {
  if (!maHIS) return null;
  try {
    const { tableName, cmndCol } = await getQLyCapTheColumns(pool);
    if (!cmndCol) return null;
    const ma = maHIS.trim();
    const res = await pool
      .request()
      .input("m1", sql.NVarChar, ma)
      .input("m2", sql.NVarChar, ma.replace(/\./g, ""))
      .query(`SELECT TOP 1 [${cmndCol}] AS CMND FROM [${tableName}] WITH (NOLOCK) WHERE Ma IN (@m1, @m2)`);
    return cccdDeDien(res.recordset?.[0]?.CMND);
  } catch (e) {
    console.error("[HIS] đọc CCCD theo mã BN lỗi:", e);
    return null;
  }
}

/** Thông tin hành chính của BN trên HIS theo mã — để người dùng tự đối chiếu "có đúng người không". */
export async function fetchHisBenhNhan(
  pool: sql.ConnectionPool,
  maHIS: string,
): Promise<{ hoTen: string; namSinh: string | null; cccd: string | null; sdt: string | null } | null> {
  if (!maHIS) return null;
  try {
    const { tableName, cmndCol, sdtCol } = await getQLyCapTheColumns(pool);
    const ma = maHIS.trim();
    const res = await pool
      .request()
      .input("m1", sql.NVarChar, ma)
      .input("m2", sql.NVarChar, ma.replace(/\./g, ""))
      .query(
        `SELECT TOP 1 Hoten, Namsinh${cmndCol ? `, [${cmndCol}] AS CMND` : ""}${sdtCol ? `, [${sdtCol}] AS SDT` : ""}
         FROM [${tableName}] WITH (NOLOCK) WHERE Ma IN (@m1, @m2)`,
      );
    const r = res.recordset?.[0];
    if (!r) return null;
    return {
      hoTen: String(r.Hoten || "").trim(),
      namSinh: r.Namsinh != null ? String(r.Namsinh).trim() : null,
      cccd: cccdDeDien(r.CMND),
      sdt: String(r.SDT || "").trim() || null,
    };
  } catch (e) {
    console.error("[HIS] đọc thông tin BN theo mã lỗi:", e);
    return null;
  }
}

async function getQLyCapTheColumns(pool: sql.ConnectionPool): Promise<{
  tableName: string;
  cmndCol: string | null;
  bhytCol: string | null;
  /** Bảng BN không có cột số thẻ nhưng HIS có DuyetBHYT(Mabenhnhan, SoBH) — lấy mã thẻ từ lượt duyệt BHYT gần nhất */
  bhytDuyet: boolean;
  addrCol: string | null;
  sdtCol: string | null;
  /** Ngày / tháng sinh tách cột (QLyCapThe.Ngaysinh, Thangsinh) — để so ngày sinh đầy đủ với CSR */
  ngaySinhCol: string | null;
  thangSinhCol: string | null;
}> {
  let tableName = "QLyCapThe";
  let cmndCol: string | null = null;
  let bhytCol: string | null = null;
  let bhytDuyet = false;
  let addrCol: string | null = null;
  let sdtCol: string | null = null;
  let ngaySinhCol: string | null = null;
  let thangSinhCol: string | null = null;

  try {
    const colRes = await pool.request().query(`
      SELECT c.name AS COLUMN_NAME, t.name AS TABLE_NAME
      FROM sys.columns c
      JOIN sys.tables t ON c.object_id = t.object_id
      WHERE LOWER(t.name) LIKE '%capthe%' OR LOWER(t.name) LIKE '%benhnhan%' OR LOWER(t.name) = 'dmbenhnhan'
      UNION
      SELECT COLUMN_NAME, TABLE_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE LOWER(TABLE_NAME) LIKE '%capthe%' OR LOWER(TABLE_NAME) LIKE '%benhnhan%' OR LOWER(TABLE_NAME) = 'dmbenhnhan'
    `);
    const records = colRes.recordset || [];

    const capTheRecord =
      records.find((r: any) => String(r.TABLE_NAME).toLowerCase() === "qlycapthe") ||
      records.find((r: any) => String(r.TABLE_NAME).toLowerCase().includes("capthe")) ||
      records[0];

    if (capTheRecord?.TABLE_NAME) {
      tableName = String(capTheRecord.TABLE_NAME);
    }

    const tableCols = records
      .filter((r: any) => String(r.TABLE_NAME).toLowerCase() === tableName.toLowerCase())
      .map((r: any) => String(r.COLUMN_NAME).trim());

    const findCol = (candidates: string[]) =>
      candidates.find((c) => tableCols.some((col) => col.toLowerCase() === c.toLowerCase())) ||
      tableCols.find((col) => candidates.some((c) => col.toLowerCase().includes(c.toLowerCase())));

    cmndCol =
      findCol([
        "CMND", "SoCMND", "CCCD", "SoCCCD", "CMT", "SoCMT",
        "So_CMND", "So_CCCD", "MaDinhDanh", "SoDinhDanh"
      ]) || null;

    bhytCol =
      findCol([
        "Sothe", "MaTheBHYT", "BHYT", "SoTheBHYT", "MaThe", "SoThe",
        "MatheBHYT", "TheBHYT", "MaTheBH", "SoBHYT", "Ma_The", "Ma_The_BHYT", "So_The", "So_The_BHYT"
      ]) || null;

    addrCol =
      findCol([
        "Diachi", "DiaChi", "ThuongTru", "NoiO", "DiaChiThuongTru", "DiaChi_ThuongTru", "DC"
      ]) || null;

    sdtCol =
      findCol([
        "Dienthoai", "DienThoai", "SDT", "SoDienThoai", "Phone", "Mobile", "Tel"
      ]) || null;

    // Chỉ khớp đúng tên cột — so gần đúng dễ dính nhầm cột khác (vd. ngày sinh người thân)
    const exactCol = (name: string) => tableCols.find((col) => col.toLowerCase() === name.toLowerCase()) || null;
    ngaySinhCol = exactCol("Ngaysinh");
    thangSinhCol = exactCol("Thangsinh");

    if (!bhytCol) {
      const d = await pool.request().query(
        `SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'DuyetBHYT' AND COLUMN_NAME IN ('Mabenhnhan', 'SoBH')`
      );
      bhytDuyet = Number(d.recordset?.[0]?.n) === 2;
    }
  } catch (err) {
    console.error("Error inspecting QLyCapThe columns:", err);
  }

  return { tableName, cmndCol, bhytCol, bhytDuyet, addrCol, sdtCol, ngaySinhCol, thangSinhCol };
}

/** Biểu thức SQL lấy mã thẻ BHYT của BN `c` — cột trong bảng BN, hoặc lượt duyệt BHYT gần nhất. */
function bhytSqlExpr(o: { bhytCol: string | null; bhytDuyet: boolean }): string | null {
  if (o.bhytCol) return `c.[${o.bhytCol}]`;
  if (o.bhytDuyet)
    return `(SELECT TOP 1 d.SoBH FROM DuyetBHYT d WITH (NOLOCK) WHERE d.Mabenhnhan = c.Ma AND d.SoBH <> '' ORDER BY d.Ngay DESC)`;
  return null;
}

/** Điều kiện WHERE tìm BN theo mã thẻ (@bhyt đầy đủ hoặc @bhytLast10 = mã số BHXH, không đổi khi đổi thẻ). */
function bhytWhereSql(o: { bhytCol: string | null; bhytDuyet: boolean }): string[] {
  if (o.bhytCol)
    return [
      `(c.[${o.bhytCol}] = @bhyt AND @bhyt <> '')`,
      `(c.[${o.bhytCol}] LIKE '%' + @bhytLast10 AND @bhytLast10 <> '')`,
    ];
  if (o.bhytDuyet)
    return [
      `(c.Ma IN (SELECT d.Mabenhnhan FROM DuyetBHYT d WITH (NOLOCK) WHERE (d.SoBH = @bhyt AND @bhyt <> '') OR (@bhytLast10 <> '' AND RIGHT(d.SoBH, 10) = @bhytLast10)))`,
    ];
  return [];
}

export async function checkHISForPatient(
  coSoId: string,
  hoTen: string,
  namSinh: number | string | null,
  cccd?: string | null,
  bhyt?: string | null,
  monthStr?: string | null,
  sdt?: string | null,
  /** Ngày khám tầm soát — mốc tách ca mổ trước / sau và "chờ mổ" */
  ngayKham?: Date | string | null,
  /** Trạng thái điều trị CSR đang có — không hạ "Đã mổ" xuống "Đã mổ trước đây" */
  trangThaiDieuTri?: string | null,
  /** Mã HIS người dùng đã đánh dấu "không phải BN này" (maHisBiChan) — bỏ qua khi chọn ứng viên */
  maBiChan?: Set<string>
): Promise<HISCheckResult> {
  let config: HisConfig;
  try {
    config = await getHisConfig(coSoId);
  } catch (e) {
    return { found: false, error: e instanceof Error ? e.message : String(e) };
  }

  const dbConfig: sql.config = {
    user: config.user,
    password: config.pass,
    server: config.host,
    port: config.port,
    database: config.dbName,
    options: {
      encrypt: true,
      trustServerCertificate: true,
    },
    connectionTimeout: 5000,
    requestTimeout: 10000,
  };

  let pool: sql.ConnectionPool | null = null;
  try {
    pool = await new sql.ConnectionPool(dbConfig).connect();
    const hisCols = await getQLyCapTheColumns(pool);
    const { tableName, cmndCol, sdtCol } = hisCols;

    const hoTenClean = (hoTen || "").trim();
    const namSinhStr = String(namSinh || "").trim();
    const cccdClean = (cccd || "").trim();
    const cccdNorm = foldCccd(cccdClean);
    const cccdVars = cccdVariants(cccdClean);
    const sdtFold = foldPhone(sdt);
    const bhytClean = (bhyt || "").toUpperCase().trim();
    const bhytDigits = foldId(bhytClean);
    const bhytLast10 = bhytDigits.length >= 10 ? bhytDigits.slice(-10) : "";

    const cmndSelect = cmndCol ? `c.[${cmndCol}] as CMND,` : `NULL as CMND,`;
    const bhytSelect = `${bhytSqlExpr(hisCols) || "NULL"} as Sothe,`;
    const sdtSelect = sdtCol ? `c.[${sdtCol}] as Dienthoai,` : `NULL as Dienthoai,`;

    const whereClauses: string[] = [];
    if (cmndCol) {
      whereClauses.push(`(c.[${cmndCol}] = @cccd AND @cccd <> '')`);
      if (cccdVars.length) whereClauses.push(`REPLACE(c.[${cmndCol}], ' ', '') IN (${cccdVars.map((_, i) => `@cv${i}`).join(", ")})`);
    }
    whereClauses.push(...bhytWhereSql(hisCols));
    whereClauses.push(`(LOWER(LTRIM(RTRIM(c.Hoten))) = LOWER(@hoTen) AND c.Namsinh = @namSinh)`);

    const whereSql = whereClauses.join(" OR ");
    // Người khớp CCCD/BHYT lên đầu — tránh bị các BN trùng tên (nhiều lượt khám) đẩy ra khỏi TOP 5
    const idMatchSql = whereClauses.length > 1 ? whereClauses.slice(0, -1).join(" OR ") : "1 = 0";

    // Truy vấn tổng hợp từ QLyCapThe (so khớp cả CCCD và mã thẻ BHYT)
    const query = `
      SELECT TOP 5
        c.Ma as maHIS,
        c.Hoten,
        c.Namsinh,
        ${cmndSelect}
        ${bhytSelect}
        ${sdtSelect}
        hsba.Ngayvao as ngayVao,
        hsba.Ngayra as ngayRa,
        hsba.Chandoan_Ravien as chanDoanRavien,
        hsba.Chandoan_Vaovien as chanDoanVaovien,
        bm.Ngay as ngayKham,
        bm.BsDieutri,
        bm.ChandoanChinh as chanDoanBM
      FROM [${tableName}] c WITH (NOLOCK)
      LEFT JOIN Noitru_HSBA hsba WITH (NOLOCK) ON c.Ma = hsba.MaBenhnhan
      LEFT JOIN BN_Master bm WITH (NOLOCK) ON c.Ma = bm.MaBN
      WHERE ${whereSql}
      ORDER BY CASE WHEN ${idMatchSql} THEN 0 ELSE 1 END, hsba.Ngayvao DESC, bm.Ngay DESC
    `;

    const req = pool.request();
    req.input("cccd", sql.NVarChar, cccdClean);
    cccdVars.forEach((v, i) => req.input(`cv${i}`, sql.NVarChar, v));
    req.input("bhyt", sql.NVarChar, bhytClean);
    req.input("bhytLast10", sql.NVarChar, bhytLast10);
    req.input("hoTen", sql.NVarChar, hoTenClean);
    req.input("namSinh", sql.NVarChar, namSinhStr);

    const res = await req.query(query);
    const rows = res.recordset;

    if (!rows || rows.length === 0) {
      return {
        found: false,
        error: "Không tìm thấy hồ sơ bệnh nhân trên hệ thống HIS bệnh viện.",
      };
    }

    // Lọc qua danh sách ứng viên từ HIS để chọn người khớp chuẩn nhất & KHÔNG XUNG ĐỘT CCCD / BHYT
    let matchedRow: any = null;
    let matchType: "exact" | "partial" = "partial";
    let matchReason = "";
    let matchedByPhone = false;

    for (const r of rows) {
      const candidateCccd = foldCccd(r.CMND);
      const candidateBhytDigits = foldId(r.Sothe);
      const candidateBhytLast10 = candidateBhytDigits.length >= 10 ? candidateBhytDigits.slice(-10) : "";
      const candidateNameFold = foldName(r.Hoten);
      const candidateNamSinh = String(r.Namsinh || "").trim();

      // Kiểm tra xung đột thông tin định danh:
      // 1. Xung đột CCCD: cùng loại giấy tờ (đã bù số 0 đầu bị mất) mà khác số -> XUNG ĐỘT
      const hasCccdConflict = cccdConflict(cccdNorm, candidateCccd);

      // 2. Xung đột BHYT: nếu cả 2 bên đều có BHYT (>=10 số) mà 10 số cuối không giống nhau -> XUNG ĐỘT
      const hasBhytConflict = Boolean(
        bhytLast10.length >= 10 &&
        candidateBhytLast10.length >= 10 &&
        bhytLast10 !== candidateBhytLast10
      );

      if (maBiChan?.has(String(r.maHIS || "").trim())) continue; // người dùng đã hủy liên kết nhầm với mã này
      const isNameYearMatch = Boolean(
        candidateNameFold && tenKhopHis(hoTenClean, r.Hoten) &&
        (namSinhStr === candidateNamSinh || !namSinhStr || !candidateNamSinh)
      );
      const isPhoneMatch = Boolean(sdtFold && foldPhone(r.Dienthoai) === sdtFold);

      if (hasCccdConflict || hasBhytConflict) {
        // Loại bỏ ứng viên này vì trùng Tên + Năm sinh nhưng khác CCCD hoặc khác BHYT!
        continue;
      }

      const isCccdMatch = Boolean(cccdNorm.length >= 9 && candidateCccd === cccdNorm);
      const isBhytMatch = Boolean(bhytLast10.length >= 10 && candidateBhytLast10 === bhytLast10);

      if (isCccdMatch) {
        matchedRow = r;
        matchType = "exact";
        matchReason = "Khớp CCCD";
        break;
      }

      if (isBhytMatch) {
        matchedRow = r;
        matchType = "exact";
        matchReason = "Khớp mã BHYT";
        break;
      }

      if (isNameYearMatch && (!matchedRow || (isPhoneMatch && !matchedByPhone))) {
        matchedRow = r;
        matchedByPhone = isPhoneMatch;
        matchType = "partial";
        matchReason = isPhoneMatch
          ? hasCccdConflict ? "Khớp Họ tên + Năm sinh + SĐT (CCCD lệch — kiểm tra lại)" : "Khớp Họ tên + Năm sinh + SĐT"
          : "Khớp Họ tên + Năm sinh";
      }
    }

    if (!matchedRow) {
      return {
        found: false,
        error: "Không tìm thấy hồ sơ khớp trên HIS (các hồ sơ trùng tên đều khác CCCD hoặc BHYT).",
      };
    }

    const maHIS = String(matchedRow.maHIS || "").trim();
    const hoTenHIS = String(matchedRow.Hoten || "").trim();
    const namSinhHIS = String(matchedRow.Namsinh || "").trim();
    const hisCccd = String(matchedRow.CMND || "").trim();
    const hisBhyt = String(matchedRow.Sothe || "").trim();

    // Thực thu (bỏ phiếu hủy), tên DV phẫu thuật, và tình trạng mổ / nhập viện so với ngày khám tầm soát
    const [soTienThucThu, surgDetail, care] = await Promise.all([
      fetchHisRevenue(pool, maHIS),
      fetchHisSurgeryDetail(pool, maHIS),
      fetchHisCareStatus(pool, maHIS, ngayKhamVN(ngayKham)),
    ]);

    const targetRow = matchedRow;
    const dec = hisCareDecision({ trangThaiDieuTri }, care);
    const ngayMo = dec.ngayMo ? dec.ngayMo.toISOString() : null;
    const khoaMo = "KMTH";
    const chanDoan = targetRow.chanDoanRavien || targetRow.chanDoanVaovien || targetRow.chanDoanBM || null;
    const bsDieutri = targetRow.BsDieutri || null;
    const hasSurgery = dec.daMo || dec.daMoTruoc;
    const tenDichVu = surgDetail?.tenDichVu || null;
    const loaiPhauThuat = surgDetail?.loaiPhauThuat || null;
    const chiTiet = buildHisChiTiet({ hoTenHIS, maHIS, namSinhHIS, matchType, matchReason, dec, loaiPhauThuat, tenDichVu, chanDoan, soTienThucThu });

    return {
      isDaMo: dec.daMo,
      isDaMoTruoc: dec.daMoTruoc,
      isChoMo: dec.choMo,
      capNhat: dec.data,
      found: true,
      matchType,
      matchReason,
      maHIS,
      hoTenHIS,
      namSinhHIS,
      cccdHIS: hisCccd,
      bhytHIS: hisBhyt,
      hasSurgery,
      ngayMo,
      khoaMo,
      chanDoan,
      bsDieutri,
      soTienThucThu,
      tenDichVu,
      loaiPhauThuat,
      chiTiet,
    };
  } catch (err: any) {
    console.error("HIS Connection Error:", err);
    return {
      found: false,
      error: `Lỗi kết nối HIS (${config.host}): ${err?.message || "Không xác định"}`,
    };
  } finally {
    if (pool) {
      try {
        await pool.close();
      } catch {}
    }
  }
}

/**
 * Chạy `fn` trên từng phần tử với tối đa `limit` tác vụ song song, giữ nguyên thứ tự kết quả.
 * Dùng cho đối chiếu HIS: tuần tự từng BN thì một đợt 100 ca mất vài phút, chạy song song
 * trên cùng một pool kết nối thì nhanh hơn nhiều mà không dội tải lên máy chủ HIS.
 */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Số BN tra cứu song song trong một lần đối chiếu (mỗi BN = 3 truy vấn HIS). */
const HIS_CHECK_CONCURRENCY = 6;

export async function batchCheckHISForPatients(
  coSoId: string,
  patients: Array<{
    id: string;
    hoTen: string;
    namSinh: number | string | null;
    cccd?: string | null;
    bhyt?: string | null;
    sdt?: string | null;
    buoiKham?: { ngayKham: Date | string } | null;
    nhom?: string | null;
    khuyenNghi?: string | null;
    ghiChuMat2?: string | null;
    daDon?: boolean;
    trangThaiDieuTri?: string | null;
    ngayMoThucTe?: Date | string | null;
  }>,
  monthStr?: string | null
) {
  const config = await getHisConfig(coSoId);
  const dbConfig: sql.config = {
    user: config.user,
    password: config.pass,
    server: config.host,
    port: config.port,
    database: config.dbName,
    options: { encrypt: true, trustServerCertificate: true },
    connectionTimeout: 5000,
    requestTimeout: 30000,
    pool: { max: HIS_CHECK_CONCURRENCY + 2, min: 0 },
  };

  let pool: sql.ConnectionPool | null = null;
  let results: any[] = [];
  try {
    pool = await new sql.ConnectionPool(dbConfig).connect();
    const prisma = getPrisma();
    const hisCols = await getQLyCapTheColumns(pool);
    const { tableName, cmndCol, sdtCol, addrCol } = hisCols;

    /* Mã thẻ BHYT nằm ở DuyetBHYT: tra MỘT lần cho cả đợt (một lượt quét bảng) thay vì quét lại cho từng BN
       (~0,26s/BN). Kết quả: 10 số cuối (mã số BHXH) → các mã BN HIS có thẻ đó. */
    const bnTheoThe = new Map<string, string[]>();
    if (!hisCols.bhytCol && hisCols.bhytDuyet) {
      const ds = Array.from(new Set(patients.map((x) => foldId((x.bhyt || "").toUpperCase().trim())).filter((d) => d.length >= 10).map((d) => d.slice(-10))));
      for (let i = 0; i < ds.length; i += 800) {
        const phan = ds.slice(i, i + 800);
        try {
          const rq = pool.request();
          phan.forEach((v, k) => rq.input(`t${k}`, sql.NVarChar, v));
          const res = await rq.query(
            `SELECT DISTINCT Mabenhnhan AS ma, RIGHT(SoBH, 10) AS duoi FROM DuyetBHYT WITH (NOLOCK) WHERE SoBH <> '' AND RIGHT(SoBH, 10) IN (${phan.map((_, k) => `@t${k}`).join(", ")})`
          );
          for (const row of res.recordset || []) {
            const duoi = String(row.duoi || "").trim();
            const ma = String(row.ma || "").trim();
            if (duoi && ma) bnTheoThe.set(duoi, [...(bnTheoThe.get(duoi) || []), ma]);
          }
        } catch (e) {
          console.error("[HIS] tra mã BHYT theo đợt lỗi:", e);
        }
      }
    }

    const cmndSelect = cmndCol ? `c.[${cmndCol}] as CMND,` : `NULL as CMND,`;
    const bhytSelect = `${bhytSqlExpr(hisCols) || "NULL"} as Sothe,`;
    // Kèm địa chỉ HIS để người dùng so với CSR khi xác nhận ca chỉ khớp tên + NS
    const sdtSelect =
      (sdtCol ? `c.[${sdtCol}] as Dienthoai,` : `NULL as Dienthoai,`) + (addrCol ? ` c.[${addrCol}] as DiaChiHIS,` : ` NULL as DiaChiHIS,`);

    const checkOne = async (p: (typeof patients)[number]): Promise<any> => {
      try {
        const hoTenClean = (p.hoTen || "").trim();
        const namSinhStr = String(p.namSinh || "").trim();
        const cccdClean = (p.cccd || "").trim();
        const cccdNorm = foldCccd(cccdClean);
        const cccdVars = cccdVariants(cccdClean);
        const sdtFold = foldPhone(p.sdt);
        const bhytClean = (p.bhyt || "").toUpperCase().trim();
        const bhytDigits = foldId(bhytClean);
        const bhytLast10 = bhytDigits.length >= 10 ? bhytDigits.slice(-10) : "";
        const mStr = monthStr || (p.buoiKham?.ngayKham ? new Date(p.buoiKham.ngayKham).toISOString().slice(0, 7) : null);

        const whereClauses: string[] = [];
        if (cmndCol) {
          whereClauses.push(`(c.[${cmndCol}] = @cccd AND @cccd <> '')`);
          if (cccdVars.length) whereClauses.push(`REPLACE(c.[${cmndCol}], ' ', '') IN (${cccdVars.map((_, i) => `@cv${i}`).join(", ")})`);
        }
        // BHYT: cột trong bảng BN → điều kiện cũ; DuyetBHYT → dùng kết quả đã tra sẵn cho cả đợt (tìm theo c.Ma, có chỉ mục)
        const maTheoThe = bhytLast10 ? (bnTheoThe.get(bhytLast10) || []).slice(0, 20) : [];
        if (hisCols.bhytCol) whereClauses.push(...bhytWhereSql(hisCols));
        else if (maTheoThe.length) whereClauses.push(`c.Ma IN (${maTheoThe.map((_, k) => `@bm${k}`).join(", ")})`);
        whereClauses.push(`(LOWER(LTRIM(RTRIM(c.Hoten))) = LOWER(@hoTen) AND c.Namsinh = @namSinh)`);

        const whereSql = whereClauses.join(" OR ");
        // Người khớp CCCD/BHYT lên đầu — tránh bị các BN trùng tên (nhiều lượt khám) đẩy ra khỏi TOP 5
        const idMatchSql = whereClauses.length > 1 ? whereClauses.slice(0, -1).join(" OR ") : "1 = 0";

        const query = `
          SELECT TOP 5
            c.Ma as maHIS, c.Hoten, c.Namsinh, ${cmndSelect} ${bhytSelect} ${sdtSelect}
            hsba.Ngayvao as ngayVao, hsba.Ngayra as ngayRa,
            hsba.Chandoan_Ravien as chanDoanRavien, hsba.Chandoan_Vaovien as chanDoanVaovien,
            bm.Ngay as ngayKham, bm.BsDieutri, bm.ChandoanChinh as chanDoanBM
          FROM [${tableName}] c WITH (NOLOCK)
          LEFT JOIN Noitru_HSBA hsba WITH (NOLOCK) ON c.Ma = hsba.MaBenhnhan
          LEFT JOIN BN_Master bm WITH (NOLOCK) ON c.Ma = bm.MaBN
          WHERE ${whereSql}
          ORDER BY CASE WHEN ${idMatchSql} THEN 0 ELSE 1 END, hsba.Ngayvao DESC, bm.Ngay DESC
        `;
        const req = pool!.request();
        req.input("cccd", sql.NVarChar, cccdClean);
        cccdVars.forEach((v, i) => req.input(`cv${i}`, sql.NVarChar, v));
        req.input("bhyt", sql.NVarChar, bhytClean);
        req.input("bhytLast10", sql.NVarChar, bhytLast10);
        maTheoThe.forEach((v, k) => req.input(`bm${k}`, sql.NVarChar, v));
        req.input("hoTen", sql.NVarChar, hoTenClean);
        req.input("namSinh", sql.NVarChar, namSinhStr);

        const res = await req.query(query);
        const rows = res.recordset;

        if (!rows || rows.length === 0) {
          return { id: p.id, hoTen: p.hoTen, found: false };
        }

        // Lọc qua danh sách ứng viên từ HIS để chọn người khớp chuẩn nhất & KHÔNG XUNG ĐỘT CCCD / BHYT
        let matchedRow: any = null;
        let matchType: "exact" | "partial" = "partial";
        let matchReason = "";
        let matchedByPhone = false;
        const biChan = maHisBiChan(p.ghiChuMat2);

        for (const r of rows) {
          const candidateCccd = foldCccd(r.CMND);
          const candidateBhytDigits = foldId(r.Sothe);
          const candidateBhytLast10 = candidateBhytDigits.length >= 10 ? candidateBhytDigits.slice(-10) : "";
          const candidateNameFold = foldName(r.Hoten);
          const candidateNamSinh = String(r.Namsinh || "").trim();

          // Kiểm tra xung đột thông tin định danh:
          // 1. Xung đột CCCD: cùng loại giấy tờ (đã bù số 0 đầu bị mất) mà khác số -> XUNG ĐỘT
          const hasCccdConflict = cccdConflict(cccdNorm, candidateCccd);

          // 2. Xung đột BHYT: nếu cả 2 bên đều có BHYT (>=10 số) mà 10 số cuối không giống nhau -> XUNG ĐỘT
          const hasBhytConflict = Boolean(
            bhytLast10.length >= 10 &&
            candidateBhytLast10.length >= 10 &&
            bhytLast10 !== candidateBhytLast10
          );

          if (biChan.has(String(r.maHIS || "").trim())) continue; // người dùng đã hủy liên kết nhầm với mã này
          const isNameYearMatch = Boolean(
            candidateNameFold && tenKhopHis(hoTenClean, r.Hoten) &&
            (namSinhStr === candidateNamSinh || !namSinhStr || !candidateNamSinh)
          );
          // Trùng Họ tên + Năm sinh + SĐT thì vẫn là cùng một người dù CCCD lệch — thường do gõ
          // thiếu/sai một số lúc khám tầm soát (CSR có ca CCCD 11 số, HIS đủ 12 số, cùng SĐT).
          const isPhoneMatch = Boolean(sdtFold && foldPhone(r.Dienthoai) === sdtFold);

          if (hasCccdConflict || hasBhytConflict) {
            // Loại bỏ ứng viên này vì trùng Tên + Năm sinh nhưng khác CCCD hoặc khác BHYT!
            continue;
          }

          const isCccdMatch = Boolean(cccdNorm.length >= 9 && candidateCccd === cccdNorm);
          const isBhytMatch = Boolean(bhytLast10.length >= 10 && candidateBhytLast10 === bhytLast10);

          if (isCccdMatch) {
            matchedRow = r;
            matchType = "exact";
            matchReason = "Khớp CCCD";
            break;
          }

          if (isBhytMatch) {
            matchedRow = r;
            matchType = "exact";
            matchReason = "Khớp mã BHYT";
            break;
          }

          if (isNameYearMatch && (!matchedRow || (isPhoneMatch && !matchedByPhone))) {
            matchedRow = r;
            matchedByPhone = isPhoneMatch;
            matchType = "partial";
            const isKhuyetCccd = !candidateCccd || candidateCccd.length < 9 || !cccdNorm || cccdNorm.length < 9;
            matchReason = isKhuyetCccd
              ? "Khuyết CCCD (Khớp Họ tên + Năm sinh)"
              : "Khớp Họ tên + Năm sinh";
          }
        }

        if (!matchedRow) {
          return { id: p.id, hoTen: p.hoTen, found: false };
        }

        const maHIS = String(matchedRow.maHIS || "").trim();
        const hoTenHIS = String(matchedRow.Hoten || "").trim();
        const namSinhHIS = String(matchedRow.Namsinh || "").trim();
        const hisCccd = String(matchedRow.CMND || "").trim();
        const hisBhyt = String(matchedRow.Sothe || "").trim();

        // Thực thu (bỏ phiếu hủy), tên DV phẫu thuật, và tình trạng mổ / nhập viện so với ngày khám — chạy song song
        const [soTienThucThu, surgDetailMoiNhat, care, lichSuMo] = await Promise.all([
          fetchHisRevenue(pool!, maHIS),
          fetchHisSurgeryDetail(pool!, maHIS),
          fetchHisCareStatus(pool!, maHIS, ngayKhamVN(p.buoiKham?.ngayKham)),
          fetchHisLichSuMo(pool!, maHIS).catch(() => [] as LanMoHis[]),
        ]);

        const targetRow = matchedRow;
        const dec = hisCareDecision(p, care);
        // Chẩn đoán + dịch vụ phải thuộc ĐÚNG ca mổ được ghi (dec.ngayMo), không phải ca mới nhất —
        // BN mổ 2 mắt trước đây bị ghép ngày mổ mắt 1 với chẩn đoán / dịch vụ của mắt 2.
        // Driver đọc datetime HIS như UTC nên toISOString() ra đúng giờ HIS lưu.
        const ngayCaMo = dec.ngayMo ? dec.ngayMo.toISOString().slice(0, 10) : null;
        const gioCaMo = dec.ngayMo ? dec.ngayMo.toISOString().slice(0, 16).replace("T", " ") : null;
        const caMo = (gioCaMo && lichSuMo.find((l) => l.gioMo === gioCaMo)) || (ngayCaMo ? lichSuMo.find((l) => l.gioMo.startsWith(ngayCaMo)) : undefined);
        const surgDetail = caMo?.phauThuat
          ? { ...surgDetailMoiNhat, hasSurgery: true, ngayMo: null, tenDichVu: caMo.phauThuat, loaiPhauThuat: phanLoaiPT(caMo.phauThuat) }
          : surgDetailMoiNhat;
        const chanDoan = caMo?.chanDoan || targetRow.chanDoanRavien || targetRow.chanDoanVaovien || targetRow.chanDoanBM || null;
        const hasSurgery = dec.daMo || dec.daMoTruoc;
        const chiTiet = buildHisChiTiet({
          hoTenHIS, maHIS, namSinhHIS, matchType, matchReason, dec, chanDoan, soTienThucThu,
          loaiPhauThuat: surgDetail?.loaiPhauThuat || null,
          tenDichVu: surgDetail?.tenDichVu || null,
        });

        // Cập nhật DB: mã HIS luôn ghi.
        // CHỈ tự động nâng lên "Đã mổ" khi matchType === "exact" (Khớp CCCD / BHYT)!
        // Nếu là partial (khuyết CCCD) -> KHÔNG tự động nâng lên "Đã mổ", chỉ lưu mã HIS và ghi chú để người dùng xác nhận thủ công!
        const updateData: any = { maBNHIS: maHIS };
        /* CSR đang ghi "Đã mổ" (thường do lần đối chiếu / liên kết cũ) nhưng HIS — đã khớp CCCD/BHYT — không có ca mổ
           nào từ ngày khám, cũng không chờ mổ → HIS là nguồn chuẩn: trả hồ sơ về chưa mổ để Tiến độ khớp HIS.
           Không đụng ca người dùng đã xác nhận tay. */
        const csrGhiDaMo = p.trangThaiDieuTri === "Đã mổ" || (p as Record<string, unknown>).trangThai === "DaMoHauPhau";
        const xacNhanTay = /Đã xác nhận|Xác nhận thủ công/.test(p.ghiChuMat2 || "");
        let traVeChuaMo = matchType === "exact" && csrGhiDaMo && !xacNhanTay && !dec.daMo && !dec.daMoTruoc && !dec.choMo;
        if (traVeChuaMo) {
          // Dữ liệu cũ chưa có dòng xác nhận: người dùng từng tự sửa trạng thái / ngày mổ → coi là đánh dấu tay, giữ nguyên
          const suaTay = await prisma.auditLog.findFirst({
            where: {
              bang: "HoSoBenhNhan",
              banGhiId: p.id,
              OR: [{ thayDoi: { contains: "ngayMoThucTe" } }, { thayDoi: { contains: "trangThaiDieuTri" } }],
            },
            select: { id: true },
          }).catch(() => ({ id: 0 }));
          if (suaTay) traVeChuaMo = false;
        }
        if (matchType === "exact") {
          Object.assign(updateData, dec.data);
          // Khớp chắc chắn (CCCD / mã thẻ BHYT) mà CSR chưa có CCCD → lấy CCCD từ HIS
          const cccdHis = !foldId(p.cccd) ? cccdDeDien(hisCccd) : null;
          if (cccdHis) updateData.cccd = cccdHis;
          if (traVeChuaMo) {
            updateData.ngayMoThucTe = null;
            updateData.trangThaiDieuTri = null;
            updateData.trangThai = dec.denVien ? "DaDonVien" : p.nhom === "B" ? "NhomB" : "NhomA";
          }
        } else {
          if (dec.denVien) updateData.daDon = true;
        }
        if (soTienThucThu != null && soTienThucThu > 0) {
          updateData.soTienThucThu = soTienThucThu;
        }
        if (chiTiet) {
          updateData.ghiChuMat2 = appendHisNote(
            p.ghiChuMat2,
            traVeChuaMo ? `${chiTiet}
• CSR từng ghi "Đã mổ" nhưng HIS không có ca mổ — đã chuyển về chưa mổ` : chiTiet
          );
        }

        /* Chỉ ghi DB khi kết quả đối chiếu thật sự khác dữ liệu đang lưu: phần lớn lần đối chiếu lại không đổi gì,
           mà mỗi lần ghi lên DB cloud mất ~0,2–0,3s (trước đây 2 lần ghi tuần tự cho MỌI bệnh nhân).
           KHÔNG xoá nhật ký cuộc gọi ở đây — xem lịch sử: LIKE '[⚡ Đối chiếu HIS]%' từng xoá nhầm cuộc gọi. */
        const cu = p as unknown as Record<string, unknown>;
        const giong = (a: unknown, b: unknown) => {
          if ((a == null || a === "") && (b == null || b === "")) return true;
          if (a instanceof Date || b instanceof Date) return a != null && b != null && new Date(a as Date).getTime() === new Date(b as Date).getTime();
          if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
          return String(a).trim() === String(b).trim();
        };
        const coThayDoi = Object.keys(updateData).some((k) => !giong(updateData[k], cu[k]));
        if (coThayDoi) {
          await Promise.all([
            prisma.hoSoBenhNhan.update({ where: { id: p.id }, data: updateData }),
            prisma.syncQueue.create({ data: { hoSoId: p.id } }).catch(() => {}),
          ]);
        }

        const duocTinh = matchType === "exact" || isReportValidSurgery({ ...p, ...updateData });
        const canXacNhan = (dec.daMo || dec.daMoTruoc) && !duocTinh;
        // Chỉ ca cần xác nhận mới tra thêm giờ / phòng mổ / BS / đối tượng (ít ca, 1 truy vấn nhỏ)
        const ctMo = canXacNhan ? await fetchHisCaMoChiTiet(pool!, maHIS, dec.ngayMo) : null;
        return {
          id: p.id, hoTen: p.hoTen, found: true, matchType, matchReason, maHIS, cccdHIS: hisCccd, bhytHIS: hisBhyt,
          // Ca mổ SAU ngày khám (tính tiến độ CSR) tách khỏi ca mổ TRƯỚC đó; chờ mổ = nhập viện / có DV PT, chưa vào sổ mổ
          hasSurgery,
          // Chỉ khớp Họ tên + Năm sinh thì KHÔNG tự ghi "Đã mổ" (xem trên) → đếm riêng là cần xác nhận,
          // để số "mổ" của lần đối chiếu khớp với cột Tiến độ mổ
          // Cùng quy tắc với cột "Tiến độ mổ" (isReportValidSurgery): ca chỉ khớp tên + NS chỉ tính khi
          // người dùng đã bấm xác nhận — trạng thái "Đã mổ" do bản đối chiếu cũ tự đánh thì chưa tính
          isDaMo: dec.daMo && duocTinh,
          isDaMoTruoc: dec.daMoTruoc && duocTinh,
          isCanXacNhan: (dec.daMo || dec.daMoTruoc) && !duocTinh,
          // Đủ thông tin hai phía để người dùng so và xác nhận ngay trong bảng tiến trình đối chiếu
          xacNhan:
            (dec.daMo || dec.daMoTruoc) && !duocTinh
              ? {
                  hoSoId: p.id,
                  maBN: (p as Record<string, unknown>).maBN ?? null,
                  ngayKham: p.buoiKham?.ngayKham ?? null,
                  diaDiem: ((p.buoiKham as Record<string, unknown> | null | undefined)?.diaDiem as string) ?? null,
                  ngayMo: dec.ngayMo ? dec.ngayMo.toISOString() : null,
                  tenDichVu: surgDetail?.tenDichVu || null,
                  loaiPT: surgDetail?.loaiPhauThuat || null,
                  hisCt: {
                    ...ctMo,
                    bsDieuTri: ctMo?.bsDieuTri || null,
                    chanDoan: chanDoan || null,
                    matMo: matMoTuChanDoan(chanDoan) || null,
                    soTienThucThu: soTienThucThu ?? null,
                  },
                  csrCt: csrCtXacNhan(p as unknown as Record<string, unknown>),
                  csr: {
                    hoTen: p.hoTen,
                    namSinh: p.namSinh,
                    ngaySinh: (p as Record<string, unknown>).ngaySinh ?? null,
                    cccd: p.cccd || null,
                    bhyt: p.bhyt || null,
                    sdt: (p as Record<string, unknown>).sdt ?? null,
                    diaChi: ((p as Record<string, unknown>).diaChi as string) ?? null,
                  },
                  his: {
                    maHIS, hoTen: hoTenHIS, namSinh: namSinhHIS, cccd: hisCccd || null, bhyt: hisBhyt || null,
                    sdt: String(matchedRow.Dienthoai || "").trim() || null,
                    diaChi: String(matchedRow.DiaChiHIS || "").trim() || null,
                  },
                }
              : undefined,
          isChoMo: dec.choMo, chiTiet,
        };
      } catch (e: any) {
        return { id: p.id, hoTen: p.hoTen, found: false, error: e?.message || "Lỗi khi tra cứu BN này" };
      }
    };

    results = await mapLimit(patients, HIS_CHECK_CONCURRENCY, checkOne);
    triggerSync();
  } catch (err: any) {
    console.error("Batch HIS Connection Error:", err);
    throw new Error(`Lỗi kết nối HIS (${config.host}): ${err?.message || "Không xác định"}`);
  } finally {
    if (pool) {
      try { await pool.close(); } catch {}
    }
  }
  clearPhacoCache(coSoId);
  // Tính lại Mắt 2 ngay để trang nạp lại sau đối chiếu có số liệu, không phải chờ HIS lần nữa
  void fetchPhaco2LanPatientIds(undefined, coSoId, 0).catch(() => {});
  return results;
}

// Tìm kiếm thủ công trong HIS theo từ khoá (họ tên / CCCD / mã thẻ BHYT / mã HIS)
export async function searchHIS(coSoId: string, keyword: string) {
  const kw = (keyword || "").trim();
  if (!kw) return [];
  const config = await getHisConfig(coSoId);
  const dbConfig: sql.config = {
    user: config.user,
    password: config.pass,
    server: config.host,
    port: config.port,
    database: config.dbName,
    options: { encrypt: true, trustServerCertificate: true },
    connectionTimeout: 5000,
    requestTimeout: 20000,
  };

  let pool: sql.ConnectionPool | null = null;
  try {
    pool = await new sql.ConnectionPool(dbConfig).connect();
    const hisCols = await getQLyCapTheColumns(pool);
    const { tableName, cmndCol, addrCol, sdtCol } = hisCols;
    const cmndSelect = cmndCol ? `c.[${cmndCol}] as cccd,` : `NULL as cccd,`;
    const bhytSelect = `${bhytSqlExpr(hisCols) || "NULL"} as bhyt,`;
    const sdtSelect = sdtCol ? `c.[${sdtCol}] as sdt,` : `NULL as sdt,`;
    const addrSelect = addrCol ? `c.[${addrCol}] as diaChi,` : `NULL as diaChi,`;

    const whereClauses = [`LOWER(c.Hoten) LIKE LOWER(@kw)`];
    if (cmndCol) whereClauses.push(`c.[${cmndCol}] LIKE @kw`);
    // Gõ đủ 12 số CCCD vẫn ra người mà HIS lưu mất số 0 đầu
    const kwCccd = /^\d{10,12}$/.test(kw) ? cccdVariants(kw) : [];
    if (cmndCol && kwCccd.length) whereClauses.push(`REPLACE(c.[${cmndCol}], ' ', '') IN (${kwCccd.map((_, i) => `@cv${i}`).join(", ")})`);
    if (hisCols.bhytCol) whereClauses.push(`c.[${hisCols.bhytCol}] LIKE @kw`);
    else if (hisCols.bhytDuyet) whereClauses.push(`c.Ma IN (SELECT d.Mabenhnhan FROM DuyetBHYT d WITH (NOLOCK) WHERE d.SoBH LIKE @kw)`);
    whereClauses.push(`c.Ma = @kwRaw`);
    const whereSql = whereClauses.join(" OR ");

    const req = pool.request();
    req.input("kw", sql.NVarChar, `%${kw}%`);
    req.input("kwRaw", sql.NVarChar, kw);
    kwCccd.forEach((v, i) => req.input(`cv${i}`, sql.NVarChar, v));

    const query = `
      SELECT TOP 30
        c.Ma as maHIS,
        c.Hoten as hoTen,
        c.Namsinh as namSinh,
        ${cmndSelect}
        ${bhytSelect}
        ${sdtSelect}
        ${addrSelect}
        hsba.Ngayvao as ngayVao,
        hsba.Ngayra as ngayRa,
        hsba.Chandoan_Ravien as chanDoanRavien,
        hsba.Chandoan_Vaovien as chanDoanVaovien,
        bm.Ngay as ngayKham,
        bm.BsDieutri as bsDieuTri,
        bm.ChandoanChinh as chanDoanBM,
        (
          SELECT ISNULL(SUM(ISNULL(TRY_CAST(pt.Thucthu AS bigint), 0)), 0)
          FROM PhieuthuDichvu pt WITH (NOLOCK)
          WHERE pt.Mabenhnhan = c.Ma
            AND NOT (CAST(pt.Trangthai AS nvarchar(50)) IN (N'Đã_Hủy', N'Đã hủy', '2'))
        ) as tongThucThu
      FROM [${tableName}] c WITH (NOLOCK)
      LEFT JOIN Noitru_HSBA hsba WITH (NOLOCK) ON c.Ma = hsba.MaBenhnhan
      LEFT JOIN BN_Master bm WITH (NOLOCK) ON c.Ma = bm.MaBN
      WHERE ${whereSql}
      ORDER BY hsba.Ngayvao DESC, bm.Ngay DESC
    `;

    const res = await req.query(query);
    const rows = res.recordset || [];

    const mapped = [];
    for (const r of rows) {
      const maHIS = String(r.maHIS || "").trim();
      const revVal = await fetchHisRevenue(pool, maHIS);
      const surgDetail = await fetchHisSurgeryDetail(pool, maHIS);

      const ngayMoRaw = surgDetail?.ngayMo || r.ngayVao || r.ngayRa || r.ngayKham;
      const ngayMo = ngayMoRaw ? new Date(ngayMoRaw).toISOString() : null;
      const ngayKham = r.ngayKham ? new Date(r.ngayKham).toISOString() : null;
      const chanDoan = r.chanDoanRavien || r.chanDoanVaovien || r.chanDoanBM || "";
      const soTienThucThu = revVal || (r.tongThucThu != null && Number(r.tongThucThu) > 0 ? Number(r.tongThucThu) : null);
      const hasSurgery = Boolean(surgDetail?.hasSurgery || r.ngayVao || r.ngayRa || (soTienThucThu != null && soTienThucThu > 0));

      mapped.push({
        maHIS,
        hoTen: String(r.hoTen || "").trim(),
        namSinh: String(r.namSinh || "").trim(),
        cccd: String(r.cccd || "").trim(),
        bhyt: String(r.bhyt || "").trim(),
        sdt: String(r.sdt || "").trim(),
        diaChi: String(r.diaChi || "").trim(),
        ngayMo,
        ngayKham,
        khoaMo: "KMTH",
        chanDoan,
        bsDieuTri: r.bsDieuTri || "",
        soTienThucThu,
        tenDichVu: surgDetail?.tenDichVu || null,
        loaiPhauThuat: surgDetail?.loaiPhauThuat || null,
        hasSurgery,
      });
    }
    return mapped;
  } catch (err: any) {
    console.error("HIS Search Error:", err);
    throw new Error(`Lỗi tìm kiếm HIS (${config.host}): ${err?.message || "Không xác định"}`);
  } finally {
    if (pool) {
      try { await pool.close(); } catch {}
    }
  }
}

/** Ngày sinh HIS tách 3 cột (ngày, tháng, năm) → "dd/mm/yyyy"; thiếu ngày/tháng thì "". */
function hisNgaySinh(ngay: unknown, thang: unknown, nam: unknown): string {
  const d = parseInt(String(ngay ?? ""), 10);
  const m = parseInt(String(thang ?? ""), 10);
  const y = parseInt(String(nam ?? ""), 10);
  if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12 && y > 1900)) return "";
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
}

/** Nhóm phẫu thuật hiển thị từ tên dịch vụ HIS. */
function phanLoaiPT(ten: string): string {
  if (/phaco/i.test(ten)) return "Phaco";
  if (/mộng/i.test(ten)) return "Mộng thịt";
  if (/quặm/i.test(ten)) return "Quặm";
  if (/lác/i.test(ten)) return "Lác";
  if (/thủy tinh|thuỷ tinh/i.test(ten)) return "Đục TTT";
  return "Phẫu thuật";
}

export async function getHISSurgeryList(
  coSoId: string,
  monthStrOrOpts?: string | null | { month?: string | null; date?: string | null },
  dateStrParam?: string | null
) {
  let monthStr: string | null = null;
  let dateStr: string | null = null;
  if (typeof monthStrOrOpts === "object" && monthStrOrOpts !== null) {
    monthStr = monthStrOrOpts.month || null;
    dateStr = monthStrOrOpts.date || null;
  } else {
    monthStr = monthStrOrOpts || null;
    dateStr = dateStrParam || null;
  }

  const config = await getHisConfig(coSoId);
  const dbConfig: sql.config = {
    user: config.user,
    password: config.pass,
    server: config.host,
    port: config.port,
    database: config.dbName,
    options: { encrypt: true, trustServerCertificate: true },
    connectionTimeout: 5000,
    requestTimeout: 20000,
  };

  let pool: sql.ConnectionPool | null = null;
  try {
    pool = await new sql.ConnectionPool(dbConfig).connect();
    const hisCols = await getQLyCapTheColumns(pool);
    const { tableName, cmndCol, sdtCol, addrCol, ngaySinhCol, thangSinhCol } = hisCols;
    const cmndSelect = cmndCol ? `c.[${cmndCol}] as cccd,` : `NULL as cccd,`;
    const bhytSelect = `${bhytSqlExpr(hisCols) || "NULL"} as bhyt,`;
    // Địa chỉ + ngày/tháng sinh: để người dùng so từng trường HIS ↔ CSR trước khi xác nhận
    const sdtSelect =
      (sdtCol ? `c.[${sdtCol}] as sdt,` : `NULL as sdt,`) +
      (addrCol ? ` c.[${addrCol}] as diaChi,` : ` NULL as diaChi,`) +
      (ngaySinhCol ? ` c.[${ngaySinhCol}] as ngaySinhNgay,` : ` NULL as ngaySinhNgay,`) +
      (thangSinhCol ? ` c.[${thangSinhCol}] as ngaySinhThang,` : ` NULL as ngaySinhThang,`);

    let monthFilter = "";
    const req = pool.request();
    if (dateStr) {
      req.input("exactDate", sql.VarChar, dateStr.slice(0, 10));
      monthFilter = " AND CONVERT(VARCHAR(10), mo.Ngaymo, 120) = @exactDate";
    } else if (monthStr) {
      const parts = monthStr.split(/[-/]/);
      let targetYear = "", targetMonth = "";
      if (parts[0].length === 4) { targetYear = parts[0]; targetMonth = parts[1]; }
      else if (parts[1]?.length === 4) { targetYear = parts[1]; targetMonth = parts[0]; }
      if (targetYear && targetMonth) {
        req.input("yr", sql.Int, parseInt(targetYear, 10));
        req.input("mo", sql.Int, parseInt(targetMonth, 10));
        monthFilter = " AND YEAR(mo.Ngaymo) = @yr AND MONTH(mo.Ngaymo) = @mo";
      }
    }

    const query = `
      SELECT TOP 500
        mo.ID as moId,
        c.Ma as maHIS,
        c.Hoten as hoTen,
        c.Namsinh as namSinh,
        ${cmndSelect}
        ${bhytSelect}
        ${sdtSelect}
        mo.Ngaymo as ngayMo,
        -- Giờ treo tường đúng như HIS lưu. Driver đọc cột datetime theo UTC nên
        -- new Date(ngayMo) bị lệch +7h ở VN, khiến ca 9/9 17:15 hiện thành 10/9 00:15
        -- trong khi bộ lọc theo ngày lại chạy trên giá trị gốc -> quét ngày và quét
        -- tháng ra kết quả khác nhau.
        CONVERT(VARCHAR(19), mo.Ngaymo, 120) as ngayMoLocal,
        mo.Khoa as khoaMo,
        mo.Phongmo as phongMo,
        hsba.Chandoan_Ravien as chanDoanRavien,
        hsba.Chandoan_Vaovien as chanDoanVaovien,
        COALESCE(NULLIF(bm.BsDieutri, ''), (SELECT TOP 1 b2.BsDieutri FROM BN_Master b2 WITH (NOLOCK) WHERE b2.MaBN = c.Ma AND b2.BsDieutri <> '' ORDER BY ABS(DATEDIFF(day, b2.Ngay, mo.Ngaymo)))) as bsDieuTri,
        -- Đối tượng (BHYT / DV) của lượt khám gần ngày mổ nhất — join bm theo đúng giờ hiếm khi khớp
        (SELECT TOP 1 b2.Doituong FROM BN_Master b2 WITH (NOLOCK) WHERE b2.MaBN = c.Ma ORDER BY ABS(DATEDIFF(day, b2.Ngay, mo.Ngaymo))) as doiTuong,
        bm.ChandoanChinh as chanDoanBM
      FROM QLyPhongMo mo
      JOIN [${tableName}] c ON mo.MaBenhnhan = c.Ma
      LEFT JOIN Noitru_HSBA hsba ON c.Ma = hsba.MaBenhnhan AND (mo.MaBenhAn = hsba.SoBenhAn OR mo.Ngaymo BETWEEN hsba.Ngayvao AND hsba.Ngayra)
      LEFT JOIN BN_Master bm ON c.Ma = bm.MaBN AND (mo.Ngaymo = bm.Ngay OR hsba.Ngayvao = bm.Ngay)
      WHERE mo.Ngaymo IS NOT NULL ${monthFilter}
      ORDER BY mo.Ngaymo DESC
    `;

    const res = await req.query(query);
    const rows = res.recordset || [];
    // BS điều trị HIS lưu mã nhân sự (vd. "BTNV5") → đổi sang họ tên để người xác nhận đọc được
    const tenBs = await tenNhanSuHis(pool, rows.map((r) => r.bsDieuTri));
    rows.forEach((r) => { const ma = String(r.bsDieuTri || "").trim(); if (ma && tenBs.has(ma)) r.bsDieuTri = tenBs.get(ma); });

    /* "Chờ mổ" (chỉ khi xem theo 1 ngày): BN nhập viện / có DV phẫu thuật trong ngày mà phòng mổ chưa
       ghi sổ (không có ca nào trong QLyPhongMo từ ngày đó trở đi). Sổ phòng mổ thường ghi sau khi mổ
       xong, nên buổi sáng tab "Mổ trong ngày" trống trơn dù BN đã vào viện. */
    let choMoRows: any[] = [];
    if (dateStr) {
      try {
        const pReq = pool.request();
        pReq.input("ngay", sql.VarChar, dateStr.slice(0, 10));
        const pRes = await pReq.query(`
          DECLARE @d DATE = CAST(@ngay AS DATE);
          WITH nv AS (
            SELECT MaBenhnhan AS ma, MIN(Ngayvao) AS t FROM Noitru_HSBA WITH (NOLOCK)
            WHERE Ngayvao >= @d AND Ngayvao < DATEADD(day, 1, @d)
            GROUP BY MaBenhnhan
          ), pt AS (
            SELECT dv.MaBN AS ma, MIN(dv.Ngaylap) AS t, MAX(dm.Ten) AS ten
            FROM BN_CTDichvu dv WITH (NOLOCK)
            JOIN DMDichvuCM dm WITH (NOLOCK) ON dv.MaDV = dm.Ma
            WHERE (dv.Nhom = 'PT' OR dv.MaDV LIKE 'PT.%') AND dv.Ngaylap >= @d AND dv.Ngaylap < DATEADD(day, 1, @d)
            GROUP BY dv.MaBN
          ), x AS (
            SELECT COALESCE(nv.ma, pt.ma) AS ma, nv.t AS nhapVien, pt.t AS ngayPT, pt.ten AS tenDV
            FROM nv FULL OUTER JOIN pt ON pt.ma = nv.ma
          )
          SELECT TOP 300
            x.ma AS maHIS,
            c.Hoten AS hoTen,
            c.Namsinh AS namSinh,
            ${cmndSelect}
            ${bhytSelect}
            ${sdtSelect}
            x.nhapVien,
            x.tenDV,
            COALESCE(x.nhapVien, x.ngayPT) AS ngayMo,
            CONVERT(VARCHAR(19), COALESCE(x.nhapVien, x.ngayPT), 120) AS ngayMoLocal,
            hs.Chandoan_Vaovien AS chanDoanVaovien
          FROM x
          JOIN [${tableName}] c ON c.Ma = x.ma
          OUTER APPLY (
            SELECT TOP 1 h.Chandoan_Vaovien FROM Noitru_HSBA h WITH (NOLOCK)
            WHERE h.MaBenhnhan = x.ma ORDER BY h.Ngayvao DESC
          ) hs
          WHERE NOT EXISTS (SELECT 1 FROM QLyPhongMo mo WITH (NOLOCK) WHERE mo.MaBenhnhan = x.ma AND mo.Ngaymo >= @d)
          ORDER BY COALESCE(x.nhapVien, x.ngayPT)
        `);
        choMoRows = pRes.recordset || [];
      } catch (choMoErr) {
        // Phụ trợ — lỗi thì vẫn trả danh sách ca mổ
        console.warn("Lỗi lấy danh sách chờ mổ:", choMoErr);
      }
    }

    // Query dịch vụ phẫu thuật hàng loạt từ BN_CTDichvu + DMDichvuCM cho các bệnh nhân có trong danh sách
    const uniqueMa = Array.from(new Set([...rows, ...choMoRows].map((r) => String(r.maHIS || "").trim()).filter(Boolean)));
    const serviceMap = new Map<string, Array<{ ngayLap: Date; tenDichVu: string; loaiPT: string }>>();

    for (let i = 0; i < uniqueMa.length; i += 80) {
      const chunk = uniqueMa.slice(i, i + 80);
      const svcReq = pool.request();
      const params = chunk.map((m, idx) => {
        svcReq.input(`m${idx}`, sql.NVarChar, m);
        return `@m${idx}`;
      });

      try {
        const svcRes = await svcReq.query(`
          SELECT 
            dv.MaBN,
            dv.Ngaylap,
            dm.Ten as tenDichVu
          FROM BN_CTDichvu dv WITH (NOLOCK)
          JOIN DMDichvuCM dm WITH (NOLOCK) ON dv.MaDV = dm.Ma
          WHERE dv.MaBN IN (${params.join(",")})
            AND (dv.Nhom = 'PT' OR dv.MaDV LIKE 'PT.%' OR LOWER(dm.Ten) LIKE '%phaco%')
          ORDER BY dv.Ngaylap DESC
        `);

        for (const s of svcRes.recordset || []) {
          const ma = String(s.MaBN || "").trim();
          if (!serviceMap.has(ma)) serviceMap.set(ma, []);
          const ten = String(s.tenDichVu || "").trim();
          const loaiPT = phanLoaiPT(ten);

          serviceMap.get(ma)!.push({
            ngayLap: s.Ngaylap,
            tenDichVu: ten,
            loaiPT,
          });
        }
      } catch (svcErr) {
        console.warn("Lỗi lấy chi tiết dịch vụ PT từ BN_CTDichvu:", svcErr);
      }
    }

    // Tính toán thứ tự lần mổ (Mắt 1 vs Mắt 2) cho từng bệnh nhân
    // Nhóm theo MaBenhnhan và sắp xếp theo ngày mổ tăng dần
    /* Lần mổ phải tính trên TOÀN BỘ lịch sử của bệnh nhân, không chỉ các dòng
       nằm trong kỳ đang lọc. Trước đây nhóm theo `rows` nên quét theo 1 ngày thì
       ca mổ mắt trước đó (tháng trước) không có mặt → mọi ca đều ra "Mắt 1". */
    const historyMap = new Map<string, string[]>();
    for (let i = 0; i < uniqueMa.length; i += 80) {
      const chunk = uniqueMa.slice(i, i + 80);
      const hReq = pool.request();
      const hParams = chunk.map((m, idx) => {
        hReq.input(`h${idx}`, sql.NVarChar, m);
        return `@h${idx}`;
      });
      try {
        const hRes = await hReq.query(`
          SELECT mo.MaBenhnhan as ma, CONVERT(VARCHAR(19), mo.Ngaymo, 120) as t
          FROM QLyPhongMo mo WITH (NOLOCK)
          WHERE mo.Ngaymo IS NOT NULL AND mo.MaBenhnhan IN (${hParams.join(",")})
          ORDER BY mo.Ngaymo ASC
        `);
        for (const h of hRes.recordset || []) {
          const ma = String(h.ma || "").trim();
          if (!historyMap.has(ma)) historyMap.set(ma, []);
          historyMap.get(ma)!.push(String(h.t || ""));
        }
      } catch (histErr) {
        console.warn("Lỗi lấy lịch sử mổ để tính Mắt 1/Mắt 2:", histErr);
      }
    }

    const surgeryOrderMap = new Map<object, { lanMo: number; isMat2: boolean }>();
    rows.forEach((r) => {
      const ma = String(r.maHIS || "").trim();
      const t = String(r.ngayMoLocal || "");
      const hist = historyMap.get(ma) || [];
      // So sánh chuỗi "YYYY-MM-DD HH:mm:ss" — thứ tự chuỗi trùng thứ tự thời gian.
      let idx = hist.indexOf(t);
      if (idx < 0) idx = hist.filter((x) => x && t && x < t).length;
      const lanMo = idx + 1;
      surgeryOrderMap.set(r, { lanMo, isMat2: lanMo >= 2 });
    });

    const toRow = (r: any, orderInfo: { lanMo: number; isMat2: boolean }) => {
      const cd = (r.chanDoanRavien || r.chanDoanVaovien || r.chanDoanBM || "").trim();
      const matMo = matMoTuChanDoan(cd);

      const ma = String(r.maHIS || "").trim();
      const svcs = serviceMap.get(ma) || [];
      let matchedSvc = null;
      if (svcs.length > 0) {
        const moTime = r.ngayMo ? new Date(r.ngayMo).getTime() : 0;
        matchedSvc = svcs.find((s) => {
          const sTime = s.ngayLap ? new Date(s.ngayLap).getTime() : 0;
          return Math.abs(moTime - sTime) <= 86400000;
        }) || svcs[0];
      }

      return {
        moId: r.moId,
        maHIS: ma,
        hoTen: String(r.hoTen || "").trim(),
        namSinh: String(r.namSinh || "").trim(),
        cccd: String(r.cccd || "").trim(),
        bhyt: String(r.bhyt || "").trim(),
        sdt: String(r.sdt || "").trim(),
        diaChi: String(r.diaChi || "").trim(),
        /** "dd/mm/yyyy" khi HIS có ngày + tháng sinh, ngược lại để trống (chỉ có năm sinh) */
        ngaySinh: hisNgaySinh(r.ngaySinhNgay, r.ngaySinhThang, r.namSinh),
        ngayMo: r.ngayMo ? new Date(r.ngayMo).toISOString() : null,
        /** "YYYY-MM-DD HH:mm:ss" đúng giờ HIS lưu — dùng cái này để hiển thị,
         *  `ngayMo` (ISO) chỉ giữ lại cho code cũ còn tham chiếu. */
        ngayMoLocal: r.ngayMoLocal ? String(r.ngayMoLocal) : null,
        khoaMo: r.khoaMo || "KMTH",
        phongMo: r.phongMo || "",
        chanDoan: cd,
        matMo,
        tenDichVu: r.tenDV ? String(r.tenDV).trim() : matchedSvc ? matchedSvc.tenDichVu : r.choMo ? "" : "Phẫu thuật mắt",
        loaiPT: r.tenDV ? phanLoaiPT(String(r.tenDV)) : matchedSvc ? matchedSvc.loaiPT : r.choMo ? "" : "Phẫu thuật",
        bsDieuTri: r.bsDieuTri || "",
        /** Đối tượng lượt khám HIS (BHYT / DV / CLS) */
        doiTuong: r.doiTuong ? String(r.doiTuong).trim() : "",
        lanMo: orderInfo.lanMo,
        isMat2: orderInfo.isMat2,
        /** Nhập viện / có DV phẫu thuật nhưng chưa có trong sổ phòng mổ — `ngayMoLocal` khi đó là giờ nhập viện / chỉ định */
        choMo: Boolean(r.choMo),
        daNhapVien: Boolean(r.nhapVien),
      };
    };

    const caMo = rows.map((r: any) => toRow(r, surgeryOrderMap.get(r) || { lanMo: 1, isMat2: false }));
    // Chờ mổ: mọi ca trong sổ phòng mổ của BN đều trước ngày đang xem → lần mổ sắp tới = số ca cũ + 1
    const choMo = choMoRows.map((r: any) => {
      const soCaCu = (historyMap.get(String(r.maHIS || "").trim()) || []).length;
      return toRow({ ...r, choMo: true }, { lanMo: soCaCu + 1, isMat2: soCaCu >= 1 });
    });
    return [...caMo, ...choMo];
  } catch (err: any) {
    console.error("HIS Surgery List Error:", err);
    throw new Error(`Lỗi lấy danh sách mổ HIS (${config.host}): ${err?.message || "Không xác định"}`);
  } finally {
    if (pool) {
      try { await pool.close(); } catch {}
    }
  }
}

export async function fetchHisDoctorsFromCoSo(coSoId: string): Promise<{ ma: string; ten: string; coSoId: string }[]> {
  if (isHisDown(coSoId)) return [];
  const config = await getHisConfigOrNull(coSoId);
  if (!config) return [];
  const dbConfig: sql.config = {
    user: config.user,
    password: config.pass,
    server: config.host,
    port: config.port,
    database: config.dbName,
    options: { encrypt: true, trustServerCertificate: true },
    connectionTimeout: 4000,
    requestTimeout: 8000,
  };

  let pool: sql.ConnectionPool | null = null;
  try {
    pool = await new sql.ConnectionPool(dbConfig).connect();
    const query = `
      SELECT DISTINCT 
        Ma as ma,
        LTRIM(RTRIM(Ten)) as ten
      FROM DMNhanSu
      WHERE (
        Loai = N'Bác_Sĩ' OR Loai = N'Bác Sĩ' OR Loai LIKE N'%Bác%Sĩ%'
        OR Chucvu LIKE N'%Bác%Sĩ%' OR Chuyenmon LIKE N'%Bác%Sĩ%'
      )
      AND Ten IS NOT NULL
      AND LTRIM(RTRIM(Ten)) <> ''
    `;
    const res = await pool.query(query);
    const rows = res.recordset || [];
    return rows
      .map((r: any) => ({
        ma: String(r.ma || "").trim(),
        ten: String(r.ten || "").trim(),
        coSoId,
      }))
      .filter((d) => d.ten.length > 0);
  } catch (err: any) {
    markHisDown(coSoId, err);
    return [];
  } finally {
    if (pool) {
      try { await pool.close(); } catch {}
    }
  }
}

export async function syncHisDoctors(targetCoSoId?: string | null): Promise<{ syncedCount: number; doctors: string[] }> {
  const prisma = getPrisma();
  const where: any = { trangThai: "active" };
  if (targetCoSoId) where.id = targetCoSoId;

  const cosos = await prisma.coSo.findMany({ where });
  const allDoctors: { ma: string; ten: string; coSoId: string }[] = [];

  await Promise.allSettled(
    cosos.map(async (cs) => {
      if (!cs.hisHost) return;
      const docs = await fetchHisDoctorsFromCoSo(cs.id);
      allDoctors.push(...docs);
    })
  );

  let syncedCount = 0;
  const syncedNames = new Set<string>();

  for (const doc of allDoctors) {
    const maClean = doc.ma || `BS_${Math.random().toString(36).slice(2, 8)}`;
    const tenClean = doc.ten;
    syncedNames.add(tenClean);

    const maNV = `HIS-${doc.coSoId}-${maClean}`.slice(0, 50);
    const tenDangNhap = `his_bs_${maClean}_${doc.coSoId}`.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 50);

    try {
      // 1. Kiểm tra xem đã có bác sĩ trùng tên nhập tay trên CSR (đang để trống maHIS) chưa.
      //    Chỉ xét bác sĩ của CÙNG bệnh viện (hoặc còn coSoId NULL do lỗi cũ) — không gán mã HIS
      //    cho bác sĩ bệnh viện khác, không đổi vai trò của nhân viên khác trùng tên.
      const existingManual = await prisma.nguoiDungCSR.findFirst({
        where: {
          hoTen: { equals: tenClean },
          vaiTro: "BacSi",
          OR: [{ coSoId: doc.coSoId }, { coSoId: null }],
        },
      });

      if (existingManual) {
        // Cập nhật bổ sung mã HIS vào bản ghi hiện có
        try {
          await (prisma.nguoiDungCSR as any).update({
            where: { maNV: existingManual.maNV },
            data: {
              maHIS: doc.ma || maClean,
              vaiTro: "BacSi",
              coSoId: doc.coSoId,
              trangThai: "active",
            },
          });
        } catch {
          await prisma.nguoiDungCSR.update({
            where: { maNV: existingManual.maNV },
            data: {
              vaiTro: "BacSi",
              coSoId: doc.coSoId,
              trangThai: "active",
            },
          });
        }
      } else {
        try {
          await (prisma.nguoiDungCSR as any).upsert({
            where: { tenDangNhap },
            create: {
              maNV,
              maHIS: doc.ma || maClean,
              hoTen: tenClean,
              vaiTro: "BacSi",
              coSoId: doc.coSoId,
              tenDangNhap,
              matKhauHash: "HIS_EXTERNAL_SYNC",
              trangThai: "active",
            },
            update: {
              maHIS: doc.ma || maClean,
              hoTen: tenClean,
              vaiTro: "BacSi",
              coSoId: doc.coSoId,
              trangThai: "active",
            },
          });
        } catch {
          await prisma.nguoiDungCSR.upsert({
            where: { tenDangNhap },
            create: {
              maNV,
              hoTen: tenClean,
              vaiTro: "BacSi",
              coSoId: doc.coSoId,
              tenDangNhap,
              matKhauHash: "HIS_EXTERNAL_SYNC",
              trangThai: "active",
            },
            update: {
              hoTen: tenClean,
              vaiTro: "BacSi",
              coSoId: doc.coSoId,
              trangThai: "active",
            },
          });
        }
      }
      syncedCount++;
    } catch (e) {
      console.error(`Sync doctor upsert error (${doc.ten}):`, e);
    }
  }

  return { syncedCount, doctors: Array.from(syncedNames) };
}

/*
  Lưu tạm kết quả "Mắt 2" 5 phút theo cơ sở. Truy vấn JOIN chéo HIS mất ~0,6 s trong LAN (lâu hơn qua
  internet) mà trang Đợt khám / Bảng điều khiển / Báo cáo tải lại liên tục (cả khi ai đó sửa hồ sơ).
  Hết hạn vẫn trả bản cũ ngay và làm mới ngầm; lần đầu chờ tối đa 1,5 s rồi hiện trang, truy vấn chạy tiếp ngầm.
*/
const PHACO_TTL_MS = 5 * 60_000;
const PHACO_WAIT_MS = 1500;
type PhacoEntry = { at: number; data?: unknown; pending?: Promise<unknown> };
const phacoCache = new Map<string, PhacoEntry>();

async function cachedPhaco<T>(key: string, empty: () => T, load: () => Promise<T>, waitMs = PHACO_WAIT_MS): Promise<T> {
  let entry = phacoCache.get(key);
  if (entry?.data !== undefined && Date.now() - entry.at < PHACO_TTL_MS) return entry.data as T;
  if (!entry?.pending) {
    const e: PhacoEntry = entry ?? { at: 0 };
    e.pending = load()
      .then((data) => {
        e.data = data;
        e.at = Date.now();
        return data;
      })
      .finally(() => {
        e.pending = undefined;
      });
    phacoCache.set(key, e);
    entry = e;
  }
  if (entry.data !== undefined) return entry.data as T; // bản cũ — đang làm mới ngầm
  const timeout = new Promise<T>((resolve) => setTimeout(() => resolve(empty()), waitMs));
  return Promise.race([entry.pending as Promise<T>, timeout]);
}

/** Xoá số liệu Mắt 2 đã lưu tạm của cơ sở (vd. vừa đối chiếu HIS / sửa cấu hình) để lần sau tính lại. */
export function clearPhacoCache(coSoId?: string) {
  for (const key of phacoCache.keys()) {
    if (!coSoId || key.includes(`|${coSoId}|`) || key.includes("|*|")) phacoCache.delete(key);
  }
}

/** Các cơ sở cần truy vấn HIS: cơ sở được chỉ định, hoặc mọi cơ sở đang hoạt động có cấu hình HIS. */
async function hisTargets(coSoId?: string | null): Promise<string[]> {
  if (coSoId) return [coSoId];
  const rows = await getPrisma().coSo.findMany({
    where: { trangThai: "active", hisHost: { not: null }, hisDbName: { not: null } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Chạy một truy vấn thống kê nền trên HIS của từng cơ sở (song song). Cơ sở chưa cấu hình hoặc đang
 * lỗi trong 5 phút gần đây được bỏ qua ngay — không bao giờ làm chậm trang.
 */
async function forEachHis<T>(
  coSoId: string | null | undefined,
  run: (pool: sql.ConnectionPool, config: HisConfig, coSoId: string) => Promise<T[]>
): Promise<T[]> {
  const targets = await hisTargets(coSoId).catch(() => [] as string[]);
  const parts = await Promise.all(
    targets.map(async (id) => {
      if (isHisDown(id)) return [] as T[];
      const config = await getHisConfigOrNull(id);
      if (!config) return [] as T[];
      let pool: sql.ConnectionPool | null = null;
      try {
        pool = await new sql.ConnectionPool({
          user: config.user,
          password: config.pass,
          server: config.host,
          port: config.port,
          // Kết nối DB HIS của cơ sở. Trước đây trỏ "visi_csr" (bản sao CSR chỉ có trên máy chủ HIS Bến Tre)
          // nên các cơ sở khác luôn "Login failed" → Mắt 2 = 0 và HIS bị đánh dấu lỗi 5 phút.
          database: config.dbName,
          options: { encrypt: true, trustServerCertificate: true },
          connectionTimeout: 3000,
          requestTimeout: 10000,
        }).connect();
        return await run(pool, config, id);
      } catch (err) {
        markHisDown(id, err);
        return [] as T[];
      } finally {
        if (pool) {
          try {
            await pool.close();
          } catch {}
        }
      }
    })
  );
  return parts.flat();
}

/**
 * Thống kê số ca mổ Phẫu thuật Phaco 2 lần (Mắt 2) theo từng đợt khám (buoiKhamId)
 * Bệnh nhân có >= 2 lần chỉ định dịch vụ Phaco trong bảng BN_CTDichvu của HIS.
 */
export async function fetchPhaco2LanStats(coSoId?: string): Promise<Map<string, number>> {
  return cachedPhaco(`stats|${coSoId || "*"}|`, () => new Map<string, number>(), () => loadPhaco2LanStats(coSoId));
}

async function loadPhaco2LanStats(coSoId?: string): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  for (const r of await loadPhaco2LanRows(undefined, coSoId)) {
    if (r.buoiKhamId) result.set(r.buoiKhamId, (result.get(r.buoiKhamId) || 0) + 1);
  }
  return result;
}

/**
 * Lấy danh sách ID bệnh nhân trong 1 đợt khám (hoặc toàn bộ) đã mổ Phaco 2 lần (Mắt 2)
 */
/** `waitMs`: chờ HIS tối đa bao lâu khi chưa có cache (hết hạn thì trả rỗng, truy vấn vẫn chạy ngầm để lần sau có). */
export async function fetchPhaco2LanPatientIds(buoiKhamId?: string, coSoId?: string, waitMs?: number): Promise<Set<string>> {
  return cachedPhaco(
    `ids|${coSoId || "*"}|${buoiKhamId || ""}`,
    () => new Set<string>(),
    () => loadPhaco2LanPatientIds(buoiKhamId, coSoId),
    waitMs
  );
}

async function loadPhaco2LanPatientIds(buoiKhamId?: string, coSoId?: string): Promise<Set<string>> {
  return new Set((await loadPhaco2LanRows(buoiKhamId, coSoId)).map((r) => r.id));
}

/* ── Ca mổ theo NGÀY MỔ (cách đếm của báo cáo Excel bệnh viện) ──────────────────────────────
   Đếm từng dịch vụ phẫu thuật (mỗi mắt / mỗi lần mổ = 1 ca) HIS ghi nhận trong kỳ, của bệnh nhân
   đã khám CSR, làm từ ngày khám CSR trở đi. Khác phễu "theo ngày khám": người khám tháng trước mà
   mổ tháng này vẫn tính vào tháng này. Đã đối chiếu Đà Lạt T11/2026: Phaco 296, Mộng 15 = khớp Excel.
   `tong` = Phaco + Mộng (đúng các cột của file Excel); PT khác (quặm, cắt dịch kính…) đếm riêng, không cộng. */
export type LoaiCaMo = "phaco" | "mong" | "khac";
export interface CaMoTheoNgayMo {
  /** false = HIS chưa trả kịp (lần đầu) — UI hiện "đang tải", lần nạp sau sẽ có. */
  daTai: boolean;
  phaco: number;
  mong: number;
  khac: number;
  /** Phaco + Mộng */
  tong: number;
  theoNgay: { ngay: string; phaco: number; mong: number; khac: number }[];
  /** Hồ sơ CSR có ca Phaco/Mộng trong kỳ (hồ sơ của lần khám CSR đầu tiên) — cho danh sách chi tiết. */
  hoSoIds: string[];
  /** Từng ca Phaco/Mộng (mỗi mắt / mỗi lần mổ 1 phần tử) — danh sách chi tiết hiện đủ `tong` dòng. */
  caList: { hoSoId: string; ngay: string; loai: LoaiCaMo }[];
}

const caMoRong = (): CaMoTheoNgayMo => ({ daTai: false, phaco: 0, mong: 0, khac: 0, tong: 0, theoNgay: [], hoSoIds: [], caList: [] });

export function loaiCaMo(tenDV: string): LoaiCaMo {
  const t = tenDV.toLowerCase();
  if (t.includes("phaco") || t.includes("tán nhuyễn")) return "phaco";
  if (t.includes("mộng")) return "mong";
  return "khac";
}

export async function fetchCaMoTheoNgayMo(coSoId: string | undefined, from: string, to: string, waitMs?: number): Promise<CaMoTheoNgayMo> {
  return cachedPhaco(`camo|${coSoId || "*"}|${from}|${to}`, caMoRong, () => loadCaMoTheoNgayMo(coSoId, from, to), waitMs);
}

async function loadCaMoTheoNgayMo(coSoId: string | undefined, from: string, to: string): Promise<CaMoTheoNgayMo> {
  const dong = await forEachHis(coSoId, async (pool, config, id) => {
    const hoSo = await getPrisma().hoSoBenhNhan.findMany({
      where: { coSoId: id, maBNHIS: { not: null }, buoiKham: DOT_CON_HIEU_LUC },
      select: { id: true, maBNHIS: true, buoiKham: { select: { ngayKham: true } } },
    });
    if (!hoSo.length) return [];
    const bienThe = (ma: string) => [...new Set([ma.trim(), ma.trim().replace(/\./g, "")])].filter(Boolean);
    // Mã HIS → ngày khám CSR sớm nhất + hồ sơ của lần đó (BN khám nhiều đợt thì tính từ lần đầu)
    const tuNgay = new Map<string, string>();
    const hoSoCua = new Map<string, string>();
    for (const h of hoSo) {
      const nk = h.buoiKham?.ngayKham ? new Date(h.buoiKham.ngayKham).toISOString().slice(0, 10) : "";
      for (const m of bienThe(h.maBNHIS || "")) {
        const cu = tuNgay.get(m);
        if (cu === undefined || (nk && nk < cu)) {
          tuNgay.set(m, nk);
          hoSoCua.set(m, h.id);
        }
      }
    }
    const dsMa = [...tuNgay.keys()];
    const db = `[${config.dbName}].dbo`;
    const ngayMo = `CASE WHEN dv.TGThuchien > '20000101' THEN dv.TGThuchien ELSE dv.Ngaylap END`;
    const out: { ngay: string; loai: LoaiCaMo; hoSoId: string }[] = [];
    for (let i = 0; i < dsMa.length; i += PHACO_LO_MA) {
      const lo = dsMa.slice(i, i + PHACO_LO_MA);
      const req = pool.request();
      lo.forEach((m, j) => req.input(`m${j}`, sql.NVarChar, m));
      if (from) req.input("tu", sql.VarChar, from);
      if (to) req.input("den", sql.VarChar, to);
      const res = await req.query(`
        SELECT dv.MaBN, dm.Ten, CONVERT(VARCHAR(10), ${ngayMo}, 23) AS ngay
        FROM ${db}.BN_CTDichvu dv WITH (NOLOCK)
        INNER JOIN ${db}.DMDichvuCM dm WITH (NOLOCK) ON dm.Ma = dv.MaDV
        WHERE dv.MaBN IN (${lo.map((_, j) => `@m${j}`).join(",")})
          AND (dv.Nhom = 'PT' OR dv.MaDV LIKE 'PT.%')
          AND ISNULL(dv.TGHuyChidinh, '19000101') < '20000101'
          AND ISNULL(dv.TGTraDV, '19000101') < '20000101'
          ${from ? `AND ${ngayMo} >= @tu` : ""}
          ${to ? `AND ${ngayMo} < DATEADD(day, 1, CAST(@den AS date))` : ""}
      `);
      for (const r of (res.recordset || []) as { MaBN: string; Ten: string; ngay: string }[]) {
        const ma = String(r.MaBN).trim();
        const nk = tuNgay.get(ma) || "";
        if (nk && r.ngay < nk) continue; // mổ trước khi khám CSR → không phải ca của CSR
        out.push({ ngay: r.ngay, loai: loaiCaMo(String(r.Ten || "")), hoSoId: hoSoCua.get(ma) || "" });
      }
    }
    return out;
  });

  const kq = caMoRong();
  kq.daTai = true;
  const theoNgay = new Map<string, { ngay: string; phaco: number; mong: number; khac: number }>();
  const ids = new Set<string>();
  for (const d of dong) {
    kq[d.loai]++;
    if (d.loai !== "khac") {
      kq.tong++;
      if (d.hoSoId) ids.add(d.hoSoId);
      kq.caList.push({ hoSoId: d.hoSoId, ngay: d.ngay, loai: d.loai });
    }
    const n = theoNgay.get(d.ngay) || { ngay: d.ngay, phaco: 0, mong: 0, khac: 0 };
    n[d.loai]++;
    theoNgay.set(d.ngay, n);
  }
  kq.theoNgay = [...theoNgay.values()].sort((a, b) => a.ngay.localeCompare(b.ngay));
  kq.hoSoIds = [...ids];
  kq.caList.sort((a, b) => a.ngay.localeCompare(b.ngay));
  return kq;
}

/** Số mã BN mỗi lượt truy vấn IN (...) — dưới giới hạn 2100 tham số của SQL Server. */
const PHACO_LO_MA = 900;

/**
 * Hồ sơ CSR (đã có mã BN HIS) mà HIS ghi nhận ≥ 2 lần dịch vụ phẫu thuật Phaco (BN_CTDichvu)
 * TỪ NGÀY KHÁM CSR TRỞ ĐI = mổ Mắt 2 nhờ CSR. Ca Phaco làm trước ngày khám CSR không tính
 * (vd. mổ mắt phải 16/09, khám CSR 24/12, mổ mắt trái 25/12 → mắt trái là Mắt 1 của CSR).
 * Danh sách mã lấy từ CSR, chỉ hỏi HIS các mã đó — không join chéo sang DB CSR trên máy chủ HIS.
 */
async function loadPhaco2LanRows(buoiKhamId?: string, coSoId?: string): Promise<{ id: string; buoiKhamId: string | null }[]> {
  return forEachHis(coSoId, async (pool, config, id) => {
    const hoSo = await getPrisma().hoSoBenhNhan.findMany({
      where: { coSoId: id, maBNHIS: { not: null }, ...(buoiKhamId ? { buoiKhamId } : {}) },
      select: { id: true, buoiKhamId: true, maBNHIS: true, buoiKham: { select: { ngayKham: true } } },
    });
    if (!hoSo.length) return [];
    // Mã HIS có thể lưu kèm/không kèm dấu chấm (26.009634 / 26009634): hỏi cả hai dạng
    const bienThe = (ma: string) => [...new Set([ma.trim(), ma.trim().replace(/\./g, "")])].filter(Boolean);
    const dsMa = [...new Set(hoSo.flatMap((h) => bienThe(h.maBNHIS || "")))];
    const db = `[${config.dbName}].dbo`;
    /** mã HIS → danh sách ngày làm Phaco ("YYYY-MM-DD", mỗi DV một phần tử) */
    const ngayPhaco = new Map<string, string[]>();
    for (let i = 0; i < dsMa.length; i += PHACO_LO_MA) {
      const lo = dsMa.slice(i, i + PHACO_LO_MA);
      const req = pool.request();
      lo.forEach((m, j) => req.input(`m${j}`, sql.NVarChar, m));
      const res = await req.query(`
        SELECT dv.MaBN,
          CONVERT(VARCHAR(10), CASE WHEN dv.TGThuchien > '20000101' THEN dv.TGThuchien ELSE dv.Ngaylap END, 23) AS ngay,
          COUNT(*) AS soLan
        FROM ${db}.BN_CTDichvu dv WITH (NOLOCK)
        INNER JOIN ${db}.DMDichvuCM dm WITH (NOLOCK) ON dm.Ma = dv.MaDV
        WHERE dv.MaBN IN (${lo.map((_, j) => `@m${j}`).join(",")})
          AND (dv.Nhom = 'PT' OR dv.MaDV LIKE 'PT.%')
          AND (dm.Ten LIKE '%phaco%' OR dm.Ten LIKE '%Phaco%' OR dm.Ten LIKE '%PHACO%' OR dm.Ten LIKE N'%tán nhuyễn%')
          -- bỏ DV đã huỷ chỉ định / trả DV (không phải một lần mổ thật)
          AND ISNULL(dv.TGHuyChidinh, '19000101') < '20000101'
          AND ISNULL(dv.TGTraDV, '19000101') < '20000101'
        GROUP BY dv.MaBN, CONVERT(VARCHAR(10), CASE WHEN dv.TGThuchien > '20000101' THEN dv.TGThuchien ELSE dv.Ngaylap END, 23)
      `);
      for (const r of (res.recordset || []) as { MaBN: string; ngay: string | null; soLan: number }[]) {
        const ma = String(r.MaBN).trim();
        const ds = ngayPhaco.get(ma) || [];
        for (let k = 0; k < (Number(r.soLan) || 0); k++) ds.push(String(r.ngay || ""));
        ngayPhaco.set(ma, ds);
      }
    }
    return hoSo
      .filter((h) => {
        // Ngày khám lưu 00:00 UTC của ngày khám → cắt chuỗi ra "YYYY-MM-DD"; không có thì tính mọi lần.
        const tuNgay = h.buoiKham?.ngayKham ? new Date(h.buoiKham.ngayKham).toISOString().slice(0, 10) : "";
        const soLanSauKham = bienThe(h.maBNHIS || "")
          .flatMap((m) => ngayPhaco.get(m) || [])
          .filter((d) => !tuNgay || !d || d >= tuNgay).length;
        return soLanSauKham >= 2;
      })
      .map((h) => ({ id: h.id, buoiKhamId: h.buoiKhamId }));
  });
}
