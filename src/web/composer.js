// An image keyboard needs a richly editable target. Only plain text belongs
// in the draft; keyboard images go through the same queue as gallery files.
function namedImage(file) {
  const type = /^image\/(gif|png|jpeg|webp|avif|heic|heif)$/i.exec(file.type);
  if (!type || /\.(gif|png|jpe?g|webp|avif|heic|heif)$/i.test(file.name)) return file;
  return new File([file], "image." + type[1], { type: file.type });
}

export function createComposer(draft, attach, onError) {
  const field = document.createElement("div");
  field.className = "composer-input";
  field.contentEditable = "true";
  field.setAttribute("role", "textbox");
  field.setAttribute("aria-multiline", "true");
  field.setAttribute("aria-label", "Message");
  field.innerText = draft;
  if (draft.endsWith("\n")) field.append(document.createElement("br"));

  function transfer(event, data) {
    if (!data) return;
    event.preventDefault();
    const files = Array.from(data.files);
    if (!files.length) {
      for (const item of data.items) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length) {
      attach(files.map(namedImage));
      return;
    }
    const plain = data.getData("text/plain");
    if (plain) {
      field.focus();
      // Insert at the current selection while keeping native undo history.
      document.execCommand("insertText", false, plain);
    }
  }
  field.onpaste = event => transfer(event, event.clipboardData);
  field.ondrop = event => transfer(event, event.dataTransfer);
  field.onbeforeinput = event => {
    if (event.inputType.startsWith("format")) event.preventDefault();
    if (event.dataTransfer && event.inputType.startsWith("insert")) transfer(event, event.dataTransfer);
  };
  field.addEventListener("input", () => {
    // Some keyboards insert an inline image directly instead of pasting a File.
    for (const image of field.querySelectorAll("img")) {
      const src = image.src;
      image.remove();
      if (!/^(data:image\/|blob:)/i.test(src)) continue;
      fetch(src).then(response => response.blob()).then(blob => {
        if (field.isConnected) attach([namedImage(blob)]);
      }).catch(onError);
    }
  });
  return field;
}

export function composerText(field) {
  // Enter creates blocks, Shift+Enter creates breaks. A block containing
  // only a placeholder BR is one empty line, not two newlines.
  function read(parent) {
    let value = "";
    let afterBlock = false;
    for (const child of parent.childNodes) {
      const block = child.nodeName === "DIV" || child.nodeName === "P";
      if (child.previousSibling && (block || afterBlock)) value += "\n";
      if (child.nodeType === Node.TEXT_NODE) value += child.data;
      else if (child.nodeName === "BR") {
        if (child.nextSibling) value += "\n";
      } else value += read(child);
      afterBlock = block;
    }
    // Chromium also uses a trailing text newline as a caret placeholder.
    return parent.lastChild?.nodeType === Node.TEXT_NODE && value.endsWith("\n\n")
      ? value.slice(0, -1) : value;
  }
  return read(field).replaceAll("\u00a0", " ");
}
