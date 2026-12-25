const { test: base, expect, _electron } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const test = base.extend({
  running: async ({ playwright: _playwright }, use, testInfo) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowpad-e2e-'));
    const app = await _electron.launch({ args: ['.'], env: { ...process.env, FLOWPAD_DATA_DIR: dir } });
    // Deleted test notes must not end up in the real Trash.
    await app.evaluate(({ shell }) => {
      globalThis.trashed = [];
      shell.trashItem = async file => { process.getBuiltinModule('fs').unlinkSync(file); globalThis.trashed.push(file); };
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    await use({ app, page, dir });
    if (testInfo.status !== testInfo.expectedStatus) {
      await page.screenshot({ path: testInfo.outputPath('failure.png') }).catch(() => {});
    }
    await app.close();
    expect(errors).toEqual([]);
    await fs.rm(dir, { recursive: true, force: true });
  }
});
async function save(page) {
  await page.keyboard.press('Meta+s');
  await expect(page.locator('#saveStatus')).toHaveText('Saved');
}
async function persisted(page) {
  return page.evaluate(async () => (await window.electronAPI.loadNotes()).notes);
}
async function newNote(page) {
  const old = await page.evaluate(async () => (await import('./src/renderer/state.js')).currentNote.id);
  await page.locator('#newNoteBtn').click();
  await expect.poll(() => page.evaluate(async () => (await import('./src/renderer/state.js')).currentNote.id)).not.toBe(old);
}
async function history(page) {
  if (!await page.locator('#sidebar').evaluate(node => node.classList.contains('open'))) await page.locator('#historyBtn').click();
  await expect(page.locator('#sidebar')).toHaveClass(/open/);
}
const menu = (app, ...labels) => app.evaluate(({ Menu }, path) => {
  let items = Menu.getApplicationMenu().items;
  let item;
  for (const label of path) { item = items.find(entry => entry.label === label); items = item.submenu?.items; }
  item.click();
}, labels);
async function selectAll(page) {
  await page.locator('#editor').focus();
  await page.keyboard.press('Meta+a');
}
async function list(page, type) {
  await page.locator('#formatBtn').click();
  await page.locator(type === 'ordered' ? '#numberedListBtn' : '#bulletListBtn').click();
}

test('startup, empty state, clock and checklist removal', async ({ running: { page } }) => {
  await expect(page.locator('#editorPlaceholder')).toBeVisible();
  await expect(page.locator('#wordCount')).toHaveText('0 words');
  await expect(page.locator('#currentTime')).not.toBeEmpty();
  expect(await page.evaluate(() => ['require' in window, !!window.electronAPI])).toEqual([false, true]);
});

test('word count separates adjacent blocks and resets for a new note', async ({ running: { page } }) => {
  await page.locator('#editor').fill('First\nSecond\nThird');
  await expect(page.locator('#wordCount')).toHaveText('3 words');
  await newNote(page);
  await expect(page.locator('#wordCount')).toHaveText('0 words');
});

test('auto-save persists without a manual save', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Autosaved');
  await expect.poll(async () => (await persisted(page))[0]?.content).toBe('Autosaved');
});

test('exact lines, blank lines, spaces, Unicode and literal Markdown survive reload', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Title\n\n\n  spaced   text\n**literal** _literal_\nFamily 👩‍👩‍👧‍👦 हिंदी\n');
  const original = await page.locator('#editor').innerHTML();
  await save(page);
  expect((await persisted(page))[0].content).toBe(original);
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await history(page);
  await page.locator('.note-item').first().click();
  await expect(page.locator('#editor')).toHaveJSProperty('innerHTML', original);
});

test('clearing all content is saved when switching notes', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Erase me');
  await save(page);
  await page.locator('#editor').fill('');
  await newNote(page);
  expect((await persisted(page))[0].content.replace(/<[^>]*>/g, '')).toBe('');
});

for (const type of ['bullet', 'ordered']) {
  test(`${type} list converts several selected lines and persists`, async ({ running: { page } }) => {
    await page.locator('#editor').fill('Alpha\nBeta\nGamma');
    await selectAll(page);
    await list(page, type);
    await expect(page.locator('#editor li')).toHaveCount(3);
    const html = await page.locator('#editor').innerHTML();
    await save(page);
    expect((await persisted(page))[0].content).toBe(html);
  });
  test(`${type} list splits at the cursor and exits on an empty item`, async ({ running: { page } }) => {
    await page.locator('#editor').fill('AlphaBeta');
    await list(page, type);
    await page.keyboard.press('End');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await expect(page.locator('#editor li')).toHaveText(['Alpha', 'Beta']);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Body');
    await expect(page.locator('#editor li')).toHaveCount(2);
    expect(await page.locator('#editor').innerText()).toContain('Body');
  });
  test(`${type} list preserves inline formatting and supports toggle off`, async ({ running: { page } }) => {
    await page.locator('#editor').fill('Bold words');
    await selectAll(page);
    await page.keyboard.press('Meta+b');
    await list(page, type);
    await expect(page.locator('#editor li b')).toHaveText('Bold words');
    await list(page, type);
    await expect(page.locator('#editor li')).toHaveCount(0);
    await expect(page.locator('#editor b')).toHaveText('Bold words');
  });
}

test('list auto activation, Shift+Enter, nesting, outdent and undo', async ({ running: { page } }) => {
  await page.locator('#editor').focus();
  await page.keyboard.type('- ');
  await page.keyboard.type('Alpha');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Beta');
  await expect(page.locator('#editor li')).toHaveCount(2);
  await page.keyboard.press('Tab');
  await expect(page.locator('#editor ul ul li')).toHaveText('Beta');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#editor ul ul')).toHaveCount(0);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('continuation');
  await expect(page.locator('#editor li')).toHaveCount(2);
  await page.keyboard.press('Meta+z');
  expect(await page.locator('#editor').innerText()).not.toContain('continuation');
});

test('numbered auto activation preserves a non-one start', async ({ running: { page } }) => {
  await page.locator('#editor').focus();
  await page.keyboard.type('5. Five');
  await expect(page.locator('#editor ol')).toHaveAttribute('start', '5');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Six');
  await expect(page.locator('#editor li')).toHaveText(['Five', 'Six']);
  await save(page);
  expect((await persisted(page))[0].content).toContain('start="5"');
});

test('headings, bold, italic, underline and strike persist', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Heading');
  await selectAll(page);
  await page.locator('#formatBtn').click();
  await page.locator('[data-style="title"]').click();
  await expect(page.locator('#editor h1')).toHaveText('Heading');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Body');
  await expect(page.locator('#editor h1')).toHaveCount(1);
  await selectAll(page);
  for (const shortcut of ['Meta+b', 'Meta+i', 'Meta+u', 'Meta+Shift+x']) await page.keyboard.press(shortcut);
  const html = await page.locator('#editor').innerHTML();
  await save(page);
  expect((await persisted(page))[0].content).toBe(html);
  expect((await persisted(page))[0].title).toBe('Heading');
});

test('active note deletion is not resurrected by switching or autosave', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Delete this');
  await save(page);
  await page.keyboard.type(' unsaved');
  await history(page);
  await page.locator('.delete-note').first().click();
  await page.locator('.confirm-delete-btn').click();
  await expect.poll(async () => (await persisted(page)).length).toBe(0);
  await page.locator('#editor').fill('Replacement');
  await save(page);
  const notes = await persisted(page);
  expect(notes).toHaveLength(1);
  expect(notes[0].title).toBe('Replacement');
});

test('delete cancel with Enter on Cancel retains the note', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Keep me');
  await save(page);
  await history(page);
  await page.locator('.delete-note').click();
  await page.locator('.confirm-cancel-btn').focus();
  await page.keyboard.press('Enter');
  expect(await persisted(page)).toHaveLength(1);
  await expect(page.locator('.delete-confirm-overlay')).toHaveCount(0);
});

test('pinning active note keeps unsaved text and pinned sort survives new saves', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Pinned');
  await save(page);
  await page.keyboard.type(' latest');
  await history(page);
  await page.locator('.pin-note').click();
  await expect.poll(async () => (await persisted(page))[0]?.isPinned).toBe(true);
  expect((await persisted(page))[0].content).toContain('latest');
  await newNote(page);
  await page.locator('#editor').fill('Newer unpinned');
  await save(page);
  await history(page);
  await expect(page.locator('.note-item').first()).toHaveClass(/is-pinned/);
});

test('search remains applied after save and matches content', async ({ running: { page } }) => {
  await page.locator('#editor').fill('First\nneedle');
  await save(page);
  await newNote(page);
  await page.locator('#editor').fill('Second');
  await save(page);
  await history(page);
  await page.locator('#searchNotes').fill('needle');
  await expect(page.locator('.note-item')).toHaveCount(1);
  await page.keyboard.press('Meta+s');
  await expect(page.locator('.note-item')).toHaveCount(1);
  await page.locator('#searchNotes').fill('does not exist');
  await expect(page.locator('.no-notes-message')).toBeVisible();
});

test('folder create, rename, move, filter, delete retains active note membership', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Folder note');
  await save(page);
  await history(page);
  await page.locator('#newFolderBtn').click();
  const input = page.locator('#folderTabs input');
  await input.fill('Work');
  await input.press('Enter');
  await expect(page.locator('.folder-tab', { hasText: 'Work' })).toBeVisible();
  await page.locator('.move-note').click();
  await page.locator('#directFolderList .context-menu-item').filter({ hasText: 'Work' }).click();
  await expect.poll(async () => (await persisted(page))[0]?.folderName).toBe('Work');
  const tab = page.locator('.folder-tab', { hasText: 'Work' });
  await tab.click();
  await page.locator('#searchNotes').fill('Folder note');
  await expect(page.locator('.note-item')).toHaveCount(1);
  await tab.click({ button: 'right' });
  await page.locator('[data-action="rename-folder"]').click();
  await input.fill('Renamed');
  await input.press('Enter');
  await page.locator('.folder-tab', { hasText: 'Renamed' }).click({ button: 'right' });
  await page.locator('[data-action="delete-folder"]').click();
  await page.locator('.confirm-delete-btn').click();
  await expect.poll(async () => (await persisted(page))[0]?.folder).toBe(null);
  await page.keyboard.press('Meta+s');
  await expect.poll(async () => (await persisted(page))[0]?.folderName).toBe(null);
});

test('theme, local font, dropdown Escape and settings persist', async ({ running: { page } }) => {
  await page.locator('#themeBtn').click();
  await expect(page.locator('body')).toHaveClass('light-mode');
  await page.locator('#fontBtn').click();
  await page.locator('[data-font="Patrick Hand"]').click();
  await expect(page.locator('#editor')).toHaveCSS('font-family', '"Patrick Hand"');
  await page.locator('#formatBtn').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#formattingDropdownContent')).not.toHaveClass(/show/);
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await expect(page.locator('body')).toHaveClass('light-mode');
  await history(page);
  await page.locator('.note-item').click();
  await expect(page.locator('#editor')).toHaveCSS('font-family', '"Patrick Hand"');
});

test('rapid note creation and switching have distinct ids and retain contents', async ({ running: { page } }) => {
  for (const text of ['One', 'Two', 'Three']) {
    await page.locator('#editor').fill(text);
    await newNote(page);
  }
  const notes = await persisted(page);
  expect(new Set(notes.map(note => note.id)).size).toBe(3);
  expect(notes.map(note => note.title).sort()).toEqual(['One', 'Three', 'Two']);
});

test('save failure retains edits and blocks navigation until retry succeeds', async ({ running: { page, dir } }) => {
  const notesDir = path.join(dir, 'notes');
  await fs.rename(notesDir, notesDir + '-backup');
  await fs.writeFile(notesDir, 'block writes');
  await page.locator('#editor').fill('Keep after failure');
  await page.locator('#newNoteBtn').click();
  await expect(page.locator('#saveStatus')).toContainText('Save failed');
  await expect(page.locator('#editor')).toHaveText('Keep after failure');
  await fs.unlink(notesDir);
  await fs.rename(notesDir + '-backup', notesDir);
  await save(page);
  expect((await persisted(page))[0].title).toBe('Keep after failure');
});

test('close button flushes the last edit before app exits', async ({ running: { app, page, dir } }) => {
  await page.locator('#editor').fill('Saved on close');
  const closed = app.waitForEvent('close');
  await page.locator('#closeBtn').click();
  await closed;
  const files = await fs.readdir(path.join(dir, 'notes'));
  expect(files.filter(file => file.endsWith('.md'))).toHaveLength(1);
  expect(await fs.readFile(path.join(dir, 'notes', files[0]), 'utf8')).toContain('Saved on close');
});

test('unsafe links and path ids rejected; HTML loaded inert; export Markdown', async ({ running: { app, page, dir } }) => {
  const result = await page.evaluate(async () => {
    const now = new Date().toISOString();
    const bad = await window.electronAPI.saveNote({ id: '../escape', content: 'bad' });
    const link = await window.electronAPI.openExternalLink('javascript:alert(1)');
    const saved = await window.electronAPI.saveNote({ id: 'safe', title: 'Safe', content: '<h1 onclick="alert(1)">Title</h1><script>alert(1)</script><div><u>Under</u></div><ul><li>Item</li></ul>', createdAt: now, updatedAt: now });
    return { bad, link, saved };
  });
  expect(result.bad.success).toBe(false);
  expect(result.link.success).toBe(false);
  expect(result.saved.note.content).not.toMatch(/script|onclick/);
  const output = path.join(dir, 'export.md');
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath }); }, output);
  const exported = await page.evaluate(note => window.electronAPI.exportNote(note), result.saved.note);
  expect(exported.success).toBe(true);
  const markdown = await fs.readFile(output, 'utf8');
  expect(markdown).toContain('# Title');
  expect(markdown).toContain('<u>Under</u>');
  expect(markdown).toContain('-   Item');
});

test('concurrent saves, title rename, failed rename and delete ordering are atomic', async ({ running: { page, dir } }) => {
  const result = await page.evaluate(async () => {
    const now = new Date().toISOString();
    const note = { id: 'concurrent', title: 'Original', content: '<div>old</div>', createdAt: now, updatedAt: now };
    return Promise.all(Array.from({ length: 15 }, (_, i) => window.electronAPI.saveNote({ ...note, title: `Title ${i}`, content: `<div>Revision ${i}</div>` })));
  });
  expect(result.every(item => item.success)).toBe(true);
  let files = await fs.readdir(path.join(dir, 'notes'));
  expect(files).toHaveLength(1);
  expect((await persisted(page))[0].content).toBe('<div>Revision 14</div>');
  const collision = path.join(dir, 'notes', 'note_concurrent_Blocked.md');
  await fs.mkdir(collision);
  const failure = await page.evaluate(async () => {
    const [note] = (await window.electronAPI.loadNotes()).notes;
    return window.electronAPI.saveNote({ ...note, title: 'Blocked', content: 'new' });
  });
  expect(failure.success).toBe(false);
  expect((await persisted(page))[0].content).toBe('<div>Revision 14</div>');
  await fs.rmdir(collision);
  await page.evaluate(async () => {
    const [note] = (await window.electronAPI.loadNotes()).notes;
    await Promise.all([window.electronAPI.saveNote({ ...note, content: 'last' }), window.electronAPI.deleteNote(note.id)]);
  });
  expect(await persisted(page)).toEqual([]);
  files = await fs.readdir(path.join(dir, 'notes'));
  expect(files).toEqual([]);
});

test('legacy migration preserves failed source notes and never overwrites newer files', async ({ running: { page, dir } }) => {
  const configPath = path.join(dir, 'flowpad-data.json');
  const now = new Date().toISOString();
  const good = { id: 'migrated', title: 'Legacy', content: '<div>Legacy body</div>', createdAt: now, updatedAt: now };
  const config = JSON.parse(await fs.readFile(configPath, 'utf8').catch(() => '{}'));
  config.notes = [good, { ...good, id: '../invalid' }];
  await fs.writeFile(configPath, JSON.stringify(config));
  await page.evaluate(() => window.electronAPI.triggerMigration());
  const retained = JSON.parse(await fs.readFile(configPath, 'utf8')).notes.length;
  await page.evaluate(note => window.electronAPI.saveNote({ ...note, content: '<div>Newer body</div>' }), good);
  config.notes = [good];
  await fs.writeFile(configPath, JSON.stringify(config));
  await page.evaluate(() => window.electronAPI.triggerMigration());
  const result = { retained, remaining: JSON.parse(await fs.readFile(configPath, 'utf8')).notes.length };
  expect(result).toEqual({ retained: 2, remaining: 0 });
  expect((await persisted(page))[0].content).toBe('<div>Newer body</div>');
});

test('metadata-less Markdown uses a stable id and does not duplicate on save', async ({ running: { page, dir } }) => {
  await fs.writeFile(path.join(dir, 'notes', 'imported.md'), '# Imported\n\n- A\n- B');
  const [first] = await persisted(page);
  const [second] = await persisted(page);
  expect(first.id).toBe(second.id);
  expect(first.content).toContain('<h1>Imported</h1>');
  await page.evaluate(async note => window.electronAPI.saveNote({ ...note, title: 'Changed' }), first);
  expect((await persisted(page))).toHaveLength(1);
  expect((await fs.readdir(path.join(dir, 'notes'))).filter(file => file.endsWith('.md'))).toHaveLength(1);
});

test('drag-to-folder, folder-scoped search, rename metadata and new-note membership', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Outside');
  await save(page);
  await history(page);
  await page.locator('#newFolderBtn').click();
  await page.locator('#folderTabs input').fill('Projects');
  await page.locator('#folderTabs input').press('Enter');
  const tab = page.locator('.folder-tab', { hasText: 'Projects' });
  await expect(tab).toBeVisible();
  await page.locator('.note-item').dragTo(tab);
  await expect.poll(async () => (await persisted(page))[0]?.folderName).toBe('Projects');
  await tab.click();
  await newNote(page);
  await page.locator('#editor').fill('Inside');
  await save(page);
  await history(page);
  await expect(page.locator('.note-item')).toHaveCount(2);
  await tab.click({ button: 'right' });
  await page.locator('[data-action="rename-folder"]').click();
  await page.locator('#folderTabs input').fill('Renamed');
  await page.locator('#folderTabs input').press('Enter');
  await expect.poll(async () => (await persisted(page)).every(note => note.folderName === 'Renamed')).toBe(true);
  await page.locator('.folder-tab', { hasText: 'Renamed' }).click();
  await page.locator('#searchNotes').fill('Missing');
  await expect(page.locator('.note-item')).toHaveCount(0);
});

test('minimize, restore and window bounds persist', async ({ running: { app, page, dir } }) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(720, 580));
  await page.locator('#minimizeBtn').click();
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(true);
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.restore(); win.focus(); });
  await expect.poll(async () => {
    const config = JSON.parse(await fs.readFile(path.join(dir, 'flowpad-data.json'), 'utf8').catch(() => '{}'));
    return config.windowBounds?.width;
  }).toBe(720);
});

test('notes that already use a Surprise font keep it, and new notes contact nobody', async ({ running: { page } }) => {
  const requests = [];
  await page.route('https://fonts.googleapis.com/**', route => { requests.push(route.request().url()); return route.fulfill({ contentType: 'text/css', body: '' }); });
  await expect(page.locator('#surpriseBtn')).toHaveCount(0);
  await page.evaluate(async () => {
    const now = new Date().toISOString();
    await window.electronAPI.saveNote({ id: 'old', title: 'Font note', content: '<div>Font note</div>', fontFamily: 'Space Grotesk', createdAt: now, updatedAt: now });
  });
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  expect(requests).toEqual([]);
  await history(page);
  await page.locator('.note-item').click();
  await expect(page.locator('#editor')).toHaveCSS('font-family', '"Space Grotesk"');
  expect(requests).toHaveLength(1);
});

test('save responses never acknowledge newer edits made during the write', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Old');
  // Issue the save and edit synchronously so the renderer cannot receive its IPC response first.
  await page.evaluate(async () => {
    const notes = await import('./src/renderer/modules/notes/index.js');
    const editor = document.getElementById('editor');
    const saving = notes.saveCurrentNote(editor);
    editor.focus();
    document.execCommand('selectAll');
    document.execCommand('insertText', false, 'Newer');
    await saving;
  });
  await expect(page.locator('#editor')).toHaveText('Newer');
  await expect(page.locator('#saveStatus')).toHaveText('Unsaved changes');
  await save(page);
  expect((await persisted(page))[0].content).toBe('Newer');
});

test('File menu and note menu export the latest text, with list markers', async ({ running: { app, page, dir } }) => {
  await page.locator('#editor').focus();
  await page.keyboard.type('A title');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- One  two');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Nested');
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
  await menu(app, 'File', 'Export Note…');
  const output = path.join(dir, 'note.txt');
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ filePath }); }, output);
  await menu(app, 'File', 'Export Note…');
  await expect(page.locator('#saveStatus')).toHaveText('Exported');
  expect(await fs.readFile(output, 'utf8')).toBe('A title\n\n- One  two\n  - Nested');
  await save(page);
  await fs.rm(output);
  await history(page);
  await page.locator('.note-item').click({ button: 'right' });
  await page.locator('#exportContextMenuItem').click();
  await expect.poll(() => fs.readFile(output, 'utf8').catch(() => '')).toContain('A title');
});

test('deleting a note moves its file to the Trash, and a failure keeps the note', async ({ running: { app, page, dir } }) => {
  await page.locator('#editor').fill('Keep me');
  await save(page);
  const [file] = await fs.readdir(path.join(dir, 'notes'));
  const remove = async () => {
    await page.locator('.note-item').click({ button: 'right' });
    await page.locator('#deleteContextMenuItem').click();
    await expect(page.locator('.delete-confirm-modal')).toContainText('Trash');
    await page.locator('.confirm-delete-btn').click();
  };
  await app.evaluate(({ shell }) => { globalThis.realTrash = shell.trashItem; shell.trashItem = async () => { throw new Error('no trash'); }; });
  await history(page);
  await remove();
  await expect(page.locator('#saveStatus')).toHaveText('Could not delete the note');
  await expect(page.locator('.note-item')).toHaveCount(1);
  await app.evaluate(({ shell }) => { shell.trashItem = globalThis.realTrash; });
  await remove();
  await expect(page.locator('#sidebar')).not.toHaveClass(/open/);
  await history(page);
  await expect(page.locator('.note-item')).toHaveCount(0);
  expect((await app.evaluate(() => globalThis.trashed)).map(name => path.basename(name))).toEqual([file]);
});

test('find counts matches across formatting, steps through them and leaves the note unchanged', async ({ running: { page } }) => {
  const editor = page.locator('#editor');
  const html = '<div>Alpha be<b>ta</b></div><div>BETA (x)</div>' + '<div>filler</div>'.repeat(80) + '<div>be</div><div>ta</div><div>last\u00a0beta</div>';
  await editor.evaluate((element, content) => { element.innerHTML = content; }, html);
  await editor.focus();
  await page.keyboard.press('Meta+f');
  await page.keyboard.type('beta');
  await expect(page.locator('#findCount')).toHaveText('1 of 3');
  await page.keyboard.press('Shift+Enter');
  await expect(page.locator('#findCount')).toHaveText('3 of 3');
  expect(await editor.evaluate(element => element.scrollTop)).toBeGreaterThan(500);
  await page.locator('#findInput').fill('last beta');
  await expect(page.locator('#findCount')).toHaveText('1 of 1');
  await page.locator('#findInput').fill('(x');
  await expect(page.locator('#findCount')).toHaveText('1 of 1');
  await page.locator('#findInput').fill('nope');
  await expect(page.locator('#findCount')).toHaveText('No results');
  await page.locator('#findInput').fill('beta');
  expect(await editor.evaluate(element => element.innerHTML.replaceAll('&nbsp;', '\u00a0'))).toBe(html);
  await page.keyboard.press('Escape');
  await expect(page.locator('#findBar')).toBeHidden();
  expect(await page.evaluate(() => [getSelection().toString(), CSS.highlights.size])).toEqual(['beta', 0]);
  await page.keyboard.type('gamma');
  await expect(editor.locator('div').first()).toHaveText('Alpha gamma');
});

test('text dragged in from another app keeps its lines and lists but not its styling', async ({ running: { page } }) => {
  const editor = page.locator('#editor');
  await editor.fill('Start');
  const drop = data => editor.evaluate((element, items) => {
    const dataTransfer = new DataTransfer();
    for (const [type, value] of Object.entries(items)) dataTransfer.setData(type, value);
    const box = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent('drop', { dataTransfer, clientX: box.right - 260, clientY: box.top + 50, bubbles: true, cancelable: true }));
  }, data);
  await drop({ 'text/plain': ' red\nnext', 'text/html': '<p style="color:red;font-family:Papyrus"> red</p><p>next</p>' });
  await expect(editor).toHaveJSProperty('innerHTML', 'Start red<div>next</div>');
  await page.keyboard.press('Meta+z');
  await expect(editor).toHaveText('Start');
});

test('dragging text within the note moves it, in one undo step', async ({ running: { page } }) => {
  const editor = page.locator('#editor');
  await editor.fill('Move this word here');
  // The system cancels a drag when another test's window takes focus, so try the gesture again.
  await expect(async () => {
    const [from, to, y] = await editor.evaluate(element => {
      const text = element.firstChild;
      getSelection().setBaseAndExtent(text, 0, text, 5);
      const word = getSelection().getRangeAt(0).getBoundingClientRect();
      const line = document.createRange();
      line.selectNodeContents(text);
      return [word.left + 15, line.getBoundingClientRect().right + 2, word.top + word.height / 2];
    });
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.waitForTimeout(200);
    for (let step = 1; step <= 10; step++) {
      await page.mouse.move(from + (to - from) * step / 10, y);
      await page.waitForTimeout(30);
    }
    await page.mouse.up();
    expect(await editor.evaluate(element => element.textContent)).toBe('this word hereMove ');
  }).toPass({ timeout: 15000 });
  await page.keyboard.press('Meta+z');
  await expect(editor).toHaveText('Move this word here');
});

test('window buttons, menus and shortcuts', async ({ running: { app, page } }) => {
  const labels = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap(top => top.submenu.items).map(item => [item.label, item.accelerator]));
  const accelerators = labels.map(([, accelerator]) => accelerator).filter(Boolean);
  expect(new Set(accelerators).size).toBe(accelerators.length);
  expect(labels.map(([label]) => label)).toEqual(expect.arrayContaining(['Check for Updates…', 'Find in Note…', 'Export Note…']));
  await page.locator('#editor').focus();
  await page.keyboard.press('Meta+Shift+h');
  await expect(page.locator('#sidebar')).toHaveClass(/open/);
});

test('Check for Updates reports each outcome', async ({ running: { app } }) => {
  await app.evaluate(({ app: electronApp, autoUpdater, dialog }) => {
    globalThis.shown = [];
    dialog.showMessageBox = async (_window, options) => { globalThis.shown.push(options.message); return { response: 1 }; };
    autoUpdater.checkForUpdates = () => { autoUpdater.emit('checking-for-update'); setImmediate(() => autoUpdater.emit(...globalThis.outcome)); };
    globalThis.packaged = value => Object.defineProperty(electronApp, 'isPackaged', { value, configurable: true });
  });
  const check = async (packaged, ...outcome) => {
    await app.evaluate((_electron, [value, result]) => { globalThis.packaged(value); globalThis.outcome = result; globalThis.shown = []; }, [packaged, outcome]);
    await menu(app, 'flowpad', 'Check for Updates…');
    await expect.poll(() => app.evaluate(() => globalThis.shown.length)).toBe(1);
    return app.evaluate(() => globalThis.shown[0]);
  };
  expect(await check(false)).toContain('only work in the installed app');
  expect(await check(true, 'update-not-available')).toContain('up to date');
  expect(await check(true, 'error', { message: 'offline' })).toContain('Couldn’t check');
  expect(await check(true, 'update-available')).toContain('downloading');
  expect(await check(true)).toContain('downloading');
  await app.evaluate(({ autoUpdater }) => autoUpdater.emit('update-downloaded'));
  expect(await check(true)).toContain('ready to install');
});

test('reload flushes edits that are still waiting for autosave', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Before reload');
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  expect((await persisted(page))[0].content).toBe('Before reload');
});

test('load failure is visible and prevents editing until reload succeeds', async ({ running: { page, dir } }) => {
  const notesDir = path.join(dir, 'notes');
  await fs.rename(notesDir, notesDir + '-backup');
  await fs.writeFile(notesDir, 'blocked');
  await page.reload();
  await expect(page.locator('#saveStatus')).toContainText('Could not load notes');
  await expect(page.locator('#editor')).toHaveAttribute('contenteditable', 'false');
  await fs.unlink(notesDir);
  await fs.rename(notesDir + '-backup', notesDir);
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await expect(page.locator('#editor')).toHaveAttribute('contenteditable', 'true');
});

test('failed save blocks close and allows retry without losing the edit', async ({ running: { page, dir } }) => {
  const notesDir = path.join(dir, 'notes');
  await fs.rename(notesDir, notesDir + '-backup');
  await fs.writeFile(notesDir, 'blocked');
  await page.locator('#editor').fill('Keep open');
  await page.locator('#closeBtn').click();
  await expect(page.locator('#saveStatus')).toContainText('Save failed');
  await expect(page.locator('#editor')).toHaveAttribute('contenteditable', 'true');
  await fs.unlink(notesDir);
  await fs.rename(notesDir + '-backup', notesDir);
  await save(page);
  expect((await persisted(page))[0].content).toBe('Keep open');
});

test('full app restart retains content, font, theme and folder metadata', async ({ running: { app, page, dir } }) => {
  await page.locator('#editor').fill('Restarted\n\nBody');
  await page.locator('#themeBtn').click();
  await page.locator('#fontBtn').click();
  await page.locator('[data-font="Baskervville"]').click();
  await save(page);
  await app.close();
  const restarted = await _electron.launch({ args: ['.'], env: { ...process.env, FLOWPAD_DATA_DIR: dir } });
  try {
    const window = await restarted.firstWindow();
    await window.waitForFunction(() => document.body.dataset.ready === 'true');
    await expect(window.locator('body')).toHaveClass('light-mode');
    await history(window);
    await window.locator('.note-item').first().click();
    await expect(window.locator('#editor')).toHaveText('RestartedBody');
    expect((await persisted(window))[0].content).toContain('<div><br></div>');
    await expect(window.locator('#editor')).toHaveCSS('font-family', 'Baskervville');
  } finally { await restarted.close(); }
});

test('plain quote continuation splits at caret and exits on empty quote', async ({ running: { page } }) => {
  await page.locator('#editor').fill('> AlphaBeta');
  await page.keyboard.press('End');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  expect(await page.locator('#editor').innerText()).toContain('> Alpha\n> Beta');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Body');
  expect(await page.locator('#editor').innerText()).toContain('\nBody');
  await save(page);
  expect((await persisted(page))[0].content).toContain('&gt; Beta');
});

test('malformed imported ids are reported without injecting sidebar markup', async ({ running: { page, dir } }) => {
  await fs.writeFile(path.join(dir, 'notes', 'malformed.md'), '---\nid: "bad\\\"id"\ntitle: "Bad"\n---\n\nKeep original');
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await expect(page.locator('#saveStatus')).toContainText('1 note file');
  expect((await persisted(page)).length).toBe(0);
  expect(await fs.readFile(path.join(dir, 'notes', 'malformed.md'), 'utf8')).toContain('Keep original');
});

test('folder rename can be cancelled and empty new folders are removed', async ({ running: { page } }) => {
  await history(page);
  await page.locator('#newFolderBtn').click();
  const input = page.locator('#folderTabs input');
  await input.press('Escape');
  await expect(page.locator('.folder-tab')).toHaveCount(1);
  await page.locator('#newFolderBtn').click();
  await input.fill('');
  await input.press('Enter');
  await expect(page.locator('.folder-tab')).toHaveCount(1);
  expect(await page.evaluate(async () => (await window.electronAPI.getFolders()).folders)).toEqual([]);
});

test('undo and redo stay within the current note after a switch', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Original note');
  await newNote(page);
  await page.keyboard.insertText('Second note');
  await page.keyboard.press('Meta+z');
  await expect(page.locator('#editor')).toHaveText('');
  await page.keyboard.press('Meta+Shift+z');
  await expect(page.locator('#editor')).toHaveText('Second note');
  await save(page);
  const notes = await persisted(page);
  expect(notes.map(note => note.title).sort()).toEqual(['Original note', 'Second note']);
});

test('Backspace at a list boundary keeps both item texts', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Alpha\nBeta');
  await selectAll(page);
  await list(page, 'bullet');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  const text = await page.locator('#editor').innerText();
  expect(text).toContain('Alpha');
  expect(text).toContain('Beta');
  await save(page);
  expect((await persisted(page))[0].content).toContain('Beta');
});

test('folder mutations and stale note saves cannot overwrite content or restore deleted folders', async ({ running: { page } }) => {
  const result = await page.evaluate(async () => {
    const now = new Date().toISOString();
    const folder = { id: 'race-folder', name: 'Old', createdAt: now };
    await window.electronAPI.saveFolder(folder);
    const note = { id: 'race-note', title: 'Race', content: 'Original', createdAt: now, updatedAt: now, folder: folder.id, folderName: folder.name };
    await window.electronAPI.saveNote(note);
    await Promise.all([
      window.electronAPI.saveFolder({ ...folder, name: 'Renamed' }),
      window.electronAPI.saveNote({ ...note, content: 'Latest after rename' })
    ]);
    const renamed = (await window.electronAPI.loadNotes()).notes[0];
    await Promise.all([
      window.electronAPI.deleteFolder(folder.id),
      window.electronAPI.saveNote({ ...renamed, content: 'Latest after deletion' })
    ]);
    return { renamed, deleted: (await window.electronAPI.loadNotes()).notes[0] };
  });
  expect(result.renamed.content).toBe('Latest after rename');
  expect(result.renamed.folderName).toBe('Renamed');
  expect(result.deleted.content).toBe('Latest after deletion');
  expect(result.deleted.folder).toBe(null);
  expect(result.deleted.folderName).toBe(null);
});

for (const marker of ['-', '*', '•']) {
  test(`list reactivates with ${marker} after exiting an earlier list`, async ({ running: { page } }) => {
    await page.locator('#editor').fill('hello');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('* first');
    await page.keyboard.press('Enter');
    await page.keyboard.type('second');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type(`${marker} `);
    await expect(page.locator('#editor li')).toHaveCount(3);
    await page.keyboard.type('again');
    await page.keyboard.press('Enter');
    await page.keyboard.type('continued');
    await expect(page.locator('#editor li')).toHaveText(['first', 'second', 'again', 'continued']);
    await expect(page.locator('#editor ul').first()).toHaveAttribute('data-marker', 'bullet');
    const style = marker === '-' ? 'dash' : 'bullet';
    await expect(page.locator('#editor li').nth(2)).toHaveAttribute('data-marker', style);
    const markerContent = await page.locator('#editor li').last().evaluate(item => getComputedStyle(item, '::marker').content);
    expect(markerContent).toContain(marker === '-' ? '-' : '•');
  });
}

test('list activation starts at the logical line after Shift+Enter', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Body text');
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('- again');
  await expect(page.locator('#editor ul[data-marker="dash"] li')).toHaveText('again');
  expect(await page.locator('#editor').innerText()).toContain('Body text');
});

test('dash and dot markers stay distinct through nesting, continuation, save and reopening', async ({ running: { page } }) => {
  await page.locator('#editor').focus();
  await page.keyboard.type('- Dash one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Dash two');
  await page.keyboard.press('Tab');
  expect(await page.locator('#editor li').last().evaluate(item => getComputedStyle(item, '::marker').content)).toContain('-');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('* Dot one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Dot two');
  const markers = () => page.locator('#editor li').evaluateAll(items => items.map(item => getComputedStyle(item, '::marker').content));
  expect(await markers()).toEqual(['"-  "', '"-  "', '"•  "', '"•  "']);
  await save(page);
  const html = await page.locator('#editor').innerHTML();
  expect((await persisted(page))[0].content).toBe(html);
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await history(page);
  await page.locator('.note-item').first().click();
  expect(await markers()).toEqual(['"-  "', '"-  "', '"•  "', '"•  "']);
});

test('numbered list reactivates after an earlier bullet list', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Title');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('* First');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('3. Third');
  await expect(page.locator('#editor ol')).toHaveAttribute('start', '3');
  await expect(page.locator('#editor ol li')).toHaveText('Third');
});

test('Backspace at the start of an item lifts it out without joining lines', async ({ running: { page } }) => {
  await page.locator('#editor').focus();
  await page.keyboard.type('- One');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Kid');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(page.locator('#editor > ul > li')).toHaveText(['One', 'Kid']);
  await page.keyboard.press('Backspace');
  await expect(page.locator('#editor li')).toHaveText(['One']);
  await expect(page.locator('#editor > div')).toHaveText('Kid');
});

test('list keys and buttons keep the list valid', async ({ running: { page } }) => {
  const editor = page.locator('#editor');
  await editor.focus();
  await page.keyboard.type('1) One');
  await expect(page.locator('#editor ol > li')).toHaveText('One');
  await page.keyboard.press('Tab');
  await expect(page.locator('#editor ol ol')).toHaveCount(0);
  await newNote(page);
  await page.keyboard.type('- Dash');
  await list(page, 'bullet');
  await expect(page.locator('#editor li')).toHaveAttribute('data-marker', 'bullet');
  await page.locator('#formatBtn').click();
  await page.locator('[data-style="title"]').click();
  await expect(editor).toHaveJSProperty('innerHTML', '<h1>Dash</h1>');
});

test('imported nested lists stay valid when an item is outdented', async ({ running: { page, dir } }) => {
  await fs.writeFile(path.join(dir, 'notes', 'nested.md'), '- A\n  - B\n  - C\n- D');
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true');
  await history(page);
  await page.locator('.note-item').click();
  await page.locator('#editor ul ul li').first().click();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#editor li li')).toHaveCount(0);
  await expect(page.locator('#editor li')).toHaveText(['A', 'B', 'C', 'D']);
});

test('opening history shows unsaved text, and an untouched note is never saved', async ({ running: { page } }) => {
  await page.locator('#editor').fill('Not saved yet');
  await history(page);
  await expect(page.locator('.note-item-title')).toHaveText('Not saved yet');
  await newNote(page);
  await page.locator('#formatBtn').click();
  await page.locator('#boldBtn').click();
  await newNote(page);
  expect(await persisted(page)).toHaveLength(1);
});

test('undo goes back one word at a time', async ({ running: { page } }) => {
  await page.locator('#editor').focus();
  await page.keyboard.type('one two three');
  await page.keyboard.press('Meta+z');
  await expect.poll(() => page.locator('#editor').evaluate(editor => editor.textContent)).toBe('one two ');
});

// Quick note takes focus from every other app, which interrupts another window entering fullscreen.
test.describe('window focus', () => {
  test.describe.configure({ mode: 'serial' });

  test('fullscreen UI follows fullscreenchange and Escape', async ({ running: { app, page } }) => {
    const entered = app.evaluate(({ BrowserWindow }) => new Promise(resolve => BrowserWindow.getAllWindows()[0].once('enter-full-screen', () => resolve(true))));
    await page.locator('#fullscreenBtn').click();
    await entered;
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expect(page.locator('.app-container')).toHaveClass(/fullscreen-mode/);
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
    await expect(page.locator('.app-container')).not.toHaveClass(/fullscreen-mode/);
  });

  test('quick note brings a minimized window back with an empty, focused note', async ({ running: { app, page } }) => {
    await page.locator('#editor').fill('First');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(true);
    await menu(app, 'File', 'Quick Note from Any App');
    await expect(page.locator('#editor')).toHaveText('');
    await expect(page.locator('#editor')).toBeFocused();
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(false);
    expect((await persisted(page)).map(note => note.content)).toEqual(['First']);
  });
});

// The system clipboard is shared, so these must not run at the same time.
test.describe('clipboard', () => {
  test.describe.configure({ mode: 'serial' });
  const write = (app, items) => app.evaluate(({ clipboard, ClipboardItem }, data) => clipboard.write([new ClipboardItem(data)]), items);
  const read = app => app.evaluate(async ({ clipboard }) => {
    const [item] = await clipboard.read();
    return { text: await clipboard.readText(), html: await (await item.getType('text/html')).text() };
  });
  const lines = page => page.locator('#editor').evaluate(editor => [...editor.children].map(line => line.textContent).join('\n'));

  test('plain-text paste inserts at caret, preserves emoji and supports undo', async ({ running: { app, page } }) => {
    await page.locator('#editor').fill('leftright');
    await page.keyboard.press('Home');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await app.evaluate(({ clipboard }) => clipboard.writeText('👩‍👩‍👧‍👦\n\nहिंदी'));
    await page.keyboard.press('Meta+v');
    expect(await page.locator('#editor').innerText()).toContain('left👩‍👩‍👧‍👦');
    expect(await page.locator('#editor').innerText()).toContain('हिंदीright');
    await page.keyboard.press('Meta+z');
    await expect(page.locator('#editor')).toHaveText('leftright');
    await page.keyboard.type(' typed');
    await page.keyboard.press('Meta+v');
    await page.keyboard.press('Meta+z');
    expect(await page.locator('#editor').innerText()).toMatch(/typed/);
  });

  test('context menu copy, cut, paste, select all and undo preserve the editing selection', async ({ running: { app, page } }) => {
    await page.locator('#editor').fill('Copy this');
    await selectAll(page);
    await page.locator('#editor').click({ button: 'right' });
    await page.locator('#editorContextMenu [data-action="copy"]').click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Copy this');
    await page.locator('#editor').click({ button: 'right' });
    await page.locator('#editorContextMenu [data-action="cut"]').click();
    await expect(page.locator('#editor')).toHaveText('');
    await page.locator('#editor').click({ button: 'right' });
    await page.locator('#editorContextMenu [data-action="paste"]').click();
    await expect(page.locator('#editor')).toHaveText('Copy this');
    await page.keyboard.press('Meta+z');
    await expect(page.locator('#editor')).toHaveText('');
  });

  test('copy gives other apps one line per line, with list markers and no Flowpad styling', async ({ running: { app, page } }) => {
    await page.locator('#editor').focus();
    await page.keyboard.type('One');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- Dash');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Nested');
    await selectAll(page);
    await page.keyboard.press('Meta+c');
    const { text, html } = await read(app);
    expect(text).toBe('One\n\n- Dash\n  - Nested');
    expect(html).toContain('<p style="margin:0">One</p><p style="margin:0"><br></p>');
    // Checked in Word: it ignores margins on the list and adds gaps unless each item has its own.
    expect(html).toMatch(/<li style="margin:0"[^>]*>Dash<ul/);
    expect(html).not.toMatch(/color|font-family|font-size|line-height/);
  });

  test('copying within Flowpad keeps formatting, spacing and numbering', async ({ running: { app, page } }) => {
    const html = '<h1>Title</h1><div>a <b>bold</b>  two\tspaces</div><div><br></div><div><br></div><ol start="4"><li>four</li><ol><li>sub</li></ol><li>five</li></ol><div>end</div>';
    await page.locator('#editor').evaluate((editor, content) => { editor.innerHTML = content; }, html);
    await selectAll(page);
    await page.keyboard.press('Meta+x');
    await expect(page.locator('#editor')).toHaveText('');
    await page.keyboard.press('Meta+v');
    // Chromium may keep the line that was empty as a wrapper, which does not change what is shown.
    await expect.poll(() => page.locator('#editor').evaluate(editor => editor.innerHTML.replace(/^<div>(<h1>.*)<\/div>$/s, '$1'))).toBe(html);
    expect((await read(app)).text).toContain('4. four\n  1. sub\n5. five');
  });

  test('Word and web lists paste as lists without foreign styling or extra gaps', async ({ running: { app, page } }) => {
    const item = (level, marker, text) => `<p class=MsoListParagraph style='mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${marker}<span>&nbsp;&nbsp; </span></span><![endif]>${text}</p>`;
    await write(app, { 'text/plain': 'x', 'text/html': `<p class=MsoNormal style='line-height:200%'><span style='color:red'>First\r\nline</span></p>${item(1, '·', 'One')}${item(2, 'o', 'Two')}${item(1, '3.', "Three<span style='mso-tab-count:1'>&nbsp;&nbsp; </span>tab")}` });
    await page.locator('#editor').focus();
    await page.keyboard.press('Meta+v');
    await expect(page.locator('#editor')).toHaveJSProperty('innerHTML', '<div>First line</div><ul data-marker="bullet"><li data-marker="bullet">One</li><ul data-marker="bullet"><li data-marker="bullet">Two</li></ul></ul><ol start="3"><li>Three\ttab</li></ol>');
    await newNote(page);
    await write(app, { 'text/plain': 'x', 'text/html': '<p>Intro</p>\n<ul>\n <li onclick="bad()">One</li>\n <li><p>Two</p><script>bad()</script></li>\n</ul>\n<p>End</p>' });
    await page.keyboard.press('Meta+v');
    await expect(page.locator('#editor')).toHaveJSProperty('innerHTML', '<div>Intro</div><div><br></div><ul data-marker="bullet"><li data-marker="bullet">One</li><li data-marker="bullet">Two</li></ul><div><br></div><div>End</div>');
  });

  test('thousands of pasted lines arrive exactly and quickly', async ({ running: { app, page } }) => {
    const text = Array.from({ length: 4000 }, (_, i) => i % 5 ? `  line <${i}> & more` : '').join('\n').trimStart();
    await write(app, { 'text/plain': text });
    await page.locator('#editor').focus();
    await page.keyboard.press('Meta+v');
    // One paragraph at a time this took over 40 seconds.
    await expect.poll(() => lines(page), { timeout: 5000 }).toBe(text);
  });
});
