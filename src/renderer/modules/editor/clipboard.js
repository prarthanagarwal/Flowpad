// ===== CLIPBOARD =====
// Copy and paste both go through a list of lines, so spacing has one definition:
// one editor line is one line in plain text and one zero-margin paragraph in rich text.

import { endUndoStep, escapeHtml, getCurrentBlock } from '../../utils/dom.js';

const BLOCK_TAGS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIGURE', 'FOOTER',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TR', 'UL']);
const IGNORED_TAGS = new Set(['HEAD', 'META', 'SCRIPT', 'STYLE', 'TEMPLATE', 'TITLE']);
const MARK_TAGS = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's' };

const isList = block => block.type === 'ul' || block.type === 'ol';
const lineText = line => line.runs.map(run => run.text).join('');

function readMarks(element, inherited) {
    const marks = new Set(inherited);
    if (MARK_TAGS[element.tagName]) marks.add(MARK_TAGS[element.tagName]);
    const { fontWeight, fontStyle, textDecorationLine } = element.style;
    if (fontWeight) marks[fontWeight === 'bold' || Number(fontWeight) >= 600 ? 'add' : 'delete']('b');
    if (fontStyle) marks[fontStyle === 'italic' ? 'add' : 'delete']('i');
    if (textDecorationLine.includes('underline')) marks.add('u');
    if (textDecorationLine.includes('line-through')) marks.add('s');
    return [...marks];
}

function readListItem(item, root) {
    const list = item.parentElement;
    const ordered = list?.tagName === 'OL';
    let depth = 0;
    for (let node = list; node && node !== root; node = node.parentElement) {
        if (node.tagName === 'UL' || node.tagName === 'OL') depth++;
    }
    const siblings = ordered ? [...list.children].filter(node => node.tagName === 'LI') : [];
    return {
        type: ordered ? 'ol' : 'ul',
        // Word for the web flattens nesting and keeps the depth only in aria-level.
        level: Math.max(depth, Number(item.dataset.ariaLevel || item.getAttribute('aria-level')) || 1) - 1,
        marker: item.closest('[data-marker]')?.dataset.marker || 'bullet',
        number: ordered ? list.start + siblings.indexOf(item) : 0
    };
}

// Desktop Word writes list items as paragraphs with a typed marker inside.
function readWordListItem(paragraph) {
    const level = paragraph.getAttribute('style')?.match(/mso-list:[^;]*level(\d+)/);
    if (!level) return null;
    const marker = paragraph.querySelector('[style*="mso-list:Ignore" i]')?.textContent.trim() || '';
    const ordered = /^\(?[a-z0-9]+[.)]/i.test(marker);
    return { type: ordered ? 'ol' : 'ul', level: level[1] - 1, marker: 'bullet', number: parseInt(marker, 10) || 1 };
}

// `range` limits the result to a selection. `foreign` HTML collapses whitespace and loses its styling.
export function readLines(root, { range = null, foreign = false, tightParagraphs = false } = {}) {
    const lines = [];
    let line = null;
    let gap = false;

    const startLine = block => {
        if (block.line && block.line === lines.at(-1)) {
            line = block.line;
            line.runs.push({ text: '\n', marks: [] });
            return;
        }
        if (gap && lines.length && lineText(lines.at(-1)).trim()) lines.push({ block: { type: 'div' }, runs: [] });
        gap = false;
        line = { block, runs: [] };
        lines.push(line);
        if (isList(block)) block.line = line;
    };
    const breakLine = block => {
        if (!line) startLine(block);
        else if (isList(block)) line.runs.push({ text: '\n', marks: [] });
        if (!isList(block)) line = null;
    };
    const readText = (node, block, marks, preserve) => {
        let text = node.data.slice(node === range?.startContainer ? range.startOffset : 0,
            node === range?.endContainer ? range.endOffset : undefined);
        if (!preserve) {
            text = text.replace(/[ \t\r\n\f]+/g, ' ');
            if (!line || /\s$/.test(lineText(line))) text = text.replace(/^ /, '');
        }
        text.replace(/\u00a0/g, ' ').split('\n').forEach((part, index) => {
            if (index) breakLine(block);
            if (!part) return;
            if (!line) startLine(block);
            line.runs.push({ text: part, marks });
        });
    };
    const walk = (node, block, marks, preserve) => {
        if (range && !range.intersectsNode(node)) return;
        if (node.nodeType === Node.TEXT_NODE) {
            readText(node, block, marks, preserve);
            return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE || IGNORED_TAGS.has(node.tagName)) return;
        if (/mso-list:\s*ignore/i.test(node.getAttribute('style'))) return;
        const tabs = node.getAttribute('style')?.match(/mso-tab-count:\s*(\d+)/);
        if (tabs) {
            if (!line) startLine(block);
            line.runs.push({ text: '\t'.repeat(tabs[1]), marks });
            return;
        }
        if (node.tagName === 'BR') {
            if (!node.classList.contains('Apple-interchange-newline')) breakLine(block);
            return;
        }
        const childMarks = foreign ? [] : readMarks(node, marks);
        const childPreserve = preserve || node.tagName === 'PRE' || node.style.whiteSpace.startsWith('pre');
        const isBlock = BLOCK_TAGS.has(node.tagName);
        let childBlock = block;
        let loose = false;
        if (isBlock) {
            line = null;
            const item = node.tagName === 'LI' ? readListItem(node, root) : foreign && readWordListItem(node);
            if (item) childBlock = item;
            else if (!isList(block)) childBlock = { type: !foreign && /^H[123]$/.test(node.tagName) ? node.tagName.toLowerCase() : 'div' };
            loose = foreign && node.tagName === 'P' && !tightParagraphs && !isList(childBlock) && !node.style.marginBottom.startsWith('0');
            gap ||= loose;
        } else if (/^T[DH]$/.test(node.tagName) && node.previousElementSibling && line) {
            line.runs.push({ text: '\t', marks: [] });
        }
        node.childNodes.forEach(child => walk(child, childBlock, childMarks, childPreserve));
        if (isBlock) {
            line = null;
            gap ||= loose;
        }
    };
    root.childNodes.forEach(child => walk(child, { type: 'div' }, [], !foreign));

    for (const { runs } of lines) {
        if (runs.at(-1)?.text === '\n') runs.pop();
        if (foreign && runs.length) runs.at(-1).text = runs.at(-1).text.trimEnd();
    }
    const listBlocks = lines.map(item => item.block).filter(isList);
    const outerLevel = Math.min(...listBlocks.map(block => block.level));
    listBlocks.forEach(block => { block.level -= outerLevel; });
    return lines;
}

export function linesToText(lines) {
    if (lines.length === 1) return lineText(lines[0]);
    return lines.map(line => {
        if (!isList(line.block)) return lineText(line);
        const { type, level, marker, number } = line.block;
        const indent = '  '.repeat(level);
        const prefix = type === 'ol' ? `${number}. ` : marker === 'dash' ? '- ' : '• ';
        return indent + prefix + lineText(line).replace(/\n/g, '\n' + indent + ' '.repeat(prefix.length));
    }).join('\n');
}

// Other apps collapse repeated spaces in HTML, so clipboard output keeps them as non-breaking spaces.
function lineToHtml(line, forClipboard) {
    return line.runs.map(({ text, marks }, index) => {
        const spaced = forClipboard ? text.replace(index ? / (?= )/g : /^ | (?= )/g, '\u00a0') : text;
        return marks.reduceRight((html, mark) => `<${mark}>${html}</${mark}>`, escapeHtml(spaced).replace(/\n/g, '<br>'));
    }).join('');
}

export function linesToHtml(lines, forClipboard = false) {
    if (lines.length === 1) return lineToHtml(lines[0], forClipboard);
    // Zero margins stop Word, Docs and mail apps from adding their own paragraph gaps. Word needs them on list items too.
    const style = forClipboard ? ' style="margin:0"' : '';
    const openLists = [];
    let html = '';
    // Chromium's list commands need nested lists beside their parent item; other apps need them inside it.
    const itemEnd = forClipboard ? '</li>' : '';
    const closeLists = depth => {
        while (openLists.length > depth) html += `${itemEnd}</${openLists.pop().type}>`;
    };
    for (const line of lines) {
        const { block } = line;
        const content = lineToHtml(line, forClipboard) || '<br>';
        if (!isList(block)) {
            closeLists(0);
            const tag = block.type === 'div' && forClipboard ? 'p' : block.type;
            html += `<${tag}${style}>${content}</${tag}>`;
            continue;
        }
        const level = Math.min(block.level, openLists.length);
        closeLists(level + 1);
        const open = openLists[level];
        if (open && open.type === block.type && (block.type === 'ol' ? block.number === open.number + 1 : block.marker === open.marker)) {
            html += itemEnd;
        } else {
            closeLists(level);
            html += block.type === 'ol' ? `<ol${style}${block.number === 1 ? '' : ` start="${block.number}"`}>`
                : `<ul${style} data-marker="${block.marker}">`;
        }
        openLists[level] = block;
        html += `<li${style}${block.type === 'ul' ? ` data-marker="${block.marker}"` : ''}>${content}${forClipboard ? '' : '</li>'}`;
    }
    closeLists(0);
    return html;
}

// Chromium's insertText adds one paragraph at a time, which takes seconds for thousands of lines.
// Inserting one fragment is equivalent only in unstyled text, away from an empty first or last line.
// shortcut: long pastes inside a list item or heading stay slow, revisit if anyone does that.
function canInsertAsFragment(lines) {
    if (lines.length < 50 || !lines[0]) return false;
    const range = window.getSelection().getRangeAt(0);
    const node = range.startContainer;
    const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (element.closest('li,h1,h2,h3,pre,code,b,strong,i,em,u,s,strike,span')) return false;
    if (lines.at(-1)) return true;
    const tail = document.createRange();
    tail.selectNodeContents(element);
    tail.setStart(range.endContainer, range.endOffset);
    return !tail.toString();
}

function insertPlainText(text) {
    // Keep ZWJ/ZWNJ: they are meaningful in emoji and many writing systems.
    // Word uses a vertical tab for a line break inside a paragraph.
    const plain = text.replace(/\r\n?|[\v\u2028\u2029]/g, '\n');
    const lines = plain.split('\n');
    if (canInsertAsFragment(lines)) {
        document.execCommand('insertHTML', false, lines.map(line => `<div>${escapeHtml(line) || '<br>'}</div>`).join(''));
    } else {
        document.execCommand('insertText', false, plain);
    }
}

function readClipboardHtml(html) {
    // DOMParser documents are inert: no scripts run and nothing is fetched.
    const { body } = new DOMParser().parseFromString(html, 'text/html');
    const own = body.querySelector('[data-flowpad]');
    if (own) return readLines(own);
    // Plain text already has the right lines for everything except lists, which lose their markers in it.
    if (!body.querySelector('li,[style*="mso-list" i]')) return null;
    return readLines(body, { foreign: true, tightParagraphs: /class=["']?Mso|Cocoa HTML Writer/i.test(html) });
}

// Text files get the same lines and list markers as a plain-text paste.
export function htmlToText(html) {
    return linesToText(readLines(new DOMParser().parseFromString(html, 'text/html').body));
}

function insertData(data) {
    endUndoStep();
    const text = data.getData('text/plain');
    const html = data.getData('text/html');
    const lines = html ? readClipboardHtml(html) : null;
    if (lines?.some(({ block, runs }) => block.type !== 'div' || runs.some(run => run.marks.length))) {
        const heading = getCurrentBlock()?.closest('h1,h2,h3');
        if (heading) {
            // Chromium would keep body-sized text inside the heading.
            if (lines.length === 1 && !isList(lines[0].block)) return insertPlainText(text);
            // It would also nest every pasted line inside an empty one, such as the one left by cutting everything.
            if (!heading.textContent) document.execCommand('formatBlock', false, 'div');
        }
        document.execCommand('insertHTML', false, linesToHtml(lines));
    } else if (text) {
        insertPlainText(text);
    }
}

function handlePaste(e) {
    e.preventDefault();
    insertData(e.clipboardData);
}

// Moving text within the note stays native, which keeps it a single undo step.
let draggingOwnText = false;
function handleDrop(e) {
    if (draggingOwnText) {
        // Moving the text can remove the element that would have reported dragend.
        draggingOwnText = false;
        return;
    }
    e.preventDefault();
    const range = document.caretRangeFromPoint(e.clientX, e.clientY);
    e.currentTarget.focus();
    if (range && e.currentTarget.contains(range.startContainer)) {
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
    }
    insertData(e.dataTransfer);
}

function handleCopy(e) {
    const selection = window.getSelection();
    if (selection.isCollapsed) return;
    e.preventDefault();
    const lines = readLines(e.currentTarget, { range: selection.getRangeAt(0) });
    e.clipboardData.setData('text/plain', linesToText(lines));
    // Without the theme font, Word switches to Times New Roman instead of the document's own font.
    e.clipboardData.setData('text/html', `<div data-flowpad style="mso-ascii-theme-font:minor-latin;mso-hansi-theme-font:minor-latin">${linesToHtml(lines, true)}</div>`);
    if (e.type === 'cut') document.execCommand('delete');
}

export function initClipboard(editor) {
    editor.addEventListener('paste', handlePaste);
    editor.addEventListener('copy', handleCopy);
    editor.addEventListener('cut', handleCopy);
    editor.addEventListener('drop', handleDrop);
    editor.addEventListener('dragstart', () => { draggingOwnText = true; });
    editor.addEventListener('dragend', () => { draggingOwnText = false; });
}
