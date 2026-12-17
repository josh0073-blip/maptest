(function () {
  // Saved map slots (Saturday / Sunday / Other).
  // The active slot's live map is always the normal saved map state (storageKey).
  // Switching slots copies the live map into the slot being left, then loads the
  // target slot's saved map, so each day keeps its own pins, background and title.
  const SLOT_STORAGE_KEY = 'farmersMarketMapSlots';
  const SLOT_IDS = ['saturday', 'sunday', 'other'];
  const SLOT_LABELS = { saturday: 'Saturday', sunday: 'Sunday', other: 'Other' };

  function createMapSlots(options) {
    const storageKey = options.storageKey;
    const persistState = options.persistState;
    const loadState = options.loadState;
    const notify = options.notify || {};
    const root = options.root;
    const noteEl = options.noteEl;
    // Starting background for a slot that has never been used.
    const defaultBackgrounds = options.defaultBackgrounds || {};

    function say(level, message) {
      if (typeof notify[level] === 'function') notify[level](message);
      else console.log(message);
    }

    function readRegistry() {
      try {
        const raw = localStorage.getItem(SLOT_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === 'object' && parsed.slots && typeof parsed.slots === 'object') {
          return {
            active: SLOT_IDS.indexOf(parsed.active) >= 0 ? parsed.active : null,
            slots: parsed.slots
          };
        }
      } catch (err) {
        console.error('Failed reading saved map slots.', err);
      }
      return { active: null, slots: {} };
    }

    function writeRegistry(registry) {
      try {
        localStorage.setItem(SLOT_STORAGE_KEY, JSON.stringify(registry));
        return true;
      } catch (err) {
        console.error('Failed saving map slots.', err);
        say('error', 'Could not save the map slots: browser storage is full. Export a snapshot, then remove large background images and try again.');
        return false;
      }
    }

    function render() {
      if (!root) return;
      const registry = readRegistry();
      root.querySelectorAll('[data-slot]').forEach(function (button) {
        const id = button.getAttribute('data-slot');
        const isActive = registry.active === id;
        const isEmpty = !registry.slots[id] && !isActive;
        button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        button.classList.toggle('is-active', isActive);
        button.classList.toggle('is-empty', isEmpty);
        button.textContent = SLOT_LABELS[id] + (isEmpty ? ' (empty)' : '');
      });
      if (noteEl) {
        noteEl.textContent = registry.active
          ? 'Editing the ' + SLOT_LABELS[registry.active] + ' map. Changes save to this map only.'
          : 'Pick Saturday, Sunday or Other to save this map under that name.';
      }
    }

    function buildFreshMap(liveJson, id) {
      try {
        const base = liveJson ? JSON.parse(liveJson) : {};
        const fresh = Object.assign({}, base, {
          vendors: [],
          nextId: 1,
          backgroundUrl: defaultBackgrounds[id] || '',
          backgroundScale: 1
        });
        if (Array.isArray(base.vendorTemplates)) {
          fresh.vendorTemplates = base.vendorTemplates.map(function (t) {
            return Object.assign({}, t, { active: false });
          });
        }
        return JSON.stringify(fresh);
      } catch (err) {
        console.error('Failed building a fresh map slot.', err);
        return null;
      }
    }

    function switchTo(target) {
      if (SLOT_IDS.indexOf(target) < 0) return false;
      const registry = readRegistry();
      if (registry.active === target) return true;

      // Make sure the live map is written to the normal storage key first.
      persistState();
      let live = null;
      try { live = localStorage.getItem(storageKey); } catch (err) { live = null; }

      const next = { active: target, slots: Object.assign({}, registry.slots) };
      if (registry.active && live) next.slots[registry.active] = live;

      let targetSaved = next.slots[target];
      if (!targetSaved && !registry.active) {
        // Very first use: the map that is open now becomes this slot.
        if (live) next.slots[target] = live;
        if (!writeRegistry(next)) return false;
        render();
        say('success', 'Saved the current map as ' + SLOT_LABELS[target] + '.');
        return true;
      }
      if (!targetSaved) {
        // Never-used slot: an empty map on its own background. The vendor list is
        // kept so this week's names can be loaded right away.
        targetSaved = buildFreshMap(live, target);
        if (!targetSaved) {
          say('error', 'Could not start the ' + SLOT_LABELS[target] + ' map.');
          return false;
        }
        next.slots[target] = targetSaved;
      }

      if (!writeRegistry(next)) return false;
      try {
        localStorage.setItem(storageKey, targetSaved);
      } catch (err) {
        console.error('Failed activating saved map slot.', err);
        say('error', 'Could not switch maps: browser storage is full.');
        return false;
      }
      const loaded = loadState({ notify: false });
      if (!loaded) {
        // Put things back so the user keeps working on the map they had.
        if (live) {
          try { localStorage.setItem(storageKey, live); } catch (err) { /* ignore */ }
        }
        writeRegistry({ active: registry.active, slots: registry.slots });
        render();
        say('error', 'The saved ' + SLOT_LABELS[target] + ' map could not be loaded, so nothing was changed.');
        return false;
      }
      persistState();
      render();
      say('success', 'Switched to the ' + SLOT_LABELS[target] + ' map.');
      return true;
    }

    if (root) {
      root.querySelectorAll('[data-slot]').forEach(function (button) {
        button.addEventListener('click', function () {
          switchTo(button.getAttribute('data-slot'));
        });
      });
    }
    render();

    // Used by cloud sync: read a slot's saved map, or replace it with another copy.
    function getSlotJson(id) {
      const registry = readRegistry();
      if (registry.active === id) {
        try { return localStorage.getItem(storageKey); } catch (err) { return null; }
      }
      return registry.slots[id] || null;
    }

    function setSlotJson(id, json) {
      if (SLOT_IDS.indexOf(id) < 0 || typeof json !== 'string') return false;
      const registry = readRegistry();
      if (registry.active === id) {
        let previous = null;
        try { previous = localStorage.getItem(storageKey); } catch (err) { previous = null; }
        try { localStorage.setItem(storageKey, json); } catch (err) { return false; }
        if (loadState({ notify: false })) {
          persistState();
          return true;
        }
        if (previous !== null) {
          try { localStorage.setItem(storageKey, previous); } catch (err) { /* ignore */ }
        }
        return false;
      }
      registry.slots[id] = json;
      const ok = writeRegistry(registry);
      render();
      return ok;
    }

    return {
      switchTo: switchTo,
      render: render,
      readRegistry: readRegistry,
      getSlotJson: getSlotJson,
      setSlotJson: setSlotJson,
      slotIds: SLOT_IDS.slice(),
      slotLabels: Object.assign({}, SLOT_LABELS)
    };
  }

  window.createMapSlots = createMapSlots;
})();
