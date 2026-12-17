(function () {
  // Optional cloud sync for the Saturday / Sunday / Other maps (Supabase).
  // - The app always works from this device's saved copy; sync happens in the background.
  // - Anyone can READ the maps. Saving requires the edit passphrase (checked on the server).
  // - If the same map changed on two devices, the user chooses which version to keep.
  const SUPABASE_URL = 'https://ozbmijdmuntwhzchtvxo.supabase.co';
  // Publishable key: safe to ship in the page. Writes are blocked server-side without the passphrase.
  const SUPABASE_KEY = 'sb_publishable_-90kIiH4IQjCEXfJppGoOw_HGdM3yZ4';
  const META_KEY = 'farmersMarketCloudSync';
  const TICK_MS = 4000;
  const PULL_EVERY_TICKS = 15;

  function fnv(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16) + ':' + text.length;
  }

  function sortKeys(value) {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).sort().forEach(function (k) { out[k] = sortKeys(value[k]); });
      return out;
    }
    return value;
  }

  // Same content hashes the same no matter the spacing or key order.
  function contentHash(json) {
    try {
      return fnv(JSON.stringify(sortKeys(JSON.parse(json))));
    } catch (err) {
      return fnv(String(json));
    }
  }

  function createCloudSync(options) {
    const mapSlots = options.mapSlots;
    const notify = options.notify || {};
    const confirmAsync = options.confirm;
    const $ = function (id) { return document.getElementById(id); };
    const el = {
      status: $('cloud-sync-status'),
      detail: $('cloud-sync-detail'),
      setup: $('cloud-setup'),
      enter: $('cloud-enter'),
      ready: $('cloud-ready'),
      pass1: $('cloud-pass-new'),
      pass2: $('cloud-pass-new2'),
      passIn: $('cloud-pass-input'),
      setupBtn: $('cloud-setup-btn'),
      enterBtn: $('cloud-enter-btn'),
      syncBtn: $('cloud-sync-now-btn'),
      forgetBtn: $('cloud-forget-btn')
    };

    let meta = loadMeta();
    let busy = false;
    let serverHasKey = null; // null = unknown
    let online = true;
    let tickCount = 0;
    const lastSeenHash = {};
    const askedConflict = {};
    const hashCache = {};

    function loadMeta() {
      try {
        const parsed = JSON.parse(localStorage.getItem(META_KEY) || 'null');
        if (parsed && typeof parsed === 'object') {
          return { passphrase: parsed.passphrase || '', device: parsed.device || makeDevice(), slots: parsed.slots || {} };
        }
      } catch (err) { /* fall through */ }
      return { passphrase: '', device: makeDevice(), slots: {} };
    }

    function makeDevice() {
      return 'device-' + Math.random().toString(36).slice(2, 8);
    }

    function saveMeta() {
      try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch (err) { console.error('Failed saving cloud sync settings.', err); }
    }

    function say(level, message) {
      if (typeof notify[level] === 'function') notify[level](message);
    }

    async function api(path, init) {
      const controller = new AbortController();
      const timer = setTimeout(function () { controller.abort(); }, 15000);
      try {
        const response = await fetch(SUPABASE_URL + '/rest/v1/' + path, Object.assign({}, init, {
          signal: controller.signal,
          headers: Object.assign({ apikey: SUPABASE_KEY, 'Content-Type': 'application/json' }, (init && init.headers) || {})
        }));
        if (!response.ok) throw new Error('Cloud request failed (' + response.status + ').');
        online = true;
        return await response.json();
      } catch (err) {
        if (err && (err.name === 'AbortError' || err instanceof TypeError)) online = false;
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }

    function rpc(name, body) {
      return api('rpc/' + name, { method: 'POST', body: JSON.stringify(body || {}) });
    }

    function formatTime(iso) {
      try {
        return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      } catch (err) { return String(iso || ''); }
    }

    function render(statusText, state) {
      if (el.status) {
        el.status.textContent = statusText;
        el.status.setAttribute('data-state', state || '');
      }
      const unlocked = !!meta.passphrase;
      if (el.setup) el.setup.hidden = !(serverHasKey === false);
      if (el.enter) el.enter.hidden = !(serverHasKey === true && !unlocked);
      if (el.ready) el.ready.hidden = !(serverHasKey === true && unlocked);
      if (el.detail) {
        el.detail.textContent = serverHasKey === false
          ? 'Choose an edit passphrase once. After that, every device that knows it can save to the cloud; anyone can still view.'
          : unlocked
            ? 'This device saves to the cloud automatically when it has a connection.'
            : serverHasKey === true
              ? 'This device can view the cloud maps. Enter the edit passphrase to save changes.'
              : 'Checking the cloud connection...';
      }
    }

    function describe() {
      if (!online) return render('Cloud: offline (changes will sync later)', 'offline');
      if (serverHasKey === false) return render('Cloud: set an edit passphrase to turn on saving', 'setup');
      if (serverHasKey === true && !meta.passphrase) return render('Cloud: view only (enter passphrase to save)', 'view');
      return render('Cloud: synced' + (meta.lastSyncAt ? ' ' + formatTime(meta.lastSyncAt) : ''), 'ok');
    }

    function currentJson(id) {
      return mapSlots.getSlotJson(id);
    }

    function localHash(id, json) {
      const cached = hashCache[id];
      if (cached && cached.json === json) return cached.hash;
      const hash = contentHash(json);
      hashCache[id] = { json: json, hash: hash };
      return hash;
    }

    function record(id, remoteUpdatedAt, json) {
      meta.slots[id] = { remoteUpdatedAt: remoteUpdatedAt, syncedHash: localHash(id, json) };
      meta.lastSyncAt = new Date().toISOString();
      saveMeta();
    }

    async function fetchRemoteSlot(id) {
      const rows = await api('map_slots?slot=eq.' + id + '&select=data,updated_at,updated_by');
      return rows && rows[0] ? rows[0] : null;
    }

    function adoptRemote(id, row) {
      const ok = mapSlots.setSlotJson(id, JSON.stringify(row.data));
      if (!ok) {
        say('error', 'Could not load the cloud ' + mapSlots.slotLabels[id] + ' map on this device.');
        return false;
      }
      record(id, row.updated_at, currentJson(id));
      return true;
    }

    async function pushSlot(id, force) {
      const json = currentJson(id);
      if (!json || !meta.passphrase) return 'skip';
      let payload;
      try { payload = JSON.parse(json); } catch (err) { return 'skip'; }
      const rec = meta.slots[id] || {};
      const result = await rpc('save_slot', {
        p_key: meta.passphrase,
        p_slot: id,
        p_data: payload,
        p_base: rec.remoteUpdatedAt || null,
        p_force: !!force,
        p_device: meta.device
      });
      if (result && result.ok) {
        record(id, result.updated_at, json);
        return 'ok';
      }
      const error = result && result.error;
      if (error === 'conflict') return 'conflict';
      if (error === 'bad_key' || error === 'no_key') {
        meta.passphrase = '';
        saveMeta();
        say('warn', 'The cloud edit passphrase was not accepted. Enter it again to keep saving.');
        return 'bad_key';
      }
      if (error === 'locked') {
        say('warn', 'Too many wrong passphrase tries. Cloud saving is paused for about 15 minutes.');
        return 'locked';
      }
      if (error === 'too_large') {
        say('warn', 'The ' + mapSlots.slotLabels[id] + ' map is too large to sync (likely a big uploaded background image).');
        return 'too_large';
      }
      return 'error';
    }

    async function resolveConflict(id, remoteRow, local) {
      const label = mapSlots.slotLabels[id];
      if (askedConflict[id] === remoteRow.updated_at) return;
      askedConflict[id] = remoteRow.updated_at;
      const useCloud = typeof confirmAsync === 'function'
        ? await confirmAsync(
            label + ' was changed on another device (' + formatTime(remoteRow.updated_at) + '), and this device has changes too.\n\n' +
            'Load cloud version: this device\'s ' + label + ' changes are replaced.\n' +
            'Keep this device: this device\'s version replaces the cloud copy.',
            { title: label + ' map changed in two places', acceptLabel: 'Load cloud version', cancelLabel: 'Keep this device' })
        : true;
      if (useCloud) {
        if (adoptRemote(id, remoteRow)) say('success', label + ' updated from the cloud.');
        return;
      }
      if (!meta.passphrase) {
        say('warn', 'Enter the edit passphrase to replace the cloud copy with this device\'s ' + label + ' map.');
        // Keep the remote stamp so the choice is remembered until the passphrase is entered.
        meta.slots[id] = { remoteUpdatedAt: remoteRow.updated_at, syncedHash: '' };
        saveMeta();
        return;
      }
      meta.slots[id] = { remoteUpdatedAt: remoteRow.updated_at, syncedHash: '' };
      const outcome = await pushSlot(id, true);
      if (outcome === 'ok') say('success', 'Cloud ' + label + ' map replaced with this device\'s version.');
    }

    function canvasOf(json) {
      try {
        const parsed = JSON.parse(json);
        return Math.round(parsed.mapCanvasWidth) + 'x' + Math.round(parsed.mapCanvasHeight);
      } catch (err) {
        return '';
      }
    }

    // One-time repair: before version 1.7.1 a map opened on a different-sized screen had its
    // pins stretched to that screen and saved that way. If this device's copy has a different
    // canvas size than the cloud copy it came from, take the cloud copy again.
    async function repairStretchedCopies(list) {
      for (const remote of list) {
        const id = remote.slot;
        if (mapSlots.slotIds.indexOf(id) < 0) continue;
        const rec = meta.slots[id];
        const local = currentJson(id);
        if (!rec || !local || rec.syncedHash !== localHash(id, local)) continue; // never touch unsynced edits
        const row = await fetchRemoteSlot(id);
        if (!row || !row.data) continue;
        if (canvasOf(local) !== canvasOf(JSON.stringify(row.data))) {
          adoptRemote(id, row);
        }
      }
    }

    async function pull() {
      const list = await api('map_slots?select=slot,updated_at');
      if (meta.canvasRepair !== 2) {
        await repairStretchedCopies(list);
        meta.canvasRepair = 2;
        saveMeta();
      }
      for (const remote of list) {
        const id = remote.slot;
        if (mapSlots.slotIds.indexOf(id) < 0) continue;
        const rec = meta.slots[id] || {};
        if (rec.remoteUpdatedAt === remote.updated_at) continue;
        const local = currentJson(id);
        const dirty = !!local && rec.syncedHash !== localHash(id, local);
        const row = await fetchRemoteSlot(id);
        if (!row) continue;
        if (!local || !dirty) {
          if (adoptRemote(id, row)) say('info', mapSlots.slotLabels[id] + ' map updated from the cloud.');
        } else if (contentHash(local) === contentHash(JSON.stringify(row.data))) {
          record(id, row.updated_at, local);
        } else {
          await resolveConflict(id, row, local);
        }
      }
    }

    async function pushPending(immediate) {
      for (const id of mapSlots.slotIds) {
        const json = currentJson(id);
        if (!json || !meta.passphrase) continue;
        const rec = meta.slots[id] || {};
        const hash = localHash(id, json);
        if (hash === rec.syncedHash) { delete lastSeenHash[id]; continue; }
        // Wait until the map has stopped changing for one tick before saving.
        if (!immediate && lastSeenHash[id] !== hash) { lastSeenHash[id] = hash; continue; }
        const outcome = await pushSlot(id, false);
        if (outcome === 'conflict') {
          const row = await fetchRemoteSlot(id);
          if (row) await resolveConflict(id, row, json);
        } else if (outcome === 'bad_key' || outcome === 'locked') {
          break;
        }
        delete lastSeenHash[id];
      }
    }

    async function refreshKeyState() {
      serverHasKey = !!(await rpc('has_edit_key'));
    }

    async function cycle(options) {
      if (busy) return;
      busy = true;
      try {
        if (serverHasKey === null || (options && options.full)) await refreshKeyState();
        if (options && options.pull) await pull();
        await pushPending(options && options.immediate);
        describe();
      } catch (err) {
        if (err && (err.name === 'AbortError' || err instanceof TypeError)) {
          online = false;
          describe();
        } else {
          console.error('Cloud sync problem.', err);
          render('Cloud: problem syncing (will retry)', 'error');
        }
      } finally {
        busy = false;
      }
    }

    function tick() {
      tickCount += 1;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        online = false;
        describe();
        return;
      }
      cycle({ pull: tickCount % PULL_EVERY_TICKS === 0 });
    }

    async function setup() {
      const a = el.pass1 ? el.pass1.value : '';
      const b = el.pass2 ? el.pass2.value : '';
      if (a.length < 6) { say('warn', 'Use at least 6 characters for the edit passphrase.'); return; }
      if (a !== b) { say('warn', 'The two passphrases do not match.'); return; }
      try {
        const result = await rpc('claim_edit_key', { p_new: a });
        if (!result.ok) {
          say('warn', result.error === 'already_set' ? 'A passphrase already exists. Enter it instead.' : 'That passphrase could not be used.');
          await refreshKeyState();
          describe();
          return;
        }
        meta.passphrase = a;
        saveMeta();
        serverHasKey = true;
        el.pass1.value = '';
        el.pass2.value = '';
        say('success', 'Edit passphrase set. This device will now save to the cloud.');
        await cycle({ pull: true, immediate: true, full: true });
      } catch (err) {
        say('error', 'Could not reach the cloud. Check your connection and try again.');
      }
    }

    async function enter() {
      const value = el.passIn ? el.passIn.value : '';
      if (!value) return;
      try {
        const result = await rpc('check_edit_key', { p_key: value });
        if (!result.ok) {
          say('warn', result.error === 'locked' ? 'Too many wrong tries. Wait about 15 minutes and try again.' : 'That passphrase is not correct.');
          return;
        }
        meta.passphrase = value;
        saveMeta();
        el.passIn.value = '';
        say('success', 'Unlocked. This device will now save to the cloud.');
        await cycle({ pull: true, immediate: true, full: true });
      } catch (err) {
        say('error', 'Could not reach the cloud. Check your connection and try again.');
      }
    }

    function forget() {
      meta.passphrase = '';
      saveMeta();
      say('info', 'This device is now view-only for the cloud.');
      describe();
    }

    if (el.setupBtn) el.setupBtn.addEventListener('click', setup);
    if (el.enterBtn) el.enterBtn.addEventListener('click', enter);
    if (el.syncBtn) el.syncBtn.addEventListener('click', function () { cycle({ pull: true, immediate: true, full: true }); });
    if (el.forgetBtn) el.forgetBtn.addEventListener('click', forget);
    window.addEventListener('online', function () { online = true; cycle({ pull: true, full: true }); });
    window.addEventListener('offline', function () { online = false; describe(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') cycle({ pull: true });
    });

    describe();
    cycle({ pull: true, full: true });
    window.setInterval(tick, TICK_MS);

    return { cycle: cycle, contentHash: contentHash, getMeta: function () { return meta; } };
  }

  window.createCloudSync = createCloudSync;
  window.__cloudSyncContentHash = contentHash;
})();
