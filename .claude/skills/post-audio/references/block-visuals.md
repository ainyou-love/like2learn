# Audio for a block visual (board, canvas, slide-like page)

Use this when the post is not a page you scroll but a set of blocks you move between: a
pan-and-zoom board, a canvas export, a deck. Example in the repo:
`resources/topics/ai/estimating-planning-ai-human-delivery-26-12-19.html` (9 English blocks,
Vietnamese narration, 45 paragraphs).

The narration is a separate text that sits beside the blocks, one block of narration per block
of the visual. The visual keeps its own language and layout; the narration is what is read,
and it is what the reader can open next to the board (hidden by default).

## The contract (what `assets/post-audio.js` relies on)

| Piece | Rule |
|---|---|
| `data-say-root` | One element holding **only** the narration. `l2lSayBlocks` reads it and nothing else, so the board's own text is never read. |
| One `<section data-block="<id>">` per block | Inside the root, in block order. Each `<p>` is one paragraph of the narration: the player lights it and the transcript follows it. |
| Hide with a class, never `hidden` | `l2lSayBlocks` skips `[hidden]`, `aside`, `nav`, `button`. A collapsed panel uses `display:none` through a class (`.closed`), so it is still read at build time. |
| `data-say-skip` | On any text inside the root that is not narration (the panel's title row). |
| `l2l:say` event | While playing, the player dispatches a cancelable `l2l:say` (bubbling) on the `<p>` being read, in the page's document. A page that calls `preventDefault()` takes over: the player does not scroll. `event.detail.always` is true when the listener pressed "locate" and wants to be brought back. Pages that do not listen behave as before. |

## Template

Put the narration in the page's data (it is the source of truth), render it into the root, and
answer `l2l:say` by moving to the block:

```html
<div id="say" class="closed" lang="vi" data-say-root></div>   <!-- outside the zoomed world, so it stays readable on a phone -->
<style>
  #say.closed { display: none; }
  #say section { display: none; } #say section.on { display: block; }
</style>
<script>
  // blocks: [{ id, title, say: ["paragraph", ...] }, ...] in reading order
  for (const b of blocks) {
    const sec = document.createElement('section');
    sec.dataset.block = b.id;
    for (const text of b.say) sec.append(Object.assign(document.createElement('p'), { textContent: text }));
    say.append(sec);
  }
  document.addEventListener('l2l:say', (e) => {
    const sec = e.target.closest?.('#say [data-block]');
    if (!sec) return;
    e.preventDefault();                       // the page shows the block; the player must not scroll
    showSection(sec.dataset.block);           // the narration panel shows that block's text
    if (sec.dataset.block !== currentBlock || e.detail?.always) goToBlock(sec.dataset.block);
  });
</script>
```

`goToBlock` is the page's own move (pan and zoom to the block's box, next slide, …). The example
post also has the block bar (‹ n/N › and a popup list of blocks) built on the same `goToBlock`.

## Steps

1. Write the narration per block: spoken Vietnamese, short sentences, no symbols the voice reads
   badly (`/`, `∩`, `→`); spell out numbers and abbreviations the way they should be said. Keep
   a block's text to what fits in a phone-height panel: 3 to 6 paragraphs.
2. Add it to the page's data and render it as above; give the visual's own text
   `data-say-skip` only if it sits inside the root (it should not).
3. Check before narrating:
   `python3 _tools/post_audio.py script <post>`: every line is narration, in block order, and
   nothing from the board.
4. `python3 _tools/post_audio.py build <post> --voice "Thùy Dung"`, then the usual checks in
   `SKILL.md`, plus: playing pans the board to each block in turn; panning by hand stops it and
   the locate button brings it back.
