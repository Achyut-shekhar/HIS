// The words that replace the diet on a kitchen row that needs no tray or a call to the ward; null for a normal row. Pure.
export function rowNote(r) {
  if (r.nilByMouth) return "Nil by mouth: no tray";
  if (r.noOrder) return "No diet order: ask the ward";
  if (r.toConfirm) return "Diet to confirm: ask the ward";
  return null;
}
