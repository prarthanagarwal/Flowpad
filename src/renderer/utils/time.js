// ===== TIME UTILITIES =====
// Time and date formatting functions

// Get formatted time string
export function formatTime(date = new Date()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// Creating a formatter costs far more than using one. Rebuild them when the computer changes time zone.
let formats;
function getFormats(now) {
    const offset = now.getTimezoneOffset();
    if (formats?.offset !== offset) {
        formats = {
            offset,
            time: new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' }),
            day: new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' }),
            date: new Intl.DateTimeFormat([], { month: 'short', day: 'numeric', year: 'numeric' })
        };
    }
    return formats;
}

// Get display text for note (time for recent, date for older)
export function getDisplayTextForNote(note) {
    const noteDate = new Date(note.updatedAt);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const noteDateOnly = new Date(noteDate.getFullYear(), noteDate.getMonth(), noteDate.getDate());

    // Show time for today and yesterday
    if (noteDateOnly.getTime() === today.getTime() || noteDateOnly.getTime() === yesterday.getTime()) {
        return getFormats(now).time.format(noteDate);
    }

    // Show date for older entries
    const currentYear = now.getFullYear();
    const noteYear = noteDate.getFullYear();

    // If it's the same year, show month and day
    if (noteYear === currentYear) {
        return getFormats(now).day.format(noteDate);
    }

    // If it's a different year, show month, day, and year
    return getFormats(now).date.format(noteDate);
}

// Categorize notes by time periods with Pinned at top
export function categorizeNotesByTime(notes) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const sevenDaysAgo = new Date(today);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const thirtyDaysAgo = new Date(today);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const categories = {
        'Pinned': [],
        'Today': [],
        'Yesterday': [],
        'Last 7 days': [],
        'Last 30 days': [],
        'Older': []
    };

    notes.forEach(note => {
        if (note.isPinned) {
            categories['Pinned'].push(note);
            return;
        }

        const noteDate = new Date(note.updatedAt);
        const noteDateOnly = new Date(noteDate.getFullYear(), noteDate.getMonth(), noteDate.getDate());

        if (noteDateOnly.getTime() === today.getTime()) {
            categories['Today'].push(note);
        } else if (noteDateOnly.getTime() === yesterday.getTime()) {
            categories['Yesterday'].push(note);
        } else if (noteDate >= sevenDaysAgo) {
            categories['Last 7 days'].push(note);
        } else if (noteDate >= thirtyDaysAgo) {
            categories['Last 30 days'].push(note);
        } else {
            categories['Older'].push(note);
        }
    });

    // Sort notes within each category by update time (newest first)
    Object.keys(categories).forEach(key => {
        categories[key].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
    });

    return categories;
}
