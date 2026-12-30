import test from "node:test";
import assert from "node:assert/strict";
const { hashPassword, verifyPassword, DUMMY_HASH } = await import("../src/lib/password");

test("password hashes: right one passes; wrong password, other DATA_KEY and old formats fail", async () => {
  const h = await hashPassword("Correct-Horse-9");
  assert.equal(await verifyPassword("Correct-Horse-9", h), true);
  assert.equal(await verifyPassword("correct-horse-9", h), false);
  assert.notEqual(h, await hashPassword("Correct-Horse-9")); // salted
  assert.equal(await verifyPassword("Correct-Horse-9", DUMMY_HASH), false);
  const old = (await import("bcryptjs")).default.hashSync("Old-Login-9", 4);
  assert.equal(await verifyPassword("Old-Login-9", old), true);
  assert.equal(await verifyPassword("wrong", old), false);
  process.env.DATA_KEY = "a-different-secret";
  assert.equal(await verifyPassword("Correct-Horse-9", h), false); // useless without the secret
});
