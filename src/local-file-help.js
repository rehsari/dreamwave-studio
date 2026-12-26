// A double-clicked index.html can't load modules, so the app never starts and "LOADING TAPE" would
// stay up forever. This plain script still runs, and says what to do instead.
if (location.protocol === 'file:') {
  document.getElementById('status').textContent =
    'OPEN THIS THROUGH A LOCAL SERVER. IN THIS FOLDER RUN "npx serve ." AND OPEN THE ADDRESS IT PRINTS.';
}
