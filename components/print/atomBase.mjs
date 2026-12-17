// Enable at build and serve time together, only after staging immutable
// files. A loopback proxy for out/print-atoms works without any site routes.
export const PRINT_ATOM_BASE = (process.env.PRINT_ATOM_BASE ?? "https://assets.alexya.ng/print").replace(/\/$/, "");

