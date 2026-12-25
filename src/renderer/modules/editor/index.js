export * from './lists.js';
export * from './formatting.js';
export { openFind } from './find.js';
export { htmlToText } from './clipboard.js';

import { checkForListActivation, insertBulletList, insertNumberedList } from './lists.js';
import { updateFormatButtonStates, updateTextStyleUI, handleFormattingReset } from './formatting.js';
import { initClipboard } from './clipboard.js';
import { initFind } from './find.js';
import { endUndoStep } from '../../utils/dom.js';
import { closeFormattingDropdown } from '../ui/dropdowns.js';

export function updatePlaceholder(editor, placeholder) {
    placeholder.classList.toggle('hidden', editor.textContent.trim() !== '');
}

export function updateWordCount(editor, element) {
    const text = editor.innerText.replace(/^[\t ]*(?:[•>-]|\d+\.)\s+/gm, '');
    const count = text.trim() ? text.trim().split(/\s+/).length : 0;
    element.textContent = `${count} word${count === 1 ? '' : 's'}`;
}

let wordCountTimeout;
export function initEditor(editor, placeholder, wordCount, onInput) {
    document.execCommand('defaultParagraphSeparator', false, 'div');
    editor.addEventListener('input', e => {
        if (!e.isComposing && e.inputType === 'insertText' && /[ \u00a0]$/.test(e.data || '')) {
            // Undo goes back a word at a time instead of a whole run of typing.
            endUndoStep();
            checkForListActivation();
        }
        updatePlaceholder(editor, placeholder);
        // Counting lays out the whole note, so wait for a pause in typing.
        clearTimeout(wordCountTimeout);
        wordCountTimeout = setTimeout(updateWordCount, 100, editor, wordCount);
        onInput();
    });
    initClipboard(editor);
    initFind(editor);
    editor.addEventListener('keydown', handleFormattingReset);
    document.addEventListener('selectionchange', () => {
        updateFormatButtonStates();
        updateTextStyleUI();
    });
    document.getElementById('bulletListBtn').addEventListener('click', () => {
        insertBulletList();
        closeFormattingDropdown();
    });
    document.getElementById('numberedListBtn').addEventListener('click', () => {
        insertNumberedList();
        closeFormattingDropdown();
    });
    // Toolbar interactions must not move the selection away from the editor.
    document.querySelectorAll('#formattingDropdown button, .editor-context-menu').forEach(element => {
        element.addEventListener('mousedown', e => e.preventDefault());
    });
}
