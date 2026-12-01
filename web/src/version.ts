// The app's version and public source repository (package.json, put in by the build). Outside the build (tests) they
// are "dev" and no repository.
export const VERSION: string = typeof __TP_VERSION__ === 'string' ? __TP_VERSION__ : 'dev';
export const REPO_URL: string = typeof __TP_REPO__ === 'string' ? __TP_REPO__ : '';
