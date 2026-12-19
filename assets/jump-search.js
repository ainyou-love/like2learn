// Jump search: "/" or the Jump button opens a dialog listing every post, newest first; typing
// filters it by title, description, category and file name, ignoring case and Vietnamese
// diacritics. Loaded by _includes/jump-search.html; needs resource-tree.html and post-views.html.

function jumpFold(text) {
  return String(text ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
}

// Every word of the query must appear somewhere. Titles holding the whole phrase come first, then
// titles holding every word, then matches found only in the other fields; newest first within each.
function jumpMatches(posts, query) {
  const words = jumpFold(query).split(/\s+/).filter(Boolean);
  const phrase = words.join(" ");
  const ranked = [];
  for (const post of posts) {
    const title = jumpFold(post.title);
    const all = `${title} ${jumpFold(post.text)}`;
    if (!words.every((word) => all.includes(word))) continue;
    const rank = title.includes(phrase) ? 0 : words.every((word) => title.includes(word)) ? 1 : 2;
    ranked.push({ post, rank });
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || b.post.date.localeCompare(a.post.date))
    .map(({ post }) => post);
}

function jumpPosts(metadata) {
  return RESOURCE_PATHS.map((path) => {
    const meta = metadata[resourceKey(path)] ?? {};
    const name = resourceName(path);
    return {
      url: resourceReadUrl(path),
      title: meta.subject || resourceFileLabel(name),
      text: [meta.description, ...(meta.categories ?? []), name.replace(/[-_.]/g, " ")].join(" "),
      date: meta.created_at?.slice(0, 10) ?? "",
      day: resourceDate({ meta })?.text ?? "",
    };
  });
}

function jumpDialog() {
  if (jumpDialog.state) return jumpDialog.state;
  const dialog = document.createElement("dialog");
  dialog.className = "jump";
  dialog.setAttribute("aria-label", "Tìm bài viết");
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Tìm theo tên bài viết…";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.enterKeyHint = "go";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "jump-list");
  const list = document.createElement("ul");
  list.id = "jump-list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Bài viết");
  dialog.append(input, list);
  document.body.append(dialog);

  const state = { dialog, input, list, posts: [], results: [], active: 0 };

  const setActive = (index) => {
    if (!state.results.length) return;
    state.active = (index + state.results.length) % state.results.length;
    for (const [i, option] of [...list.children].entries()) {
      option.setAttribute("aria-selected", String(i === state.active));
    }
    const option = list.children[state.active];
    input.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView({ block: "nearest" });
  };

  state.render = () => {
    state.results = jumpMatches(state.posts, input.value);
    input.removeAttribute("aria-activedescendant");
    list.replaceChildren(...state.results.map((post, i) => {
      const title = document.createElement("span");
      title.className = "t";
      title.textContent = post.title;
      const day = document.createElement("span");
      day.className = "d";
      day.textContent = post.day;
      const link = document.createElement("a");
      link.href = post.url;
      link.tabIndex = -1;
      link.title = post.title;
      link.append(title, day);
      const option = document.createElement("li");
      option.id = `jump-opt-${i}`;
      option.setAttribute("role", "option");
      option.addEventListener("pointermove", () => state.active !== i && setActive(i));
      option.append(link);
      return option;
    }));
    if (state.results.length) setActive(0);
    else {
      const empty = document.createElement("li");
      empty.className = "empty";
      empty.textContent = "Không có bài nào khớp.";
      list.append(empty);
    }
  };

  input.addEventListener("input", state.render);
  input.addEventListener("keydown", (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      setActive(state.active + step);
    } else if (event.key === "Enter" && !event.isComposing && state.results.length) {
      event.preventDefault();
      location.assign(state.results[state.active].url);
    }
  });
  dialog.addEventListener("click", (event) => {
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right
      && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
  return (jumpDialog.state = state);
}

async function openJump() {
  const state = jumpDialog();
  if (state.dialog.open) return;
  state.dialog.showModal();
  state.input.focus();
  state.input.select();
  if (!state.posts.length) state.posts = jumpPosts(await loadPostMetadata());
  state.render();
}

// Listened for on window, in the bubbling phase, so a page that claims "/" for itself
// (and calls preventDefault) keeps it.
function jumpKeydown(event) {
  if (event.key !== "/" || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target;
  if (target.isContentEditable || target.closest?.("input, textarea, select")) return;
  event.preventDefault();
  openJump();
}

function jumpListenIn(win) {
  win.addEventListener("keydown", jumpKeydown);
}

// inline: a compact icon button for the reader's top bar; otherwise the floating "Jump /" pill.
function jumpButton(inline = false) {
  jumpListenIn(window);
  const button = document.createElement("button");
  button.type = "button";
  button.className = inline ? "jump-btn" : "jump-fab";
  button.title = "Tìm bài viết (/)";
  button.setAttribute("aria-keyshortcuts", "/");
  if (inline) {
    button.setAttribute("aria-label", "Tìm bài viết");
    button.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';
  } else {
    const key = document.createElement("kbd");
    key.textContent = "/";
    button.append("Jump", key);
  }
  button.addEventListener("click", openJump);
  return button;
}
