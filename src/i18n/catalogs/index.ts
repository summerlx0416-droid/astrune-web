import shell from './shell';
import notes from './notes';
import arrangement from './arrangement';
import messages from './messages';
import media from './media';
import localMedia from './local-media';
import localNotes from './local-notes';
import localShell from './local-shell';
import localErrors from './local-errors';
import categoryShell from './category-shell';

// Loaded only for English/Spanish. Chinese displays source keys directly.
export default {...notes,...arrangement,...messages,...media,...shell,...localMedia,...localNotes,...localShell,...localErrors,...categoryShell};
