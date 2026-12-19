// node --test _tools/jump-search.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "../assets/jump-search.js"), "utf8"), ctx);
const { jumpMatches } = ctx;

const posts = [
  { title: "Kỷ luật của bình minh", text: "thói quen buổi sáng", date: "2026-09-01" },
  { title: "Nghệ thuật đàm phán", text: "Kinh doanh & Đàm phán", date: "2026-10-01" },
  { title: "Deep work", text: "tập trung sâu, kỷ luật làm việc", date: "2026-11-01" },
  { title: "Bài chưa có ngày", text: "", date: "" },
];
// Array.from: arrays made inside the vm context fail deepStrictEqual against this realm's arrays.
const titles = (query) => Array.from(jumpMatches(posts, query), (post) => post.title);

test("ignores case and Vietnamese diacritics, including đ", () => {
  assert.deepEqual(titles("KY LUAT CUA"), ["Kỷ luật của bình minh"]);
  assert.deepEqual(titles("dam phan"), ["Nghệ thuật đàm phán"]);
});

test("every word must match, in any field and any order", () => {
  assert.deepEqual(titles("minh sang"), ["Kỷ luật của bình minh"]);
  assert.deepEqual(titles("minh phan"), []);
});

test("title matches rank above matches found only in other fields", () => {
  assert.deepEqual(titles("ky luat"), ["Kỷ luật của bình minh", "Deep work"]);
});

test("empty query lists everything newest first, undated last", () => {
  assert.deepEqual(titles("  "), ["Deep work", "Nghệ thuật đàm phán", "Kỷ luật của bình minh", "Bài chưa có ngày"]);
});
