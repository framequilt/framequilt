// Imported first by main.ts, so it listens before any other page code runs.
export const securityViolations: string[] = [];

document.addEventListener('securitypolicyviolation', (event) => {
  securityViolations.push(`${event.effectiveDirective} ${event.blockedURI}`);
});
