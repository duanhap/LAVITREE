/** Số lượng trong giỏ: ít nhất 1 (muốn bỏ món thì bấm thùng rác), nhiều nhất bằng tồn kho. */
export function clampQuantity(value: number, stock: number): number {
  return Math.max(1, Math.min(Math.trunc(value) || 1, stock));
}
