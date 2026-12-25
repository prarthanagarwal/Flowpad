// ===== DOM UTILITIES =====
// Common DOM manipulation functions

// Escape HTML for safe display
export function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Focus editor and optionally position cursor at end
export function focusEditor(editor, positionAtEnd = true) {
    editor.focus();

    if (positionAtEnd && editor.innerHTML.trim() !== '') {
        // Position cursor at the end of the content
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false); // Collapse to end
        selection.removeAllRanges();
        selection.addRange(range);
    }
}

// Get the innermost block containing the caret (a bare first line has no block of its own)
export function getCurrentBlock() {
    const node = window.getSelection().anchorNode;
    const element = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    const block = element?.closest('div,p,h1,h2,h3,blockquote');
    return block?.id === 'editor' && node !== block ? node : block;
}

// Setting the selection again is what makes Chromium start a new undo step.
export function endUndoStep() {
    const selection = window.getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0).cloneRange();
    selection.removeAllRanges();
    selection.addRange(range);
}

// Block boundaries must become text boundaries in titles, previews, and search.
// Tags are dropped without building a DOM, because this runs over every note.
export function getPlainText(html) {
    const text = (html || '')
        .replace(/<br[^>]*>|<\/(?:div|p|h[1-3]|li|blockquote)>/gi, '\n')
        .replace(/<[^>]*>/g, '');
    if (!text.includes('&')) return text;
    const container = document.createElement('div');
    container.innerHTML = text;
    return container.textContent;
}

// Notes are replaced when their content changes, so each one is only read once.
const noteText = new WeakMap();
export function getNoteText(note) {
    let entry = noteText.get(note);
    if (!entry || entry.content !== note.content) {
        const text = getPlainText(note.content);
        const [title = 'New Note', preview = ''] = text.split('\n').map(line => line.trim()).filter(Boolean);
        entry = { content: note.content, title, preview: preview.slice(0, 50), search: text.toLowerCase() };
        noteText.set(note, entry);
    }
    return entry;
}
