// node --test _tools/post-audio-outline.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ctx = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(path.join(__dirname, "../assets/post-audio.js"), "utf8"), ctx);
// JSON round trip: objects made inside the vm context fail deepStrictEqual against this realm's.
const outline = (blocks, sentences) => JSON.parse(JSON.stringify(ctx.window.l2lOutline(blocks, sentences)));
const s = (...ps) => ps.map((p) => ({ p }));

test("chapters are h2 blocks with h3 under them, each with its first sentence; h1 is left out", () => {
  const blocks = [{ tag: "h1", text: "Title" }, { tag: "h2", text: "One" }, { tag: "p", text: "x" },
    { tag: "h3", text: "One.a" }, { tag: "p", text: "y" }, { tag: "h2", text: "Two" }];
  assert.deepEqual(outline(blocks, s(0, 1, 2, 2, 3, 4, 5)), [
    { block: 1, sentence: 1, level: 1, text: "One" },
    { block: 3, sentence: 4, level: 2, text: "One.a" },
    { block: 5, sentence: 6, level: 1, text: "Two" },
  ]);
});

test("fewer than two chapters, or headings with no sentence, give no outline", () => {
  assert.deepEqual(outline([{ tag: "h2", text: "Only" }, { tag: "p", text: "x" }], s(0, 1)), []);
  assert.deepEqual(outline([{ tag: "p", text: "a" }, { tag: "p", text: "b" }], s(0, 1)), []);
  assert.deepEqual(outline([{ tag: "h2", text: "A" }, { tag: "h2", text: "B" }], s(0)), []);
});
