// Test-only main-process module, loaded with -r before the app's main script. It reports FRAMEQUILT_WORK_AREA ("x,y,width,height") as the work area of every display.
import process from 'node:process';
import electron from 'electron';

const [x = 0, y = 0, width = 0, height = 0] = (process.env.FRAMEQUILT_WORK_AREA ?? '').split(',').map(Number);

// Registered before the app's own ready handler, so the window is sized against the fake area.
void electron.app.whenReady().then(() => {
  // Read here: the screen module cannot be touched before the app is ready.
  const { screen } = electron;
  const patch = (display) => ({ ...display, workArea: { x, y, width, height } });
  const all = screen.getAllDisplays.bind(screen);
  const primary = screen.getPrimaryDisplay.bind(screen);
  screen.getAllDisplays = () => all().map(patch);
  screen.getPrimaryDisplay = () => patch(primary());
});
