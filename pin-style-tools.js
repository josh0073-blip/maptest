(function () {
  function createPinStyleTools(options) {
    const getBackgroundScale = options.getBackgroundScale;

    function applyPinPosition(vendor, pin) {
      const backgroundScale = getBackgroundScale();
      const displayX = (vendor.x || 0) * backgroundScale;
      const displayY = (vendor.y || 0) * backgroundScale;
      pin.style.left = displayX + 'px';
      pin.style.top = displayY + 'px';
    }

    function applyPinTransform(vendor, pin) {
      if (vendor.customColor) pin.style.background = vendor.customColor;
      else pin.style.background = '';

      const size = vendor.size || 1;
      const rotation = vendor.rotation || 0;
      const height = vendor.height || 1;
      // Keep transforms anchored to a stable corner so width changes
      // (like show/hide control buttons) do not shift rotated pins sideways.
      pin.style.transformOrigin = '0 0';
      pin.style.transform = 'rotate(' + rotation + 'deg) scale(' + size + ', ' + (size * height) + ')';

      const label = pin.querySelector('.label');
      if (label) {
        label.style.transform = 'scale(' + (1 / size) + ', ' + (1 / (size * height)) + ')';
      }
      // Keep control icons at a stable visual size by inverse-scaling them
      // Controls still rotate with the pin, but do not visually grow/shrink.
      const controls = pin.querySelectorAll('.rotate, .resize, .delete, .status-indicator');
      if (controls && controls.length) {
        const invScale = 'scale(' + (1 / size) + ', ' + (1 / (size * height)) + ')';
        controls.forEach(function (c) {
          c.style.transformOrigin = 'center center';
          c.style.transform = invScale;
        });
      }
    }

    function animatePin(pin) {
      if (!pin) return;
      pin.classList.remove('animated');
      void pin.offsetWidth;
      pin.classList.add('animated');
      // Drop the class when the pop finishes so it cannot linger and tint the pin later.
      pin.addEventListener('animationend', function done() {
        pin.removeEventListener('animationend', done);
        pin.classList.remove('animated');
      });
    }

    // In uniform-label mode every tag has the same fixed width, so shrink the name's
    // font (down to a readable floor) instead of cutting the name off.
    const MIN_LABEL_FONT_RATIO = 0.5;
    function fitPinLabel(label) {
      if (!label) return;
      label.style.fontSize = '';
      label.style.width = label.style.minWidth = label.style.maxWidth = '';
      if (!document.documentElement.classList.contains('uniform-pin-labels')) return;
      const available = label.clientWidth;
      const needed = label.scrollWidth;
      if (!available || needed <= available) return;
      const baseSize = parseFloat(window.getComputedStyle(label).fontSize) || 16;
      const ratio = Math.max(MIN_LABEL_FONT_RATIO, available / needed);
      // The 15ch box is measured in the label's own font, so pin its width in pixels
      // before shrinking the text or the box would shrink along with it.
      label.style.width = label.style.minWidth = label.style.maxWidth = available + 'px';
      label.style.fontSize = (Math.floor(baseSize * ratio * 10) / 10) + 'px';
    }

    function fitAllPinLabels(root) {
      (root || document).querySelectorAll('.vendor-pin .label').forEach(fitPinLabel);
    }

    return {
      fitPinLabel: fitPinLabel,
      fitAllPinLabels: fitAllPinLabels,
      applyPinPosition: applyPinPosition,
      applyPinTransform: applyPinTransform,
      animatePin: animatePin
    };
  }

  window.createPinStyleTools = createPinStyleTools;
})();
