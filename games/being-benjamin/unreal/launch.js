'use strict';
// External application handoff is always a deliberate click. Invitations never launch a local program.
(() => {
  const targets = {
    host: {
      url: 'beingbenjamin://host/',
      message:
        'Choose Open if your browser asks. Wait for Spokane to load in the host tab, then click the game to play. If nothing opens, double-click Host Being Benjamin on your Windows desktop.',
    },
    solo: {
      url: 'beingbenjamin://solo/',
      message:
        'Choose Open if your browser asks, then pick your usual save. If nothing opens, double-click Being Benjamin Wagner on your Windows desktop.',
    },
  };
  for (const link of document.querySelectorAll('a[data-bb-open]')) {
    link.addEventListener('click', (event) => {
      const target = targets[link.dataset.bbOpen];
      const note =
        link.closest('[data-bb-choice]')?.querySelector('[data-bb-status]') ||
        document.querySelector('[data-bb-status]');
      if (!note || !target || link.getAttribute('href') !== target.url || window.top !== window.self) {
        event.preventDefault();
        return;
      }
      const windows = (navigator.userAgentData?.platform || navigator.platform || '')
        .toLowerCase()
        .startsWith('win');
      note.hidden = false;
      note.classList.add('engaged');
      if (!windows) {
        event.preventDefault();
        note.textContent =
          'Starting the full game requires the Windows PC with Being Benjamin installed. Use a private invitation to join from another computer, or choose Spokane Drive for browser play.';
      } else {
        note.textContent = target.message;
      }
    });
  }
})();
