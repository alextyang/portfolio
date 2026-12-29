export function ownerReason(detail = '') {
  if (/Ask Claude to put this text back|surroundings changed/i.test(detail)) return 'Ask Claude to put this text back.';
  if (/multiple|ambiguous|Matched [2-9]|[2-9] exact matches/i.test(detail)) return "This sentence appears twice on the site, so I can't tell which one to change.";
  if (/syntactic|template literal|syntax error/i.test(detail)) return 'This text is put together by code. Leave a comment on it and Claude can change it.';
  if (/overlap/i.test(detail)) return 'These changes cover some of the same text. Leave a comment so Claude can combine them.';
  return 'This text has changed since you edited it. Leave a comment and Claude can update it.';
}
export function ownerError(error, { pushed = false, publish = false, update = false } = {}) {
  const detail = error.detail || error.stderr || error.message || String(error);
  let message;
  const first = (error.stderr || '').split(/\r?\n/, 1)[0];
  if (pushed) message = "Your changes are saved to the site's source, but the new version hasn't gone live yet. I've asked Claude to look.";
  else if (first.startsWith('OWNER: ')) message = first.slice(7);
  else if (error.message === 'changed' || /draft.*changed|head moved|reviewed.*changed/i.test(detail)) message = 'Your changes have changed since you opened Publish. Review them again.';
  else if (error.ownerMessage) message = error.ownerMessage;
  else if (/Claude is still working on a change|uncommitted|unfinished work/i.test(detail)) message = "Claude is still working on a change. Try again when it's done.";
  else if (/merge|conflict/i.test(detail)) message = "Claude is still working on a change. Try again when it's done.";
  else if (/not configured|configuration/i.test(detail)) message = 'Publishing is not set up on this editor yet.';
  else if (/Another publish|Publishing is running/i.test(detail)) message = 'Please wait for the current update to finish.';
  else if (/unreadable|invalid.*json|EIO/i.test(detail)) message = 'Your saved work could not be read. It has been kept safe; please ask Claude to look.';
  else if (/changed since this comment/i.test(detail)) message = error.message.replace('The block changed', 'This text changed');
  else if (/Origin not allowed/.test(detail)) message = 'Open the editor at its usual address before saving.';
  else if (/no selected changes/i.test(detail)) message = 'Choose at least one change to publish.';
  else if (/not found/i.test(detail)) message = 'This comment could not be found.';
  else if (/already been picked up/i.test(detail)) message = 'This comment has already been picked up. You can resolve it instead.';
  else if (publish) message = 'Nothing new was published. Your changes are still saved here. I’ve asked Claude to look.';
  else if (update) message = 'The update could not finish. The working page has been kept.';
  else message = 'This change could not be saved. Your work has been kept; please refresh and try again.';
  return { message, detail };
}
