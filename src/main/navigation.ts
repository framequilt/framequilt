// Only the app's own page may load in a window; the hash is ignored so in-app routes keep working.
export const isAllowedNavigation = (target: string, appUrl: string): boolean => {
  const to = URL.parse(target);
  const app = new URL(appUrl);
  return to !== null && to.protocol === app.protocol && to.host === app.host && to.pathname === app.pathname;
};
