/** Show recorded nutrition without converting absent fields into zero. Incomplete
 * recorded totals are lower bounds, not the amount actually eaten. */
export function loggedNutrient(sum: number, known: number, complete: boolean) {
  if (!complete && known === 0) return { text: "?", value: null, complete: false };
  const value = complete ? Math.round(sum) : Math.floor(sum);
  return { text: `${complete ? "" : "≥ "}${value.toLocaleString()}`, value, complete };
}
