// ===== FIND IN NOTE =====
// Matches are painted with the CSS Highlight API, so the note's HTML is never touched.

const BLOCKS = 'div,p,li,h1,h2,h3,blockquote,pre';

let editor;
let bar;
let input;
let count;
let matches = [];
let current = 0;
let refreshTimeout;
const observer = new MutationObserver(() => {
    clearTimeout(refreshTimeout);
    refreshTimeout = setTimeout(refresh, 100);
});

// A match can run through bold or italic text, but never across two lines.
function findMatches(query) {
    if (!query) return [];
    const nodes = [];
    let text = '';
    let line = null;
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.TEXT_NODE) {
            const block = node.parentElement.closest(BLOCKS);
            if (block !== line) text += '\n';
            line = block;
            nodes.push({ node, start: text.length });
            text += node.data;
        } else if (node.tagName === 'BR') {
            text += '\n';
        }
    }

    const pattern = query.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/[ \u00a0]/g, '[ \\u00a0]');
    let index = 0;
    const locate = (position, isEnd) => {
        while (nodes[index + 1] && nodes[index + 1].start + (isEnd ? 1 : 0) <= position) index++;
        return [nodes[index].node, position - nodes[index].start];
    };
    return [...text.matchAll(new RegExp(pattern, 'giu'))].map(match => {
        const [startContainer, startOffset] = locate(match.index, false);
        const [endContainer, endOffset] = locate(match.index + match[0].length, true);
        return new StaticRange({ startContainer, startOffset, endContainer, endOffset });
    });
}

function toRange({ startContainer, startOffset, endContainer, endOffset }) {
    const range = document.createRange();
    range.setStart(startContainer, startOffset);
    range.setEnd(endContainer, endOffset);
    return range;
}

function refresh() {
    matches = findMatches(input.value);
    current = Math.min(current, Math.max(0, matches.length - 1));
    paint();
}

function paint() {
    CSS.highlights.set('find-match', new Highlight(...matches));
    const active = new Highlight(...matches.slice(current, current + 1));
    active.priority = 1;
    CSS.highlights.set('find-current', active);
    count.textContent = !input.value ? '' : matches.length ? `${current + 1} of ${matches.length}` : 'No results';
}

function goTo(index) {
    if (!matches.length) return;
    current = (index + matches.length) % matches.length;
    paint();
    const match = toRange(matches[current]).getBoundingClientRect();
    const view = editor.getBoundingClientRect();
    if (match.top < view.top + 60 || match.bottom > view.bottom - 60) {
        editor.scrollTop += match.top - view.top - view.height / 2;
    }
}

function search() {
    current = 0;
    refresh();
    goTo(0);
}

export function openFind() {
    if (bar.hidden) {
        bar.hidden = false;
        observer.observe(editor, { childList: true, characterData: true, subtree: true });
        search();
    }
    input.focus();
    input.select();
}

function closeFind() {
    observer.disconnect();
    clearTimeout(refreshTimeout);
    refresh();
    CSS.highlights.clear();
    bar.hidden = true;
    editor.focus();
    // Leave the caret on the match, so the writer can carry on from there.
    if (matches[current]) {
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(toRange(matches[current]));
    }
}

export function initFind(editorElement) {
    editor = editorElement;
    bar = document.getElementById('findBar');
    input = document.getElementById('findInput');
    count = document.getElementById('findCount');
    input.addEventListener('input', search);
    document.getElementById('findPrevious').addEventListener('click', () => goTo(current - 1));
    document.getElementById('findNext').addEventListener('click', () => goTo(current + 1));
    document.getElementById('findClose').addEventListener('click', closeFind);
    bar.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            e.stopPropagation();
            closeFind();
        } else if (e.key === 'Enter' && e.target === input && !e.isComposing) {
            e.preventDefault();
            goTo(current + (e.shiftKey ? -1 : 1));
        }
    });
}
