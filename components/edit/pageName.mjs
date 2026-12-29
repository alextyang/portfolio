// All home addresses edit the same source and share its persisted history.
export function editorPageName(pathname) {
  const pathOnly = pathname.split(/[?#]/, 1)[0];
  const path = `/${pathOnly.replace(/^\/+/, "")}`;
  return /^\/(?:portfolio|Portfolio)(?:\/[A-Za-z0-9]{1,2})?\/?$/.test(path) ? "/" : path;
}
