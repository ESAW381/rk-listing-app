/**
 * Rug & Kilim listing app: Drive bridge.
 *
 * Runs under YOUR Google account, so it can read the photo folders you can already open.
 * No Google Cloud project, no service account, no JSON key.
 *
 * Setup (about 3 minutes):
 *   1. Go to https://script.google.com → New project. Delete the sample code and paste this whole file.
 *   2. Paste the token from the app's Settings page into TOKEN below. Check ROOTS (folders the bridge may read).
 *   3. Deploy → New deployment → type "Web app".
 *        Execute as: Me        Who has access: Anyone
 *      Click Deploy, approve the Google permission prompt, copy the Web app URL.
 *   4. Paste that URL into the app's Vercel settings as DRIVE_BRIDGE_URL.
 *
 * Safety: every request must carry TOKEN, and the bridge only reads files inside the ROOTS folders.
 * It never changes your files. The one thing it writes: a batch doc too big to send in one answer is exported once
 * to a temporary copy in your Drive ("rk-bridge-temp-…"), sent in pieces, then moved to the trash.
 */

const TOKEN = 'PASTE_TOKEN_HERE';
const ROOTS = [
  '1m0SE89otJ3s7YIdRP0p5b-a246tCGO9m', // Take Pictures LIC (photo master folder)
  // Batch docs: add the folder that holds them, one line per folder, e.g.
  // '1AbC...xyz', // 1stDibs Copy docs
];

const API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const SHOOT_RE = /^\d{4}-\d{2}-\d{2}\b/;
const SKU_RE = /^\d{4,6}[A-Za-z]?$/;

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (TOKEN.indexOf('PASTE_') === 0 || p.token !== TOKEN) return json_({ error: 'unauthorized' });
  try {
    switch (p.action) {
      case 'ping':
        return json_({ ok: true, roots: ROOTS.map(function (id) { return DriveApp.getFolderById(id).getName(); }) });
      case 'list':
        assertInside_(p.id);
        return json_({ files: list_(p.id, p.foldersOnly === '1') });
      case 'crawl':
        assertRoot_(p.id);
        return json_(crawl_(p.id));
      case 'image':
        assertInside_(p.id);
        return json_(image_(p.id, Math.min(Number(p.w) || 480, 4000)));
      case 'download':
        assertInside_(p.id);
        return json_(download_(p.id));
      case 'docx':
        assertInside_(p.id);
        return json_(docx_(p.id, p.offset, p.len));
      default:
        return json_({ error: 'unknown action' });
    }
  } catch (err) {
    return json_({ error: String((err && err.message) || err).slice(0, 300) });
  }
}

// ---------- helpers ----------

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function auth_() {
  return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
}

function get_(url) {
  const r = UrlFetchApp.fetch(url, { headers: auth_(), muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) {
    var msg = r.getContentText();
    try { msg = JSON.parse(msg).error.message || msg; } catch (e) { /* not JSON */ }
    throw new Error('Drive ' + r.getResponseCode() + ': ' + String(msg).slice(0, 200));
  }
  return r;
}

function listUrl_(parentId, foldersOnly, pageToken) {
  var q = "'" + parentId + "' in parents and trashed = false" + (foldersOnly ? " and mimeType = '" + FOLDER + "'" : '');
  var u = API + '?q=' + encodeURIComponent(q) +
    '&fields=' + encodeURIComponent('nextPageToken,files(id,name,mimeType,size,modifiedTime)') +
    '&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true';
  return pageToken ? u + '&pageToken=' + encodeURIComponent(pageToken) : u;
}

function list_(parentId, foldersOnly) {
  var out = [];
  var token = null;
  do {
    var j = JSON.parse(get_(listUrl_(parentId, foldersOnly, token)).getContentText());
    out = out.concat(j.files || []);
    token = j.nextPageToken;
  } while (token);
  return out;
}

/** List many folders at once (parallel requests). */
function listMany_(ids) {
  var reqs = ids.map(function (id) { return { url: listUrl_(id, true), headers: auth_(), muteHttpExceptions: true }; });
  var res = [];
  for (var i = 0; i < reqs.length; i += 40) {
    res = res.concat(UrlFetchApp.fetchAll(reqs.slice(i, i + 40)));
  }
  return res.map(function (r, i) {
    var j = JSON.parse(r.getContentText());
    var files = j.files || [];
    if (j.nextPageToken) files = list_(ids[i], true); // rare: >1000 folders
    return files;
  });
}

/** Whole master folder in a few parallel rounds: shoot folders → (SKU folders | Done → SKU folders). */
function crawl_(masterId) {
  var shoots = list_(masterId, true).filter(function (f) { return SHOOT_RE.test(f.name.trim()); });
  var hits = [];
  var dones = [];
  var shootKids = listMany_(shoots.map(function (s) { return s.id; }));
  shoots.forEach(function (s, i) {
    shootKids[i].forEach(function (c) {
      var n = c.name.trim();
      if (SKU_RE.test(n)) hits.push({ sku: n, folderId: c.id, shootFolder: s.name.trim(), shootFolderId: s.id, path: s.name.trim() + '/' + n });
      if (n.toLowerCase() === 'done') dones.push({ done: c, shoot: s });
    });
  });
  var doneKids = listMany_(dones.map(function (d) { return d.done.id; }));
  dones.forEach(function (d, i) {
    doneKids[i].forEach(function (c) {
      var n = c.name.trim();
      if (SKU_RE.test(n)) hits.push({ sku: n, folderId: c.id, shootFolder: d.shoot.name.trim(), shootFolderId: d.shoot.id, path: d.shoot.name.trim() + '/Done/' + n });
    });
  });
  return { hits: hits, shoots: shoots.length };
}

/** Resized copy via Drive's own thumbnail service: small and fast, no 20 MB download. */
function image_(id, w) {
  var meta = JSON.parse(get_(API + '/' + id + '?fields=thumbnailLink,mimeType&supportsAllDrives=true').getContentText());
  if (!meta.thumbnailLink) return { error: 'no thumbnail yet' };
  var url = meta.thumbnailLink.replace(/=s\d+(-[a-z]+)?$/, '') + '=s' + w;
  var r = UrlFetchApp.fetch(url, { headers: auth_(), muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) return { error: 'thumbnail ' + r.getResponseCode() };
  var blob = r.getBlob();
  return { mime: blob.getContentType() || 'image/jpeg', b64: Utilities.base64Encode(blob.getBytes()) };
}

function download_(id) {
  var blob = get_(API + '/' + id + '?alt=media&supportsAllDrives=true').getBlob();
  return { mime: blob.getContentType(), b64: Utilities.base64Encode(blob.getBytes()) };
}

/**
 * The batch doc as .docx. Google Docs go through the file's own export link, which (unlike the API's export call)
 * has no 10 MB limit. A file bigger than one answer (len) comes back in slices: every export of a Google Doc is
 * slightly different, so the doc is exported ONCE into a temporary Drive copy, the slices are read from that copy,
 * and the copy is trashed after the last slice.
 */
function docx_(id, offset, len) {
  offset = Number(offset) || 0;
  len = Number(len) || 0;
  var cache = CacheService.getScriptCache();
  var key = 'tmp:' + id;
  if (offset > 0) {
    var saved = cache.get(key);
    if (!saved) throw new Error('the export expired before all pieces were sent; import again');
    var t = JSON.parse(saved);
    var end = len > 0 ? Math.min(t.size, offset + len) : t.size;
    var headers = auth_();
    headers.Range = 'bytes=' + offset + '-' + (end - 1);
    var r = UrlFetchApp.fetch(API + '/' + t.file + '?alt=media&supportsAllDrives=true', { headers: headers, muteHttpExceptions: true });
    if (r.getResponseCode() >= 300) throw new Error('Drive ' + r.getResponseCode() + ' reading the temporary copy');
    var piece = r.getBlob().getBytes();
    if (end >= t.size) dropTemp_(cache, key);
    return { name: t.name, size: t.size, offset: offset, b64: Utilities.base64Encode(piece) };
  }

  var DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  var meta = JSON.parse(get_(API + '/' + id + '?fields=name,mimeType,exportLinks&supportsAllDrives=true').getContentText());
  var isDoc = meta.mimeType === 'application/vnd.google-apps.document';
  var url = isDoc
    ? (meta.exportLinks && meta.exportLinks[DOCX]) || API + '/' + id + '/export?mimeType=' + encodeURIComponent(DOCX)
    : API + '/' + id + '?alt=media&supportsAllDrives=true';
  var name = isDoc ? meta.name + '.docx' : meta.name;
  var blob = get_(url).getBlob();
  var bytes = blob.getBytes();
  if (!len || bytes.length <= len) return { name: name, size: bytes.length, offset: 0, b64: Utilities.base64Encode(bytes) };

  dropTemp_(cache, key); // an unfinished earlier import of the same doc
  var copy;
  try {
    copy = DriveApp.createFile(blob.setName('rk-bridge-temp-' + id + '.docx'));
  } catch (e) {
    // no permission to create the temporary copy yet (run authorizeDrive once): send the whole file in one answer
    return { name: name, size: bytes.length, offset: 0, b64: Utilities.base64Encode(bytes) };
  }
  cache.put(key, JSON.stringify({ file: copy.getId(), size: bytes.length, name: name }), 3600);
  return { name: name, size: bytes.length, offset: 0, b64: Utilities.base64Encode(bytes.slice(0, len)) };
}

/**
 * Run this once from the editor (pick "authorizeDrive" in the function list, press Run) to give the bridge
 * permission to make the temporary copy big batch docs need. It creates a tiny file and trashes it straight away.
 */
function authorizeDrive() {
  DriveApp.createFile('rk-bridge-permission-check.txt', 'ok').setTrashed(true);
  Logger.log('Drive permission OK. Now: Deploy → Manage deployments → Edit → New version → Deploy.');
}

function dropTemp_(cache, key) {
  var saved = cache.get(key);
  if (!saved) return;
  try { DriveApp.getFileById(JSON.parse(saved).file).setTrashed(true); } catch (e) { /* already gone */ }
  cache.remove(key);
}

function assertRoot_(id) {
  if (ROOTS.indexOf(id) < 0) throw new Error('not an allowed root folder');
}

/** Only serve files that sit somewhere inside one of ROOTS. Cached for 6 hours. */
function assertInside_(id) {
  if (!id) throw new Error('missing id');
  if (ROOTS.indexOf(id) >= 0) return;
  var cache = CacheService.getScriptCache();
  if (cache.get('in:' + id) === '1') return;
  var cur = id;
  for (var depth = 0; depth < 8; depth++) {
    var meta;
    try {
      meta = JSON.parse(get_(API + '/' + cur + '?fields=parents&supportsAllDrives=true').getContentText());
    } catch (e) {
      break; // a parent we can't read is, by definition, not one of our folders
    }
    var parents = meta.parents || [];
    if (!parents.length) break;
    if (parents.some(function (p) { return ROOTS.indexOf(p) >= 0; })) {
      cache.put('in:' + id, '1', 21600);
      return;
    }
    cur = parents[0];
  }
  throw new Error('file is outside the allowed folders' + where_(id));
}

/** ' (it is in "Folder", folder ID xyz)': tells the app exactly which folder to add to ROOTS. Names only, no content. */
function where_(id) {
  try {
    var meta = JSON.parse(get_(API + '/' + id + '?fields=parents&supportsAllDrives=true').getContentText());
    var pid = (meta.parents || [])[0];
    if (!pid) return '';
    var name = JSON.parse(get_(API + '/' + pid + '?fields=name&supportsAllDrives=true').getContentText()).name || '';
    return ' (it is in "' + String(name).replace(/"/g, "'").slice(0, 80) + '", folder ID ' + pid + ')';
  } catch (e) {
    return '';
  }
}
