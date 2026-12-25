// ===== FLOWPAD RENDERER MAIN =====
// Entry point for the renderer process using ES6 modules

// State
import * as state from './state.js';

// Utilities
import { focusEditor, getNoteText } from './utils/dom.js';
import { formatTime } from './utils/time.js';

// UI Modules
import { initTheme, applyTheme } from './modules/ui/theme.js';
import { initDropdowns, closeAllDropdowns } from './modules/ui/dropdowns.js';
import { initFullscreen, toggleFullscreen } from './modules/ui/fullscreen.js';
import { initContextMenu, setNoteContextCallbacks, showMoveNoteMenu, showFolderContextMenu } from './modules/ui/contextMenu.js';

// Sidebar
import { initSidebar, closeSidebar, isSidebarOpen, toggleSidebar, renderNotesList } from './modules/sidebar/index.js';

// Notes
import {
    loadNote,
    createNewNote,
    saveCurrentNote,
    deleteNote as deleteNoteHandler,
    togglePinNote,
    loadNotes,
    withLiveContent
} from './modules/notes/index.js';

// Editor
import {
    initEditor,
    initFormatting,
    handleListKey,
    executeCommand,
    openFind,
    htmlToText
} from './modules/editor/index.js';

// Folders
import { initFolders } from './modules/folders/index.js';

// ===== CONSTANTS =====
const placeholderTexts = [
    "Start writing your note...",
    "Let your thoughts flow here...",
    "Capture your ideas...",
    "Write freely, edit later...",
    "Begin your journey here...",
    "What's on your mind today?",
    "Create something wonderful..."
];

// Platform detection
const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;

// ===== DOM ELEMENTS =====
let editor;
let editorPlaceholder;
let wordCount;
let currentTime;
let searchNotes;
let newNoteBtn;

// ===== INITIALIZATION =====
async function initialize() {
    // Get DOM references
    editor = document.getElementById('editor');
    editorPlaceholder = document.getElementById('editorPlaceholder');
    wordCount = document.getElementById('wordCount');
    currentTime = document.getElementById('currentTime');
    searchNotes = document.getElementById('searchNotes');
    newNoteBtn = document.getElementById('newNoteBtn');

    window.electronAPI.onBeforeClose(async () => {
        clearTimeout(autoSaveTimeout);
        editor.contentEditable = 'false';
        const saved = !state.currentNote || state.currentNote.originalContent === editor.innerHTML || await handleSaveCurrentNote();
        if (!saved) editor.contentEditable = 'true';
        window.electronAPI.finishClose(saved);
    });

    // Set random placeholder text and ensure it's visible initially
    const randomIndex = Math.floor(Math.random() * placeholderTexts.length);
    editorPlaceholder.textContent = placeholderTexts[randomIndex];
    editorPlaceholder.classList.remove('hidden');

    // Load settings
    await loadSettings();

    // Initialize UI modules FIRST (so DOM refs are ready)
    initTheme();
    initDropdowns();
    initFullscreen();
    initSidebar(() => {
        autoSave();
        renderNotes();
    });
    initContextMenu(executeCommand);
    initEditor(editor, editorPlaceholder, wordCount, handleEditorInput);
    initFormatting();

    // Set up context menu callbacks for note operations
    setNoteContextCallbacks(handleDeleteNote, doRenderNotesList, handleTogglePinNote, handleExportNote);

    // THEN load data and render
    await loadFolders();
    initFolders(doRenderNotesList, showFolderContextMenu); // Initialize folder tabs with callbacks
    await loadNotes();

    // Setup event listeners
    setupEventListeners();

    // Update tooltips
    updateTooltips();

    // Start clock
    updateTime();
    setInterval(updateTime, 1000);

    // Apply settings
    applySettings();

    // Create initial note if needed
    if (state.allNotes.length === 0 || !state.currentNote) {
        await handleCreateNewNote();
    } else if (state.currentNote) {
        applyNoteFontSettings();
    }

    document.body.dataset.ready = 'true';

    // Auto-save timer (backup - runs every 30s)
    setInterval(autoSave, 30000);
}

// ===== SETTINGS =====
async function loadSettings() {
    try {
        const result = await window.electronAPI.getAppSettings();
        if (result) {
            state.setSettings(result);
        }
    } catch (error) {
        console.error('Error loading settings:', error);
    }
}

function applySettings() {
    editor.style.fontSize = '18px';
    editor.style.fontFamily = state.settings.fontFamily;
    editorPlaceholder.style.fontFamily = state.settings.fontFamily;
    editorPlaceholder.style.fontSize = '18px';

    document.querySelectorAll('.font-option').forEach(option => {
        option.classList.remove('active');
        if (option.dataset.font === state.settings.fontFamily) {
            option.classList.add('active');
        }
    });

    document.querySelectorAll('.size-option').forEach(option => {
        option.classList.remove('active');
        if (option.dataset.style === 'body') {
            option.classList.add('active');
        }
    });

    applyTheme();

    if (state.settings.wordWrap) {
        editor.style.whiteSpace = 'pre-wrap';
    } else {
        editor.style.whiteSpace = 'pre';
    }
}

function applyNoteFontSettings() {
    if (!state.currentNote) return;

    editor.style.fontSize = '18px';
    editor.style.fontFamily = state.currentNote.fontFamily;
    if (googleFonts.includes(state.currentNote.fontFamily)) loadGoogleFont(state.currentNote.fontFamily);
    editorPlaceholder.style.fontFamily = state.currentNote.fontFamily;
    editorPlaceholder.style.fontSize = '18px';
    state.setActiveTextStyle('body');

    document.querySelectorAll('.font-option').forEach(option => {
        option.classList.remove('active');
        if (option.dataset.font === state.currentNote.fontFamily) {
            option.classList.add('active');
        }
    });

    document.querySelectorAll('.size-option').forEach(option => {
        option.classList.remove('active');
        if (option.dataset.style === 'body') {
            option.classList.add('active');
        }
    });
}



// ===== FOLDERS =====
async function loadFolders() {
    try {
        const result = await window.electronAPI.getFolders();
        if (result.success) {
            state.setAllFolders(result.folders);
        }
    } catch (error) {
        console.error('Error loading folders:', error);
    }
}

// ===== NOTES =====
// Opening the sidebar renders it, so a closed one never needs rebuilding.
function doRenderNotesList() {
    if (isSidebarOpen()) renderNotes();
}

function renderNotes() {
    const query = searchNotes?.value.toLowerCase().trim();
    const notes = query ? state.allNotes.filter(note =>
        (state.currentFolder === 'all' || note.folder === state.currentFolder) &&
        ((note.title || '').toLowerCase().includes(query) || getNoteText(note).search.includes(query))) : null;
    renderNotesList(notes, handleLoadNote, handleDeleteNote, showMoveNoteMenu, handleTogglePinNote);
}

async function handleTogglePinNote(note) {
    await togglePinNote(note, doRenderNotesList);
}

let pendingTransition = Promise.resolve();
function handleLoadNote(note) {
    pendingTransition = pendingTransition.then(() => loadNote(note, editor, handleSaveCurrentNote, applyNoteFontSettings, editorPlaceholder, wordCount));
    return pendingTransition;
}

function handleCreateNewNote() {
    pendingTransition = pendingTransition.then(() => createNewNote(editor, handleSaveCurrentNote, applyNoteFontSettings, placeholderTexts, editorPlaceholder));
    return pendingTransition;
}

async function handleSaveCurrentNote() {
    // Pass callbacks for sidebar updates - no full reload needed
    return await saveCurrentNote(editor, { renderList: doRenderNotesList });
}

async function handleDeleteNote(noteId) {
    await deleteNoteHandler(noteId, handleCreateNewNote, doRenderNotesList);
}

async function handleExportNote(note) {
    const live = withLiveContent(note);
    const result = await window.electronAPI.exportNote({ ...live, text: htmlToText(live.content) });
    if (result.error === 'Export cancelled') return;
    document.getElementById('saveStatus').textContent = result.success ? 'Exported' : 'Export failed';
}

// ===== AUTO-SAVE =====
let autoSaveTimeout;
function autoSave() {
    clearTimeout(autoSaveTimeout);
    if (state.currentNote && state.isNoteDirty && state.currentNote.originalContent !== editor.innerHTML) return handleSaveCurrentNote();
}

// Runs on every keystroke: anything that reads the whole note belongs in autoSave.
function handleEditorInput() {
    if (!state.currentNote) return;
    state.setIsNoteDirty(true);
    clearTimeout(autoSaveTimeout);
    autoSaveTimeout = setTimeout(autoSave, 1500);
}

// ===== KEYBOARD HANDLING =====
function handleKeyDown(e) {
    // List keys
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Backspace') {
        if (handleListKey(e)) {
            return;
        }
    }

    // Save shortcut
    if ((isMac ? e.metaKey : e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        handleSaveCurrentNote();
        return;
    }

    // New note shortcut
    if ((isMac ? e.metaKey : e.ctrlKey) && e.key === 'n') {
        e.preventDefault();
        handleCreateNewNote();
        return;
    }

    // Bold
    if ((isMac ? e.metaKey : e.ctrlKey) && e.key === 'b') {
        e.preventDefault();
        executeCommand('bold');
        return;
    }

    // Italic
    if ((isMac ? e.metaKey : e.ctrlKey) && e.key === 'i') {
        e.preventDefault();
        executeCommand('italic');
        return;
    }

    // Underline
    if ((isMac ? e.metaKey : e.ctrlKey) && e.key === 'u') {
        e.preventDefault();
        executeCommand('underline');
        return;
    }

    // Strikethrough
    if ((isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && (e.key === 'x' || e.key === 'X')) {
        e.preventDefault();
        executeCommand('strikethrough');
        return;
    }

    // Find in note
    if ((isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && e.key === 'f') {
        e.preventDefault();
        openFind();
        return;
    }

    // Toggle history
    if ((isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        toggleSidebar();
        return;
    }

    // Dismiss open sidebar or menus on Escape instead of quitting app
    if (e.key === 'Escape') {
        closeAllDropdowns();
        const sidebar = document.getElementById('sidebar');
        if (sidebar && sidebar.classList.contains('open')) {
            closeSidebar();
            return;
        }
        document.querySelectorAll('.font-family-dropdown-content, .formatting-dropdown-content, .editor-context-menu, .note-context-menu, .folder-context-menu').forEach(menu => {
            menu.style.display = 'none';
        });
        return;
    }
}

// ===== SEARCH =====
function handleSearch() {
    doRenderNotesList();
}

// ===== FONT MANAGEMENT =====
function updateFontFamily(family) {
    if (!state.currentNote) return;

    state.currentNote.fontFamily = family;
    editor.style.fontFamily = family;
    editorPlaceholder.style.fontFamily = family;

    document.querySelectorAll('.font-option').forEach(option => {
        option.classList.remove('active');
        if (option.dataset.font === family) {
            option.classList.add('active');
        }
    });

    handleSaveCurrentNote();
}

// The Surprise button used to pick from these, and older notes still use them.
const googleFonts = [
    'Inter', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Raleway', 'Source Sans Pro',
    'Playfair Display', 'Merriweather', 'Lora', 'Crimson Text', 'Libre Baskerville', 'PT Serif',
    'Roboto Slab', 'Oswald', 'Bebas Neue', 'Anton', 'Fjalla One', 'Righteous', 'Bangers',
    'Dancing Script', 'Pacifico', 'Satisfy', 'Great Vibes', 'Caveat', 'Kalam', 'Permanent Marker',
    'Comfortaa', 'Quicksand', 'Nunito', 'Ubuntu', 'Rubik', 'Work Sans', 'Fira Sans',
    'Cabin', 'Varela Round', 'Muli', 'Titillium Web', 'Josefin Sans', 'Dosis', 'Abel',
    'Barlow', 'IBM Plex Sans', 'Space Grotesk', 'DM Sans', 'Plus Jakarta Sans', 'Manrope',
    'Sora', 'Outfit', 'Epilogue', 'Figtree', 'Geist', 'Instrument Sans', 'Archivo',
    'Cormorant Garamond', 'Cormorant', 'Cinzel', 'Abril Fatface', 'Bodoni Moda', 'Fraunces',
    'Space Mono', 'JetBrains Mono', 'Fira Code', 'Source Code Pro', 'Inconsolata', 'Courier Prime'
];

// Cache for loaded fonts to avoid reloading
const loadedFonts = new Set();

// Load a Google Font dynamically
function loadGoogleFont(fontName) {
    // Normalize font name for Google Fonts API (replace spaces with +)
    const fontNameNormalized = encodeURIComponent(fontName).replace(/%20/g, '+');

    // Check if already loaded
    if (loadedFonts.has(fontName)) {
        return;
    }

    // Create link element to load font
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${fontNameNormalized}:wght@400;500;600;700&display=swap`;

    // Add to document head
    document.head.appendChild(link);

    // Mark as loaded
    loadedFonts.add(fontName);
}

// ===== TIME DISPLAY =====
function updateTime() {
    const now = new Date();
    currentTime.textContent = formatTime(now);
}

// ===== TOOLTIPS =====
function updateTooltips() {
    const modKey = isMac ? 'Cmd' : 'Ctrl';

    const boldBtn = document.getElementById('boldBtn');
    const italicBtn = document.getElementById('italicBtn');
    const underlineBtn = document.getElementById('underlineBtn');
    const historyBtn = document.getElementById('historyBtn');

    if (boldBtn) boldBtn.title = `Bold (${modKey}+B)`;
    if (italicBtn) italicBtn.title = `Italic (${modKey}+I)`;
    if (underlineBtn) underlineBtn.title = `Underline (${modKey}+U)`;
    if (newNoteBtn) newNoteBtn.title = `New Note (${modKey}+N)`;
    if (historyBtn) historyBtn.title = `Toggle History (${modKey}+Shift+H)`;
}

// ===== EVENT LISTENERS =====
function setupEventListeners() {
    // New note button
    newNoteBtn?.addEventListener('click', handleCreateNewNote);

    // Window controls
    document.getElementById('minimizeBtn')?.addEventListener('click', () => {
        window.electronAPI.minimizeWindow();
    });

    document.getElementById('closeBtn')?.addEventListener('click', () => {
        window.electronAPI.closeApp();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', e => {
        if (e.target === editor || e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && ['s', 'n', 'h', 'f'].includes(e.key.toLowerCase()))) handleKeyDown(e);
    });

    // Search
    searchNotes?.addEventListener('input', handleSearch);

    // Font options
    document.querySelectorAll('.font-option').forEach(option => {
        option.addEventListener('click', (e) => {
            const font = e.target.dataset.font;
            updateFontFamily(font);
        });
    });

    // Menu event listeners
    window.electronAPI.onNewNote(handleCreateNewNote);
    window.electronAPI.onSaveNote(handleSaveCurrentNote);
    window.electronAPI.onExportNote(() => state.currentNote && handleExportNote(state.currentNote));
    window.electronAPI.onFindInNote(openFind);
    window.electronAPI.onToggleHistory(toggleSidebar);
    window.electronAPI.onToggleFullscreen(toggleFullscreen);
}

// ===== START APPLICATION =====
document.addEventListener('DOMContentLoaded', () => initialize().catch(error => {
    console.error('Unable to open notes:', error);
    editor.contentEditable = 'false';
    document.getElementById('saveStatus').textContent = 'Could not load notes — check folder access and reload';
}));

// Focus management
window.addEventListener('load', () => {
    focusEditor(editor, false);
});

// Native Reload must not discard the edit waiting for the autosave debounce.
let savingBeforeReload = false;
window.addEventListener('beforeunload', event => {
    if (!state.currentNote || state.currentNote.originalContent === editor.innerHTML) return;
    event.preventDefault();
    event.returnValue = false;
    if (savingBeforeReload) return;
    savingBeforeReload = true;
    (async () => {
        do {
            if (!await handleSaveCurrentNote()) {
                savingBeforeReload = false;
                return;
            }
        } while (state.currentNote.originalContent !== editor.innerHTML);
        savingBeforeReload = false;
        window.location.reload();
    })();
});
