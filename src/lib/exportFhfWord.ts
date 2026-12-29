import { readFile } from "fs/promises";
import path from "path";
import JSZip from "jszip";
import { parseDiag } from "./csr";

/*
  Mẫu FHF (Word): "Danh sách khám sàng lọc các bệnh về mắt cho người cao tuổi trên địa bàn tỉnh Vĩnh Long".
  Khung lấy từ public/templates/mau-fhf.docx — dòng bệnh nhân mẫu mang các dấu {{0}}…{{20}} (21 cột),
  phần đầu có {{DIA_DIEM}} và {{NGAY}}.
  Ghi đúng chẩn đoán hồ sơ có; ca chưa có chẩn đoán nào thì để trống các cột chẩn đoán (không tự điền).
*/

export interface FhfPatient {
  hoTen: string;
  gioiTinh: string;
  namSinh?: number | null;
  ngaySinh?: Date | string | null;
  diaChi?: string | null;
  chanDoan: string;
  chanDoanKhac?: string | null;
  chanDoanMP?: string | null;
  chanDoanMT?: string | null;
  chanDoanKhacMP?: string | null;
  chanDoanKhacMT?: string | null;
  loaiBenhLy?: string | null;
  loaiBenhLyKhac?: string | null;
  matKham?: string | null;
  benhLy?: string | null;
  huongXuTri?: string | null;
  huongXuTriKhac?: string | null;
  khuyenNghi?: string | null;
  tienSuPhauThuat?: string | null;
  ghiChuMat2?: string | null;
  /** Đợt của hồ sơ — khi xuất gộp nhiều đợt (theo xã / địa điểm), mốc "đã mổ trước" lấy theo ngày khám của chính đợt đó */
  buoiKham?: { ngayKham?: Date | string | null } | null;
}

export interface FhfDotKham {
  xa: string;
  diaDiem: string;
  ngayKham: Date;
  ngayKetThuc?: Date | null;
}

type Mat = "MP" | "MT";
type PhatHien = { ten: string; mat: Mat[] }; // mat rỗng = hồ sơ không ghi rõ mắt nào

// Vị trí cột trong biểu mẫu
const COT = {
  chuaChiDinh: 5, coChiDinh: 7, daMo: 9, baoSau: 11, laser: 13, // mỗi mục 2 cột MP, MT
  khucXa: 15, glocom: 16, mong: 17, seoGM: 18, vongMacDTD: 19, khac: 20,
} as const;
const SO_COT = 21;

const cot = (goc: number, m: Mat) => goc + (m === "MT" ? 1 : 0);
const nhanMat = (mat: Iterable<Mat>) => {
  const s = new Set(mat);
  return s.size === 2 ? "2M" : s.has("MP") ? "MP" : s.has("MT") ? "MT" : "";
};
const matTheoPhieu = (matKham?: string | null): Mat[] =>
  matKham === "Hai mắt" ? ["MP", "MT"] : matKham === "Mắt phải" ? ["MP"] : matKham === "Mắt trái" ? ["MT"] : [];

/** Ô "Khác" hay kèm ghi chú hẹn bác sĩ ("Lệch IOL (BSK)", "Quặm, BS.Kiền") và lặp tên mắt ("MP TD Glaucoma") — bỏ đi, chỉ giữ tên bệnh. */
function boGhiChuBacSi(raw: string): string {
  let t = raw.replace(/[(,]?\s*(?<![\p{L}])bs[^,()]*\)?/giu, "").replace(/^\s*(MP|MT)\s+/, "").trim();
  // Bỏ tên bác sĩ có thể cắt mất dấu đóng ngoặc
  if (t.includes("(") && !t.includes(")")) t = t.startsWith("(") ? t.slice(1) : `${t})`;
  return t.replace(/^\((.*)\)$/, "$1").trim();
}

/** Gom chẩn đoán của hồ sơ. Ưu tiên phiếu theo từng mắt; hồ sơ cũ chỉ có chuỗi tổng hợp thì đọc "X (MP)" / "MP: X". */
function layPhatHien(p: FhfPatient): PhatHien[] {
  const ds: PhatHien[] = [];
  const them = (ten: string | null | undefined, mat: Mat[]) => {
    const t = boGhiChuBacSi(ten || "");
    if (t) ds.push({ ten: t, mat });
  };

  const mp = parseDiag(p.chanDoanMP ?? null);
  const mt = parseDiag(p.chanDoanMT ?? null);
  if (mp.length || mt.length || p.chanDoanKhacMP?.trim() || p.chanDoanKhacMT?.trim()) {
    for (const x of mp) if (x !== "Khác") them(x, ["MP"]);
    them(p.chanDoanKhacMP, ["MP"]);
    for (const x of mt) if (x !== "Khác") them(x, ["MT"]);
    them(p.chanDoanKhacMT, ["MT"]);
  } else {
    for (const x of parseDiag(p.chanDoan)) {
      const truoc = x.match(/^(MP|MT):\s*(.+)$/);
      const sau = x.match(/^(.+?)\s*\((MP|MT)\)$/);
      if (truoc) them(truoc[2], [truoc[1] as Mat]);
      else if (sau) them(sau[1], [sau[2] as Mat]);
      else them(x === "Khác" ? p.chanDoanKhac : x, matTheoPhieu(p.matKham));
    }
  }

  for (const x of parseDiag(p.loaiBenhLy ?? null)) {
    them(x === "Khác" ? p.loaiBenhLyKhac : x.replace(/^H\d+(\.\d+)?\s*-\s*/, ""), matTheoPhieu(p.matKham));
  }
  return ds;
}

/** Mắt đã mổ đục TTT theo ghi chú đối chiếu HIS — chỉ tính ca Phaco TRƯỚC ngày khám sàng lọc. */
function matDaMoTheoHis(ghiChu: string | null | undefined, ngayKham: Date): Set<Mat> {
  const kq = new Set<Mat>();
  const g = ghiChu || "";
  const mat = (s: string): Mat => (s === "phải" ? "MP" : "MT");
  if (/Loại mổ: Phaco \(Ngày mổ: [\d/]+ — trước ngày khám/.test(g)) {
    for (const m of g.matchAll(/Mắt (phải|trái): (?:Sự có mặt của thấu kính|Hậu phẫu Phaco)/g)) kq.add(mat(m[1]));
  }
  for (const m of g.matchAll(/\[Mắt 2\]: Mổ ngày (\d+)\/(\d+)\/(\d+) (.*?) - Mắt (phải|trái)/g)) {
    if (/tán nhuyễn/i.test(m[4]) && Date.UTC(+m[3], +m[2] - 1, +m[1]) < ngayKham.getTime()) kq.add(mat(m[5]));
  }
  return kq;
}

/** Nội dung 21 cột của một bệnh nhân, đúng thứ tự biểu mẫu. */
export function fhfCells(p: FhfPatient, stt: number, ngayKham: Date): string[] {
  const c: string[] = Array(SO_COT).fill("");
  c[0] = String(stt);
  c[1] = (p.hoTen || "").trim().replace(/\s+/g, " ");
  const nam = p.namSinh || (p.ngaySinh ? new Date(p.ngaySinh).getFullYear() : "");
  if (p.gioiTinh === "Nam") c[2] = String(nam);
  else c[3] = String(nam);
  // Cột hẹp: bỏ phần huyện / tỉnh, giữ ấp + xã như mẫu viết tay
  c[4] = (p.diaChi || "").split(",").map((x) => x.trim()).filter((x) => x && !/^(Tỉnh|Huyện) /i.test(x)).join(", ");

  const coChiDinhMo = (p.huongXuTri || p.khuyenNghi) === "Phẫu thuật";
  const coLaser = /laser|yag/i.test(p.huongXuTriKhac || "");
  const dangDuc = new Set<Mat>();
  const gom = { khucXa: [] as Mat[], glocom: [] as Mat[], mong: [] as Mat[], seoGM: [] as Mat[], vongMacDTD: [] as Mat[] };
  const coGom = new Set<keyof typeof gom>();
  const khac = new Map<string, Set<Mat>>();

  for (const { ten, mat } of layPhatHien(p)) {
    const t = ten.toLowerCase().normalize("NFC");
    const ghiKhac = (nd = ten) => {
      const k = nd.charAt(0).toUpperCase() + nd.slice(1);
      if (!khac.has(k)) khac.set(k, new Set());
      mat.forEach((m) => khac.get(k)!.add(m));
    };
    const ghiGom = (k: keyof typeof gom) => { coGom.add(k); gom[k].push(...mat); };

    if (/đục (thủy|thuỷ) tinh thể/.test(t)) {
      if (!mat.length) ghiKhac("Đục TTT (chưa ghi rõ mắt)");
      mat.forEach((m) => { dangDuc.add(m); c[cot(coChiDinhMo ? COT.coChiDinh : COT.chuaChiDinh, m)] = "X"; });
    } else if (/đục bao sau/.test(t)) {
      if (!mat.length) ghiKhac();
      mat.forEach((m) => { c[cot(COT.baoSau, m)] = "X"; if (coLaser) c[cot(COT.laser, m)] = "X"; });
    } else if (/^iol$/.test(t) && mat.length) mat.forEach((m) => { c[cot(COT.daMo, m)] = "X"; });
    else if (/^mộng( thịt)?( kép)?$|^kép$/.test(t)) ghiGom("mong");
    else if (/^(tật )?khúc xạ$|^lão( thị)?$|^(cận|viễn|loạn)( thị)?$/.test(t)) ghiGom("khucXa");
    else if (/^(glô?côm|glocom|glaucoma?)$/.test(t)) ghiGom("glocom");
    else if (/^sẹo (và |hoặc )?(đục )?giác mạc$/.test(t)) ghiGom("seoGM");
    else if (/^bệnh võng mạc đái tháo đường$/.test(t)) ghiGom("vongMacDTD");
    else if (/^(mắt )?khô( mắt)?$/.test(t)) ghiKhac("Khô mắt");
    else if (/^bt$/.test(t)) ghiKhac("Bình thường");
    else ghiKhac();
  }

  for (const k of coGom) c[COT[k]] = nhanMat(gom[k]) || "X";

  const tienSu = parseDiag(p.tienSuPhauThuat ?? null);
  const daMoHis = matDaMoTheoHis(p.ghiChuMat2, p.buoiKham?.ngayKham ? new Date(p.buoiKham.ngayKham) : ngayKham);
  for (const m of ["MP", "MT"] as const) {
    if (tienSu.includes(`Đục TTT (${m})`) || (daMoHis.has(m) && !dangDuc.has(m))) c[cot(COT.daMo, m)] = "X";
  }

  c[COT.khac] = [...khac].map(([nd, mat]) => (mat.size ? `${nhanMat(mat)}: ${nd}` : nd)).join("; ");
  return c;
}

const escXml = (s: string) =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const haiSo = (n: number) => String(n).padStart(2, "0");
const ngayChu = (d: Date) => `Ngày ${haiSo(d.getUTCDate())} tháng ${haiSo(d.getUTCMonth() + 1)} năm ${d.getUTCFullYear()}`;
const tenXa = (xa: string) => xa.trim().replace(/^xã\s+/i, "");

/** Tên file: "Xã Thạnh Phước 28-11-2026 - Trạm Y tế xã Đại Hòa Lộc.docx" (hoặc .xlsx) */
export function fhfFileName(dot: FhfDotKham, ext: "docx" | "xlsx" = "docx"): string {
  const d = dot.ngayKham;
  const ngay = `${haiSo(d.getUTCDate())}-${haiSo(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
  return `Xã ${tenXa(dot.xa)} ${ngay} - ${dot.diaDiem.trim()}`.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim() + `.${ext}`;
}

/** Hai phần điền vào dòng "Địa điểm: Xã {diaDiem} …… Tỉnh Vĩnh Long ({ngay})" — dùng chung cho bản Word và Excel. */
export function fhfDiaDiemNgay(dot: FhfDotKham): { diaDiem: string; ngay: string } {
  const kt = dot.ngayKetThuc && dot.ngayKetThuc.getTime() > dot.ngayKham.getTime() ? dot.ngayKetThuc : null;
  return {
    diaDiem: `${tenXa(dot.xa)} (${dot.diaDiem.trim()})`,
    ngay: kt ? `${ngayChu(dot.ngayKham)} đến ${ngayChu(kt).toLowerCase()}` : ngayChu(dot.ngayKham),
  };
}

export async function buildFhfWord(patients: FhfPatient[], dot: FhfDotKham): Promise<Uint8Array<ArrayBuffer>> {
  const zip = await JSZip.loadAsync(await readFile(path.join(process.cwd(), "public", "templates", "mau-fhf.docx")));
  const xml = await zip.file("word/document.xml")!.async("string");

  const dau = xml.lastIndexOf("<w:tr ", xml.indexOf("{{0}}"));
  const cuoi = xml.indexOf("</w:tr>", dau) + "</w:tr>".length;
  if (dau < 0 || !xml.includes("{{20}}")) throw new Error("Biểu mẫu FHF không đúng định dạng");
  const dongMau = xml.slice(dau, cuoi);

  const rows = patients
    .map((p, i) => {
      const c = fhfCells(p, i + 1, dot.ngayKham);
      return dongMau.replace(/\{\{(\d+)\}\}/g, (_, n) => escXml(c[+n]));
    })
    .join("");

  const { diaDiem, ngay } = fhfDiaDiemNgay(dot);
  const phanDau = xml.slice(0, dau)
    .replace("{{DIA_DIEM}}", () => escXml(diaDiem))
    .replace("{{NGAY}}", () => ngay);

  zip.file("word/document.xml", phanDau + rows + xml.slice(cuoi));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }) as Promise<Uint8Array<ArrayBuffer>>;
}
