/* Asked before a tab is put to sleep: does this frame hold something typed that was not sent? Only yes or no leaves the page. */
const TYPED = new Set(["text", "search", "url", "tel", "email", "password", "number", "date", "month", "week", "time", "datetime-local", "color", "range"]);
function changed(field) {
  switch (field.localName) {
    case "textarea": return field.value !== field.defaultValue;
    case "input":
      if (field.type === "file") return field.files.length > 0;
      if (field.type === "checkbox" || field.type === "radio") return field.checked !== field.defaultChecked;
      return TYPED.has(field.type) && field.value !== field.defaultValue;
    case "select": {
      const options = [...field.options];
      if (!options.some(option => option.defaultSelected)) return !field.multiple && field.selectedIndex > 0;
      return options.some(option => option.selected !== option.defaultSelected);
    }
    default: return field.isContentEditable && field.textContent.trim() !== "";
  }
}
/** The fields of a document or shadow tree, and of the shadow trees inside it. */
function holds(root) {
  for (const field of root.querySelectorAll("input, textarea, select, [contenteditable]")) if (changed(field)) return true;
  for (const element of root.querySelectorAll("*")) if (element.openOrClosedShadowRoot && holds(element.openOrClosedShadowRoot)) return true;
  return false;
}

export class VelaSleepChild extends JSWindowActorChild {
  receiveMessage({ name }) {
    const { document } = this;
    // A page never touched since it loaded holds only what it filled in itself.
    if (name !== "unsaved" || !document?.hasBeenUserGestureActivated) return false;
    return document.designMode === "on" || holds(document);
  }
}
