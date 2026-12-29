// In the edit build only, hide body until saved edits apply so old text never flashes.
export const EDIT_BOOT_STYLE = "html[data-edit-loading] body{visibility:hidden}";
export const EDIT_BOOT_SCRIPT = `(function(){try{var r=document.documentElement;r.setAttribute("data-edit-loading","");window.__EDIT_PREFETCH__=fetch("/__edit/edits",{credentials:"same-origin"}).then(function(res){return res.ok?res.json():null}).catch(function(){return null});window.setTimeout(function(){r.removeAttribute("data-edit-loading")},2500)}catch(e){}})()`;
