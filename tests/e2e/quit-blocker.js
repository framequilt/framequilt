// Test-only main-process module, loaded with -r before the app's main script. It holds every quit, so the app never closes.
import { app } from 'electron';

app.on('will-quit', (event) => {
  event.preventDefault();
});
