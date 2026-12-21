(function () {
  function createMapExportTools(options) {
    const mapArea = options.mapArea;
    const mapContent = options.mapContent;
    const notify = (options && options.notify) || (window && window.appNotify) || null;

    function getDateStamp() {
      return new Date().toISOString().slice(0, 10);
    }

    async function renderMapViewport(backgroundColor) {
      if (typeof html2canvas === 'undefined') {
        if (notify && typeof notify.error === 'function') notify.error('html2canvas library not loaded.');
        else console.error('html2canvas library not loaded.');
        return null;
      }

      const exportScale = Math.max(2, window.devicePixelRatio || 1);

      const renderedCanvas = await html2canvas(mapContent, {
        backgroundColor: backgroundColor || '#ffffff',
        scale: exportScale,
        useCORS: true,
        width: Math.round(mapContent.offsetWidth),
        height: Math.round(mapContent.offsetHeight),
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        windowWidth: document.documentElement.clientWidth,
        windowHeight: document.documentElement.clientHeight,
        onclone: function (clonedDocument) {
          const clonedMapContent = clonedDocument.getElementById('mapContent');
          if (clonedMapContent) {
            clonedMapContent.style.transform = 'none';
            clonedMapContent.style.position = 'static';
          }
          const clonedMapArea = clonedDocument.getElementById('mapArea');
          if (clonedMapArea) {
            clonedMapArea.classList.remove('grabbing');
            clonedMapArea.style.cursor = 'default';
          }

          const sourcePinsById = new Map();
          document.querySelectorAll('.vendor-pin').forEach(function (sourcePin) {
            sourcePinsById.set(sourcePin.getAttribute('data-id'), sourcePin);
          });

          const clonedPins = clonedDocument.querySelectorAll('.vendor-pin');
          clonedPins.forEach(function (pin) {
            const sourcePin = sourcePinsById.get(pin.getAttribute('data-id'));
            if (!sourcePin) return;

            // The pop animation keeps its first-frame green background while it plays
            // (and the clone restarts it), which overrides the yellow/red status colors.
            // Freeze it so exports always show the pin's real colors.
            pin.classList.remove('animated');
            pin.style.setProperty('animation', 'none', 'important');
            pin.style.setProperty('transition', 'none', 'important');

            // Preserve only explicit inline custom pin colors. Let normal CSS/computed
            // styles render naturally in clone to avoid edge color artifacts on export.
            const liveBackground = sourcePin.style.background || sourcePin.style.backgroundColor || '';
            if (liveBackground) {
              pin.style.setProperty('background', liveBackground, 'important');
            } else {
              pin.style.removeProperty('background');
              pin.style.removeProperty('background-color');
            }
          });
        }
      });

      return renderedCanvas;
    }

    async function exportMapAsImage() {
      const canvas = await renderMapViewport('#ffffff');
      if (!canvas) return;

      const imgData = canvas.toDataURL('image/jpeg', 0.93);
      const link = document.createElement('a');
      link.href = imgData;
      link.download = 'farmers-market-map-' + getDateStamp() + '.jpg';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }

    async function exportMapAsPdf() {
      if (typeof html2canvas === 'undefined' || typeof jspdf === 'undefined') {
        if (notify && typeof notify.error === 'function') notify.error('Dependencies html2canvas or jsPDF are not loaded.');
        else console.error('Dependencies html2canvas or jsPDF are not loaded.');
        return;
      }

      const canvas = await renderMapViewport('#ffffff');
      if (!canvas) return;

      const imgData = canvas.toDataURL('image/jpeg', 0.93);
      const pdf = new jspdf.jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();

      const img = new Image();
      img.onload = function () {
        const ratio = Math.min(pdfWidth / img.width, pdfHeight / img.height);
        const imgWidth = img.width * ratio;
        const imgHeight = img.height * ratio;
        const marginX = (pdfWidth - imgWidth) / 2;
        const marginY = (pdfHeight - imgHeight) / 2;
        pdf.addImage(imgData, 'JPEG', marginX, marginY, imgWidth, imgHeight);
        pdf.save('farmers-market-map-' + getDateStamp() + '.pdf');
      };
      img.src = imgData;
    }

    return {
      exportMapAsImage: exportMapAsImage,
      exportMapAsPdf: exportMapAsPdf
    };
  }

  window.createMapExportTools = createMapExportTools;
})();
