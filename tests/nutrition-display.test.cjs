// No production records: synthetic display cases only.
const { test } = require("node:test");
const assert = require("node:assert/strict");
if (!process.features?.typescript) require("./register.cjs");
const { loggedNutrient } = require("../lib/nutritionDisplay.ts");

test("unknown macro is not zero when calories are known", () => {
  assert.equal(loggedNutrient(200, 1, true).value, 200);
  assert.deepEqual(loggedNutrient(0, 0, false), { text: "?", value: null, complete: false });
});
test("photo-only and unknown nutrients stay unknown", () => {
  assert.equal(loggedNutrient(0, 0, false).text, "?");
});
test("incomplete food data is a lower bound and does not round upwards", () => {
  assert.deepEqual(loggedNutrient(145.8, 1, false), { text: "≥ 145", value: 145, complete: false });
  assert.equal(loggedNutrient(0, 1, false).text, "≥ 0");
});
test("a completely recorded zero differs from an unknown value", () => {
  assert.deepEqual(loggedNutrient(0, 1, true), { text: "0", value: 0, complete: true });
  assert.equal(loggedNutrient(0, 0, true).value, 0);
});
test("fully recorded totals retain normal rounding", () => {
  assert.equal(loggedNutrient(101.7, 2, true).value, 102);
});
