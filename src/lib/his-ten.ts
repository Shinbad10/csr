/** So họ tên CSR ↔ HIS — thuần, không phụ thuộc mssql nên dùng được cả ở client. */

export const foldName = (s?: string | null) =>
  (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const tenNFC = (s?: string | null) => (s || "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Họ tên CSR có khớp họ tên HIS không. Hai bên ĐỀU gõ có dấu → phải trùng cả dấu ("Trần Thị Thu" ≠ "Trần Thị Thự");
 * một bên gõ không dấu ("TRAN THI THU") → so sau khi bỏ dấu như trước. SQL Server (collation không phân biệt dấu)
 * trả cả hai làm ứng viên nên phải lọc lại ở đây — từng ghép nhầm ca mổ của "Thự" cho hồ sơ "Thu".
 */
export function tenKhopHis(csr?: string | null, his?: string | null): boolean {
  if (!foldName(csr) || foldName(csr) !== foldName(his)) return false;
  const a = tenNFC(csr), b = tenNFC(his);
  const coDau = (t: string) => foldName(t) !== t;
  return !(coDau(a) && coDau(b)) || a === b;
}
